(() => {
  const origin = 'https://novalpie.cc';
  const baseId = 0x20000000;
  const text = value => typeof value === 'string' ? value.trim() : '';
  const array = value => Array.isArray(value) ? value : [];
  const first = (row, keys) => keys.split('|').map(key => key.split('.')
    .reduce((item, part) => item?.[part], row)).find(value => value != null && (typeof value !== 'string' || value.trim()));
  const integer = value => {
    if (typeof value !== 'number' && !/^\d+$/.test(value ?? '')) return null;
    const number = Number(value);
    return Number.isSafeInteger(number) && number >= 0 ? number : null;
  };
  const siteId = id => id > baseId && id < 2 * baseId ? id - baseId : null;
  const unwrap = value => value?.data ?? value;
  const ok = response => response.status >= 200 && response.status < 300;
  let renewal;

  async function send(path, method, token) {
    const headers = {Accept: 'application/json'};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (method === 'POST') headers['Content-Type'] = 'application/json';
    const response = await host.http.fetch(origin + '/api' + path, {method, headers});
    if (response.headers['cf-mitigated'] === 'challenge') {
      throw new Error('NovalPie 要求在官网完成浏览器验证');
    }
    const data = response.body && (/json/i.test(response.headers['content-type'] || '') || ok(response))
      ? JSON.parse(response.body) : null;
    return {status: response.status, data};
  }

  async function renew(token) {
    if (!renewal) {
      renewal = (async () => {
        const response = await send('/sessions/refresh', 'POST', token);
        if (!ok(response) || response.data?.success === false) return null;
        const next = text(first(response.data, 'token|data.token'));
        if (next && !await host.storage.get('signedOut')) await host.storage.set('auth_token', next);
        return next || token;
      })().finally(() => { renewal = null; });
    }
    return renewal;
  }

  async function expiresSoon(token) {
    try {
      const encoded = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      const claims = JSON.parse(await host.crypto.base64(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, '='), true));
      return Number.isFinite(claims.exp) && claims.exp * 1000 < Date.now() + 90000;
    } catch {
      return false;
    }
  }

  async function api(path, {query, method = 'GET', allowMissing = false, profile = false} = {}) {
    const suffix = query ? '?' + new URLSearchParams(query) : '';
    let token = await host.storage.get('auth_token');
    const canRenew = method !== 'DELETE' && !await host.storage.get('signedOut');
    const renewedEarly = token && canRenew && await expiresSoon(token);
    if (renewedEarly) token = await renew(token) || token;
    const request = () => send(path + suffix, method, token);
    let response = await request();
    if (method === 'GET' && [408, 500, 502, 503, 504].includes(response.status)) response = await request();
    if (response.status === 401 && canRenew && !renewedEarly) {
      const next = await renew(token);
      if (next || !token) {
        token = next;
        response = await request();
      }
    }
    if ((allowMissing && response.status === 404) || (profile && [401, 403].includes(response.status))) return null;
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

  async function book(entry, expected) {
    const row = first(entry, 'novel|object|favorite_novel') ?? entry;
    const id = integer(first(row, 'novel_id|novelId') ?? entry.object_id ?? row.id);
    const title = text(first(row, 'title|novel_title|raw_title'));
    if (!id || id >= baseId || (expected != null && id !== expected) || !title) return null;
    const summary = text(first(row, 'description|summary'));
    return {
      id: baseId + id, title,
      author: text(first(row, 'authorName|author_name|author')),
      genre: (Array.isArray(row.tags) ? row.tags : [row.tags]).map(text).filter(Boolean).join(' / '),
      summary: summary ? (await host.html.select(summary, 'body'))[0]?.text.trim() || '' : '',
      colors: [0xff5644ac, 0xff34267a],
      coverUrl: cover(first(row, 'photoTrueUrl|photo_true_url|photoUrl|photo_url|cover_url|cover')),
      chapterCount: integer(first(row, 'chapterNum|chapter_count')) ?? 0,
      lastUpdate: text(first(row, 'updatedAt|updated_at')),
      isComplete: [row.status, row.spans].some(value => value === 'completed' || text(value).includes('完结')),
    };
  }

  async function browse({page, query = '', field = 'all', sort, favorites = false}) {
    const tagOnly = field === 'tags' || (field === 'all' && /^[#＃]/.test(query));
    const tags = [...new Set(query.split(/[\s,，、;；]+/).map(term => term.replace(/^[#＃]+/, '')).filter(Boolean))].sort().join(',');
    const params = favorites
      ? {page, limit: 20, type: 'novel', sort_field: 'created_at', sort_order: 'desc', ...(query ? {search: query} : {})}
      : {page, limit: 60, ...(tagOnly && tags ? {tags} : {}),
        ...(!tagOnly && query ? {q: query} : {}), scope: ['title', 'author'].includes(field) ? field : 'all',
        match_type: 'fuzzy_strict',
        sort_by: {postdate: 'created_at', goodnum: 'favorite_count', allvisit: 'site_read_count'}[sort] ??
          (query ? 'relevance' : 'updated_at'),
        sort_order: 'desc'};
    const data = await api(favorites ? '/favorites' : '/search', {query: params});
    const rows = Array.isArray(data) ? data : first(data, 'results|favorites|items|list');
    if (!Array.isArray(rows)) throw new Error('NovalPie 书目格式有误');
    const items = (await Promise.all(rows.filter(row => row && typeof row === 'object').map(row => book(row)))).filter(Boolean);
    const totalItems = integer(first(data, 'total|total_count|totalCount|pagination.total'));
    const limit = integer(data?.pagination?.limit) || params.limit;
    const totalPages = integer(first(data, 'pagination.pages|pagination.total_pages')) ??
      (totalItems === null ? (rows.length < limit ? page : null) : Math.ceil(totalItems / limit));
    return {items, totalItems, totalPages};
  }

  async function detail({id}) {
    const remote = siteId(id);
    if (!remote) return null;
    const data = await api('/novels/' + remote + '/detail', {allowMissing: true});
    return data ? book(data, remote) : null;
  }

  async function account(ignoreSignout = false) {
    if (!ignoreSignout && await host.storage.get('signedOut')) return {loggedIn: false};
    const data = await api('/users/me', {profile: true});
    const user = data?.user ?? data;
    if (first(user, 'id|user_id|username') == null) return {loggedIn: false};
    return {loggedIn: true, name: text(first(user, 'username|nickname|name')) || 'NovalPie'};
  }

  async function paragraphs(html) {
    const cleaned = html
      .replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
      .replace(/[\t\r\n\f ]+/g, ' ')
      .replace(/<\/?(?:br|p|div|section|blockquote|li|h[1-6])\b[^>]*>/gi, '\n');
    return ((await host.html.select(cleaned, 'body'))[0]?.text || '')
      .split('\n').map(line => line.trim()).filter(Boolean).join('\n\n');
  }

  registerSource({
    channels: () => [{id: 'novalPie', name: 'NovalPie 书目'}, {id: 'novalPieFavorites', name: 'NovalPie 收藏'}],
    filters: () => [],
    async list({channelId, page, sort}) {
      const favorites = channelId === 'novalPieFavorites';
      if (favorites && !(await account()).loggedIn) throw new Error('请先登录 NovalPie');
      return browse({page, sort, favorites});
    },
    async search({query, field, page}) {
      query = query.trim();
      if (field !== 'id' || !query) return browse({query, field, page});
      const remote = integer(query);
      const item = page === 1 && remote > 0 && remote < baseId ? await detail({id: baseId + remote}) : null;
      return {items: item ? [item] : [], totalPages: item ? 1 : 0};
    },
    detail,
    async chapters({id}) {
      const remote = siteId(id);
      if (!remote) return [];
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
    },
    async content({id, chapterId}) {
      const remote = siteId(id);
      if (!remote || !Number.isSafeInteger(chapterId) || chapterId <= 0) throw new Error('无效的章节 ID');
      if (!(await account()).loggedIn) throw new Error('请先登录 NovalPie');
      const url = origin + '/book/' + remote + '/' + chapterId;
      const response = await host.http.fetch(url, {headers: {Accept: 'text/html,application/xhtml+xml'}});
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
      const lines = [];
      for (const block of blocks) {
        const notice = (await host.html.select(block.html, '.max-w-md > .text-red-600'))[0];
        if (notice || block.text.trim().startsWith('加载章节内容失败：')) throw new Error((notice || block).text.trim());
        lines.push(await paragraphs(block.html));
      }
      const content = lines.filter(Boolean).join('\n\n');
      if (!content) throw new Error('NovalPie 官网在浏览器中加载本章正文');
      return {content};
    },
    async reviews({id, page}) {
      const remote = siteId(id);
      if (!remote) return [];
      const data = await api('/comments', {query: {type: 'book', book_id: remote, page, limit: 10}});
      return array(data?.comments).filter(row => row?.id != null).map(row => ({
        id: String(row.id), author: text(row.authorName), content: text(row.content),
        ...(row.createdAt != null ? {createdAt: String(row.createdAt)} : {}),
      }));
    },
    account: () => account(),
    async login() {
      const result = await host.login.openWeb(origin + '/login');
      if (!result?.loggedIn) return {loggedIn: false};
      const ls = result.localStorage && typeof result.localStorage === 'object' ? result.localStorage : {};
      const token = text(result.token || ls.auth_token || ls.token || ls.authToken || ls.access_token || ls.jwt);
      if (token) await host.storage.set('auth_token', token);
      await host.storage.remove('signedOut');
      const verified = await account();
      return {loggedIn: verified.loggedIn};
    },
    async logout() {
      await host.storage.set('signedOut', true);
      try {
        await api('/sessions', {method: 'DELETE', profile: true});
      } finally {
        await host.storage.remove('auth_token');
      }
      return {loggedIn: false};
    },
  });
})();
