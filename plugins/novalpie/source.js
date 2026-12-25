(() => {
  const origin = 'https://novalpie.cc';
  const baseId = 0x20000000;
  const text = value => typeof value === 'string' ? value.trim() : '';
  const array = value => Array.isArray(value) ? value : [];
  const fieldPaths = new Map();
  function first(row, keys) {
    let paths = fieldPaths.get(keys);
    if (!paths) {
      paths = keys.split('|').map(key => key.split('.'));
      fieldPaths.set(keys, paths);
    }
    for (const path of paths) {
      let value = row;
      for (const part of path) value = value?.[part];
      if (value != null && (typeof value !== 'string' || value.trim())) return value;
    }
  }
  const integer = value => {
    if (typeof value !== 'number' && !/^\d+$/.test(value ?? '')) return null;
    const number = Number(value);
    return Number.isSafeInteger(number) && number >= 0 ? number : null;
  };
  const siteId = id => id > baseId && id < 2 * baseId ? id - baseId : null;
  const unwrap = value => value?.data ?? value;
  const ok = response => response.status >= 200 && response.status < 300;
  // NovalPie already provides stable numeric IDs, so it needs no stored ID mapping.
  function tokenClaims(token) {
    const encoded = token.split('.')[1];
    if (!encoded || encoded.length % 4 === 1 || /[^A-Za-z0-9_-]/.test(encoded)) {
      throw new Error('Invalid JWT payload');
    }
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    let escaped = '';
    let bits = 0;
    let value = 0;
    for (const char of encoded) {
      value = (value << 6) | alphabet.indexOf(char);
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        escaped += '%' + ((value >>> bits) & 255).toString(16).padStart(2, '0');
      }
    }
    return JSON.parse(decodeURIComponent(escaped));
  }

  // Keep in-flight loads shared, and discard failed or invalidated entries.
  function cache(limit, ttl) {
    const entries = new Map();
    return {
      load(key, refresh, load) {
        const hit = entries.get(key);
        entries.delete(key);
        if (!refresh && hit && (hit.expires > Date.now())) {
          entries.set(key, hit);
          return hit.value;
        }
        const entry = {expires: Infinity, value: Promise.resolve().then(load)};
        entries.set(key, entry);
        if (entries.size > limit) entries.delete(entries.keys().next().value);
        entry.value.then(() => { entry.expires = Date.now() + ttl; }, () => {
          if (entries.get(key) === entry) entries.delete(key);
        });
        return entry.value;
      },
      get(key) {
        const hit = entries.get(key);
        if (!hit) return undefined;
        entries.delete(key);
        if (hit.expires <= Date.now()) return undefined;
        entries.set(key, hit);
        return hit.value;
      },
      delete: key => entries.delete(key),
      clear: () => entries.clear(),
    };
  }

  const entities = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
    ensp: ' ', emsp: ' ', ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’',
    ldquo: '“', rdquo: '”', middot: '·', copy: '©', reg: '®'};
  function decodeHtml(value) {
    return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
      if (entity[0] !== '#') return Object.hasOwn(entities, entity) ? entities[entity] : match;
      const point = /^#x/i.test(entity) ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
      return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff)
        ? String.fromCodePoint(point) : '�';
    });
  }
  const blocks = /^(?:br|p|div|section|blockquote|li|h[1-6])$/;
  const voidTags = /^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/;
  function markupText(html, base, separator = base ? '\n\n' : ' ') {
    if (!html.includes('<')) return decodeHtml(html).replace(/\s+/g, ' ').trim();
    const output = [];
    const hidden = [];
    let line = '';
    const flush = () => {
      if (line.trim()) output.push(line.trim());
      line = '';
    };
    const markup = html.replace(/<(script|style|template|iframe|noscript|nav)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
    for (const token of markup.matchAll(/<!--[^]*?-->|<\/?[a-z](?:"[^"]*"|'[^']*'|[^'">])*>|[^<]+|</gi)) {
      const part = token[0];
      if (part.startsWith('<!--')) continue;
      const tag = /^<(\/?)([\w:-]+)/.exec(part);
      if (!tag) {
        if (!hidden.length) line += decodeHtml(part).replace(/\s+/g, ' ');
        continue;
      }
      const name = tag[2].toLowerCase();
      const end = tag[1];
      if (hidden.length) {
        if (end && name === hidden.at(-1)) hidden.pop();
        else if (!end && !voidTags.test(name)) hidden.push(name);
        continue;
      }
      const attrs = part.slice(tag[0].length, -1);
      if (!end && /\s(?:hidden(?=\s|=|$)|aria-hidden\s*=\s*(?:"true"|'true'|true(?=\s|$))|class\s*=\s*["'][^"']*\b(?:loading|error)-placeholder\b)/i.test(attrs)) {
        if (!voidTags.test(name)) hidden.push(name);
        continue;
      }
      if (blocks.test(name)) flush();
      if (!end && name === 'img' && base) {
        const src = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+))/i.exec(attrs);
        if (!src) continue;
        try {
          const url = new URL(decodeHtml(src[1] ?? src[2] ?? src[3]), base);
          if (url.protocol === 'https:' && !url.username && !url.password && !url.href.includes('<!--image-->')) {
            flush();
            output.push('<!--image-->' + url.href + '<!--image-->');
          }
        } catch {
          // Ignore malformed image references.
        }
      }
    }
    flush();
    return output.join(separator);
  }

  const books = cache(24, 300000);
  const tables = cache(24, 300000);
  const accounts = cache(1, 60000);
  const inlineReplies = cache(100, 300000);
  const platforms = new Map();
  let credentials;
  let renewal;

  function session() {
    return credentials ??= Promise.all([host.storage.get('auth_token'), host.storage.get('signedOut')])
      .then(([token, signedOut]) => ({token, signedOut})).catch(error => {
        credentials = null;
        throw error;
      });
  }

  function clearSessionCaches() {
    accounts.clear();
    books.clear();
    tables.clear();
    inlineReplies.clear();
  }

  async function send(path, method, token, body) {
    const headers = {Accept: 'application/json'};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (method === 'POST' || body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await host.http.fetch(origin + '/api' + path, {method, headers, ...(body === undefined ? {} : {body: JSON.stringify(body)})});
    if (response.headers?.['cf-mitigated'] === 'challenge') {
      throw new Error('NovalPie 要求在官网完成浏览器验证');
    }
    const data = response.body && (/json/i.test(response.headers?.['content-type'] || '') || ok(response))
      ? JSON.parse(response.body) : null;
    return {status: response.status, data};
  }

  async function renew(current, token) {
    if (current.signedOut || await session() !== current) return null;
    if (current.token !== token) return current.token;
    if (renewal?.current !== current) {
      const pending = send('/sessions/refresh', 'POST', token).then(async response => {
        if (!ok(response) || response.data?.success === false || await session() !== current || current.signedOut) return null;
        const next = text(first(response.data, 'token|data.token'));
        if (next) {
          current.token = next;
          await host.storage.set('auth_token', next);
        }
        return next || token;
      }).finally(() => {
        if (renewal?.pending === pending) renewal = null;
      });
      renewal = {current, pending};
    }
    return renewal.pending;
  }

  function expiresSoon(token) {
    try {
      const {exp} = tokenClaims(token);
      return Number.isFinite(exp) && exp * 1000 < Date.now() + 90000;
    } catch {
      return false;
    }
  }

  async function api(path, {query, method = 'GET', allowMissing = false, allowUnsupported = false, profile = false, body} = {}) {
    const suffix = query ? '?' + new URLSearchParams(query) : '';
    const current = await session();
    let token = current.signedOut && method !== 'DELETE' ? null : current.token;
    const canRenew = method !== 'DELETE' && !current.signedOut;
    const renewedEarly = token && canRenew && expiresSoon(token);
    if (renewedEarly) token = await renew(current, token) || token;
    const request = () => send(path + suffix, method, token, body);
    let response = await request();
    if (method === 'GET' && [408, 500, 502, 503, 504].includes(response.status)) response = await request();
    if (response.status === 401 && !profile) accounts.clear();
    if (response.status === 401 && canRenew && !renewedEarly) {
      const next = await renew(current, token);
      if (next || !token) {
        token = next;
        response = await request();
      }
    }
    if ((allowMissing && response.status === 404) || (allowUnsupported && [405, 501].includes(response.status)) ||
        (profile && [401, 403].includes(response.status))) return null;
    if (response.status === 401) throw new Error('NovalPie 需要先登录账户才能浏览和阅读');
    if (!ok(response) || response.data?.success === false) throw new Error('NovalPie HTTP ' + response.status);
    return unwrap(response.data);
  }

  function cover(value) {
    if (!text(value)) return null;
    try {
      const url = new URL(value, origin);
      return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
    } catch {
      return null;
    }
  }

  function book(entry, expected) {
    const row = first(entry, 'novel|object|favorite_novel') ?? entry;
    const id = integer(first(row, 'novel_id|novelId') ?? entry.object_id ?? row.id);
    const title = text(first(row, 'title|novel_title|raw_title'));
    if (!id || id >= baseId || (expected != null && id !== expected) || !title) return null;
    const platform = text(row.platform) || text(entry.platform);
    if (platform || (expected != null && !platforms.has(id))) platforms.set(id, platform || 'novel');
    const summary = text(first(row, 'description|summary'));
    return {
      id: baseId + id, title,
      author: text(first(row, 'authorName|author_name|author')),
      genre: (Array.isArray(row.tags) ? row.tags : [row.tags]).map(text).filter(Boolean).join(' / '),
      summary: markupText(summary),
      colors: [0xff5644ac, 0xff34267a],
      coverUrl: cover(first(row, 'photoTrueUrl|photo_true_url|photoUrl|photo_url|cover_url|cover')),
      chapterCount: integer(first(row, 'chapterNum|chapter_count')) ?? 0,
      lastUpdate: text(first(row, 'updatedAt|updated_at')),
      isComplete: [row.status, row.spans].some(value => value === 'completed' || text(value).includes('完结')),
    };
  }

  async function browse({page = 1, query = '', field = 'all', sort, favorites = false}) {
    const tagOnly = field === 'tags' || (field === 'all' && /^[#＃]/.test(query));
    const tags = [...new Set(query.split(/[\s,，、;；]+/).map(term => term.replace(/^[#＃]+/, '')).filter(Boolean))].sort().join(',');
    const params = favorites
      ? {page, limit: 20, type: 'novel', sort_field: 'created_at', sort_order: 'desc', ...(query ? {search: query} : {})}
      : {page, limit: 60, ...(tagOnly && tags ? {tags} : {}),
        ...(!tagOnly && query ? {q: query} : {}), scope: ['title', 'author'].includes(field) ? field : 'all',
        match_type: 'fuzzy_strict',
        sort_by: {postdate: 'created_at', goodnum: 'favorite_count', allvisit: 'site_read_count', lastupdate: 'updated_at'}[sort?.toLowerCase()] ??
          (query ? 'relevance' : 'updated_at'),
        sort_order: 'desc'};
    const data = await api(favorites ? '/favorites' : '/search', {query: params});
    const rows = Array.isArray(data) ? data : first(data, 'results|favorites|items|list');
    if (!Array.isArray(rows)) throw new Error('NovalPie 书目格式有误');
    const items = rows.filter(row => row && typeof row === 'object').map(row => book(row)).filter(Boolean);
    const totalItems = integer(first(data, 'total|total_count|totalCount|pagination.total'));
    const limit = integer(data?.pagination?.limit) || params.limit;
    const totalPages = integer(first(data, 'pagination.pages|pagination.total_pages')) ??
      (totalItems === null ? (rows.length < limit ? page : null) : Math.ceil(totalItems / limit));
    return {items, totalItems, totalPages};
  }

  async function detail({id, refresh}) {
    const remote = siteId(id);
    if (!remote) return null;
    return books.load(id, refresh, async () => {
      const data = await api('/novels/' + remote + '/detail', {allowMissing: true});
      return data ? book(data, remote) : null;
    });
  }

  function account() {
    return accounts.load('account', false, async () => {
      if ((await session()).signedOut) return {loggedIn: false};
      const data = await api('/users/me', {profile: true});
      const user = data?.user ?? data;
      if (first(user, 'id|user_id|username') == null) return {loggedIn: false};
      return {loggedIn: true, name: text(first(user, 'username|nickname|name')) || 'NovalPie'};
    });
  }

  function comment(row) {
    return {
      id: String(row.id), author: text(row.authorName), content: text(row.content),
      ...(row.createdAt != null ? {createdAt: String(row.createdAt)} : {}),
    };
  }

  function commentPage(data, limit) {
    const rows = Array.isArray(data) ? data : first(data, 'comments|replies|items');
    const total = integer(data?.pagination?.total ?? data?.total);
    return {
      rows: array(rows).filter(row => row?.id != null),
      totalPages: integer(data?.pagination?.pages) ?? (total === null ? null : Math.ceil(total / limit)),
    };
  }

  const reviewKey = (id, chapterId, reviewId) => JSON.stringify([id, chapterId ?? null, String(reviewId)]);
  function commentTarget(remote, chapterId) {
    return chapterId == null ? {type: 'book', book_id: remote}
      : {type: 'chapter', book_id: remote, chapter_id: chapterId};
  }

  async function reviews({id, chapterId, page = 1}) {
    const remote = siteId(id);
    if (!remote) return {items: [], totalPages: 0};
    const {rows, totalPages} = commentPage(await api('/comments', {
      query: {...commentTarget(remote, chapterId), page, limit: 10},
    }), 10);
    const items = rows.map(row => {
      const replies = array(row.replies).filter(reply => reply?.id != null).map(comment);
      const knownCount = integer(row.replyCount);
      const replyCount = knownCount ?? replies.length;
      const key = reviewKey(id, chapterId, row.id);
      if (Array.isArray(row.replies) || knownCount === 0) {
        inlineReplies.load(key, true, () => ({replies, replyCount}));
      } else {
        inlineReplies.delete(key);
      }
      return {...comment(row), replyCount, ...(Array.isArray(row.replies) ? {replies} : {})};
    });
    return {items, totalPages};
  }

  function readerUrl(id, chapterId) {
    const remote = siteId(id);
    if (!remote || (chapterId != null && (!Number.isSafeInteger(chapterId) || chapterId <= 0))) {
      throw new Error('无效的书籍或章节 ID');
    }
    return origin + '/book/' + remote + (chapterId == null ? '' : '/' + chapterId);
  }

  registerSource({
    channels: () => [
      {id: 'novalPie', name: 'NovalPie 书目', sorts: ['lastUpdate', 'postDate', 'allVisit', 'goodNum'],
        searchModes: ['all', 'title', 'author', 'tags', 'id']},
      {id: 'novalPieFavorites', name: 'NovalPie 收藏', sorts: [], searchModes: ['all']},
    ],
    async list({channelId, page, sort}) {
      const favorites = channelId === 'novalPieFavorites';
      if (favorites && !(await account()).loggedIn) throw new Error('请先登录 NovalPie');
      return browse({page, sort, favorites});
    },
    async search({query, field, page = 1, channelId, refresh}) {
      query = query.trim();
      if (channelId === 'novalPieFavorites') {
        if (!(await account()).loggedIn) throw new Error('请先登录 NovalPie');
        return browse({query, page, favorites: true});
      }
      if (field !== 'id' || !query) return browse({query, field, page});
      const remote = integer(query);
      const item = page === 1 && remote > 0 && remote < baseId ? await detail({id: baseId + remote, refresh}) : null;
      return {items: item ? [item] : [], totalPages: item ? 1 : 0};
    },
    detail,
    async chapters({id, refresh}) {
      const remote = siteId(id);
      if (!remote) return [];
      return tables.load(id, refresh, async () => {
        const data = await api('/v2/novels/' + remote + '/chapters', {allowMissing: true});
        if (data === null) return [];
        if (!Array.isArray(data.chapters)) throw new Error('NovalPie 图书或目录未返回');
        const items = new Map();
        for (const row of data.chapters) {
          const id = integer(first(row, 'id|chapter_id'));
          if (!id || items.has(id)) continue;
          const title = text(first(row, 'titleZh|title_zh|translatedTitle|translated_title|title|chapter_title|titleJp|title_jp'));
          items.set(id, {id, title: title || '第 ' + (row.chapter_number ?? items.size + 1) + ' 章'});
        }
        return [...items.values()];
      });
    },
    async content({id, chapterId}) {
      if (chapterId == null) throw new Error('无效的章节 ID');
      const url = readerUrl(id, chapterId);
      if (!(await account()).loggedIn) throw new Error('请先登录 NovalPie');
      const response = await host.http.fetch(url, {headers: {Accept: 'text/html,application/xhtml+xml'}});
      if (response.status === 401) accounts.clear();
      if (!ok(response)) throw new Error('NovalPie HTTP ' + response.status);
      const item = '.chapter-item[data-chapter-id="' + chapterId + '"]';
      const selector = 'article.reader-content > ';
      const rendered = await host.html.select(response.body, selector + item);
      if (!rendered.length && (await host.html.select(response.body, selector + '.chapter-item')).length) {
        throw new Error('NovalPie 暂未提供本章正文');
      }
      const blocks = await host.html.select(response.body, rendered.length
        ? selector + item + ' > .chapter-separator + div:not([class])'
        : selector + '.page-container > .page-content, ' + selector + 'div:not([class])');
      const lines = await Promise.all(blocks.map(async block => {
        const notice = (await host.html.select(block.html, '.max-w-md > .text-red-600'))[0];
        if (notice || block.text.trim().startsWith('加载章节内容失败：')) throw new Error((notice || block).text.trim());
        return markupText(block.html, url);
      }));
      const content = lines.filter(Boolean).join('\n\n');
      if (!content) throw new Error('NovalPie 官网在浏览器中加载本章正文');
      const heading = rendered.length
        ? (await host.html.select(response.body, selector + item + ' > .chapter-separator > h2'))[0]?.text.trim() ||
          rendered[0].attributes['data-chapter-title']?.trim()
        : /章-"(.*)"(?: \(\d+\/\d+\))?$/.exec((await host.html.select(response.body,
          '.reader-status-bar .status-chapter, .reader-status-bar-scroll .status-chapter'))[0]?.text.trim() || '')?.[1];
      return {content: heading ? heading.replace(/\s+/g, ' ') + '\n\n' + content : content};
    },
    reviews: args => reviews({...args, chapterId: null}),
    chapterReviews: reviews,
    async reviewReplies({id, chapterId, reviewId, page = 1}) {
      const key = reviewKey(id, chapterId, reviewId);
      const inline = await inlineReplies.get(key);
      if (inline && inline.replies.length >= inline.replyCount) {
        return {items: page === 1 ? inline.replies : [], totalPages: 1};
      }
      const path = '/comments/' + encodeURIComponent(reviewId) + '/replies';
      const data = await api(path, {query: {page, limit: 10}, allowMissing: true, allowUnsupported: true});
      if (data === null) return {items: page === 1 ? inline?.replies ?? [] : [], totalPages: inline?.replies.length ? 1 : 0};
      const {rows, totalPages} = commentPage(data, 10);
      return {items: rows.map(comment), totalPages};
    },
    async postReview({id, chapterId, replyTo, content}) {
      const remote = siteId(id);
      if (!remote || !text(content)) throw new Error('无效的书籍或评论内容');
      const path = replyTo == null ? '/comments' : '/comments/' + encodeURIComponent(replyTo) + '/replies';
      const body = replyTo == null ? {...commentTarget(remote, chapterId), content} : {content};
      await api(path, {method: 'POST', body});
      if (replyTo != null) inlineReplies.delete(reviewKey(id, chapterId, replyTo));
      return {ok: true};
    },
    async favorite({id, action}) {
      const remote = siteId(id);
      if (!remote) throw new Error('无效的书籍 ID');
      if (!platforms.has(remote)) await detail({id});
      const platform = platforms.get(remote) || 'novel';
      if (action === 'status') {
        const data = await api('/favorites/status', {query: {object_id: remote, type: platform}});
        const status = first(data, 'is_favorite|isFavorite|favorited|is_favorited|isFavorited') ?? data;
        const favorited = [true, 1, '1', 'true'].includes(status);
        return {favorited, folderId: favorited ? '1' : null};
      }
      if (!['add', 'remove'].includes(action)) throw new Error('不支持的收藏操作');
      await api('/favorites', {method: 'POST', body: {object_id: remote, favorite_type: platform, action, group_id: 0}});
      return {favorited: action === 'add', folderId: action === 'add' ? '1' : null};
    },
    async bookUrl({id, chapterId}) {
      return {url: readerUrl(id, chapterId)};
    },
    account: () => account(),
    async login() {
      clearSessionCaches();
      const result = await host.login.openWeb(origin + '/login');
      if (!result?.loggedIn) return {loggedIn: false};
      const ls = result.localStorage && typeof result.localStorage === 'object' ? result.localStorage : {};
      const token = text(result.token || ls.auth_token || ls.token || ls.authToken || ls.access_token || ls.jwt);
      const current = await session();
      current.signedOut = true;
      if (renewal?.current === current) await renewal.pending.catch(() => null);
      clearSessionCaches();
      if (token) await host.storage.set('auth_token', token);
      credentials = Promise.resolve({token: token || current.token, signedOut: false});
      await host.storage.remove('signedOut');
      const verified = await account();
      return {loggedIn: verified.loggedIn};
    },
    async logout() {
      clearSessionCaches();
      const current = await session();
      current.signedOut = true;
      if (renewal?.current === current) await renewal.pending.catch(() => null);
      await host.storage.set('signedOut', true);
      try {
        await api('/sessions', {method: 'DELETE', profile: true});
      } finally {
        current.token = null;
        await host.storage.remove('auth_token');
      }
      return {loggedIn: false};
    },
  });
})();
