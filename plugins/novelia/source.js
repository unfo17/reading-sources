(() => {
  const origin = 'https://n.novelia.cc';
  const auth = 'https://auth.novelia.cc';
  const forum = 'https://forum.novelia.cc';
  // SHA-256 prefix for stable Reading IDs. No WebView globals or host calls.
  const shaConstants = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const rotate = (word, bits) => (word >>> bits) | (word << (32 - bits));
  const schedule = new Uint32Array(64);
  function shaPrefix(value) {
    const bytes = [];
    for (const char of value) {
      let point = char.codePointAt(0);
      if (point >= 0xd800 && point <= 0xdfff) point = 0xfffd;
      if (point < 0x80) bytes.push(point);
      else if (point < 0x800) bytes.push(0xc0 | point >> 6, 0x80 | point & 63);
      else if (point < 0x10000) bytes.push(0xe0 | point >> 12, 0x80 | point >> 6 & 63, 0x80 | point & 63);
      else bytes.push(0xf0 | point >> 18, 0x80 | point >> 12 & 63, 0x80 | point >> 6 & 63, 0x80 | point & 63);
    }
    const bitLength = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    const high = Math.floor(bitLength / 0x100000000);
    for (const word of [high, bitLength]) {
      for (let shift = 24; shift >= 0; shift -= 8) bytes.push(word >>> shift & 255);
    }
    const state = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    for (let offset = 0; offset < bytes.length; offset += 64) {
      for (let i = 0; i < 16; i++) {
        const start = offset + i * 4;
        schedule[i] = bytes[start] << 24 | bytes[start + 1] << 16 | bytes[start + 2] << 8 | bytes[start + 3];
      }
      for (let i = 16; i < 64; i++) {
        const x = schedule[i - 15], y = schedule[i - 2];
        const s0 = rotate(x, 7) ^ rotate(x, 18) ^ x >>> 3;
        const s1 = rotate(y, 17) ^ rotate(y, 19) ^ y >>> 10;
        schedule[i] = schedule[i - 16] + s0 + schedule[i - 7] + s1;
      }
      let [a, b, c, d, e, f, g, h] = state;
      for (let i = 0; i < 64; i++) {
        const s1 = rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25);
        const t1 = h + s1 + ((e & f) ^ (~e & g)) + shaConstants[i] + schedule[i];
        const s0 = rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22);
        const t2 = s0 + ((a & b) ^ (a & c) ^ (b & c));
        h = g; g = f; f = e; e = (d + t1) | 0;
        d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      const block = [a, b, c, d, e, f, g, h];
      for (let i = 0; i < 8; i++) state[i] = (state[i] + block[i]) >>> 0;
    }
    return state[0] * 0x100000 + (state[1] >>> 12);
  }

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

  const bookKeys = new Map();
  const bookIds = new Map();
  const pendingKeys = new Map();
  function bookKey(id) {
    if (bookKeys.has(id)) return bookKeys.get(id);
    const load = host.storage.get('book:' + id).catch(error => {
      bookKeys.delete(id);
      throw error;
    });
    bookKeys.set(id, load);
    return load;
  }

  function rememberBook(key, initialId, nextId) {
    if (bookIds.has(key)) return bookIds.get(key);
    async function reserve(id) {
      const previous = pendingKeys.get(id);
      if (previous) await previous.catch(() => {});
      const saved = await bookKey(id);
      if (saved && saved !== key) return false;
      if (!saved) {
        await host.storage.set('book:' + id, key);
        bookKeys.set(id, key);
      }
      return true;
    }
    const identify = async () => {
      let id = initialId();
      for (;;) {
        const pending = reserve(id);
        pendingKeys.set(id, pending);
        try {
          if (await pending) return id;
        } finally {
          if (pendingKeys.get(id) === pending) pendingKeys.delete(id);
        }
        id = nextId(id);
      }
    };
    const result = identify().catch(error => {
      bookIds.delete(key);
      throw error;
    });
    bookIds.set(key, result);
    return result;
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
      delete: key => entries.delete(key),
      clear: () => entries.clear(),
    };
  }

  const books = cache(24, 300000);
  const providers = 'syosetu,kakuyomu,hameln,novelup,pixiv,alphapolis';
  const channels = [
    {id: 'web', name: '网络小说'}, {id: 'wenku', name: '文库小说'},
    {id: 'syosetuRank', name: '成为小说家吧榜单'}, {id: 'kakuyomuRank', name: 'Kakuyomu 榜单'},
    {id: 'webFavorites', name: '网络小说收藏'}, {id: 'wenkuFavorites', name: '文库小说收藏'},
  ].map(channel => ({...channel, sorts: {
    web: ['lastUpdate', 'allVisit', 'fullFlag'], webFavorites: ['fullFlag'],
  }[channel.id] ?? [], searchModes: ['all', 'tags', 'id']}));
  const periods = ['总计', '每年', '季度', '每月', '每周', '每日'];
  const levels = ['全部小说', '轻小说', '轻文学', '文学', '非小说'];
  const roles = ['restricted', 'member', 'trusted', 'admin'];
  const translators = ['sakura', 'gpt', 'youdao'];
  const text = value => typeof value === 'string' ? value.trim() : '';
  const array = value => Array.isArray(value) ? value : [];
  const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
  const encode = encodeURIComponent;
  const now = () => Math.floor(Date.now() / 1000);
  const isWenku = channel => channel === 'wenku' || channel === 'wenkuFavorites';
  const isFavorite = channel => channel === 'webFavorites' || channel === 'wenkuFavorites';
  const allowed = response => response.status >= 200 && response.status < 300;
  let searchChannel = 'web';
  let session;
  let renewing;
  let generation = 0;
  let anonymousUntil = 0;
  let signoutState;

  function accept(value) {
    const token = text(value);
    const segments = token.split('.');
    if (segments.length !== 3) throw new Error('官网未返回有效的登录会话');
    const claims = tokenClaims(token);
    if (!text(claims.sub) || !Number.isSafeInteger(claims.exp)) throw new Error('官网未返回有效的登录会话');
    return {token, name: claims.sub, expires: claims.exp,
      full: roles.includes(claims.role) && Number.isSafeInteger(claims.crat) && claims.crat > 0
        ? claims.crat + 30 * 86400 : Infinity};
  }

  async function getSession(force = false) {
    signoutState ??= host.storage.get('signedOut').catch(error => {
      signoutState = undefined;
      throw error;
    });
    if (await signoutState) return null;
    if (!force && anonymousUntil > now()) return null;
    if (!force && session && session.expires > now() + 60) return session;
    if (!renewing) {
      const current = generation;
      renewing = (async () => {
        const response = await host.http.fetch(auth + '/api/v1/auth/refresh?app=n', {method: 'POST'});
        if (current !== generation) return null;
        if ([401, 403].includes(response.status)) {
          session = null;
          anonymousUntil = now() + 60;
          return null;
        }
        if (!allowed(response)) throw new Error('机翻机器人登录服务返回 ' + response.status);
        const next = accept(response.body);
        if (current !== generation) return null;
        anonymousUntil = 0;
        session = next;
        return session.expires > now() ? session : null;
      })().catch(error => {
        if (current === generation && !force && session?.expires > now()) return session;
        throw error;
      }).finally(() => { renewing = null; });
    }
    return renewing;
  }

  async function api(path, {
    query = [], authority = origin, allowMissing = false, privateCatalogue = false,
    method = 'GET', body, responseType, requiresAccount = false,
  } = {}) {
    let account = await getSession().catch(() => null);
    if (requiresAccount && !account) throw new Error('请先登录机翻机器人');
    const send = full => {
      const params = new URLSearchParams(privateCatalogue ? {...query, level: full ? '0' : '1'} : query).toString();
      const url = authority + path + (params ? '?' + params : '');
      const headers = account ? {Authorization: 'Bearer ' + account.token} : {};
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      return host.http.fetch(url, {
        headers, method, ...(body === undefined ? {} : {body: JSON.stringify(body)}),
        ...(responseType ? {responseType} : {}),
      });
    };
    let full = privateCatalogue && account?.full <= now();
    let response = await send(full);
    if (response.status === 401 && account) {
      books.clear();
      const stale = account;
      if (session === stale) session = null;
      account = session ?? await getSession(true);
      if (!account) throw new Error('登录已失效，请重新登录');
      full = privateCatalogue && account.full <= now();
      response = await send(full);
    }
    if (full && [401, 403].includes(response.status)) response = await send(false);
    if (response.status === 401) {
      if (session === account) session = null;
      books.clear();
    }
    if (allowMissing && response.status === 404) return null;
    if (!allowed(response)) throw new Error('机翻机器人请求失败（' + response.status + '）');
    if (responseType === 'base64') return response;
    return response.body ? JSON.parse(response.body) : null;
  }

  const fingerprint = value => shaPrefix(value) + 1;
  function identify(provider, remote) {
    const key = provider + '/' + remote;
    return rememberBook(key, () => fingerprint(key), () => { throw new Error('机翻机器人书籍 ID 冲突'); });
  }

  async function reference(id) {
    const key = await bookKey(id);
    if (!key) return null;
    const slash = key.indexOf('/');
    return {provider: key.slice(0, slash), remote: key.slice(slash + 1)};
  }

  function detailPath({provider, remote}) {
    return provider === 'wenku' ? '/api/wenku/' + encode(remote)
      : '/api/novel/' + encode(provider) + '/' + encode(remote);
  }

  function book(id, row, wenku) {
    const title = text(row.titleZh) || text(wenku ? row.title : row.titleJp);
    if (!title) return null;
    let coverUrl = null;
    try {
      if (text(row.cover)) {
        const url = new URL(row.cover, origin);
        if (url.protocol === 'https:' && !url.username && !url.password) coverUrl = url.href;
      }
    } catch {
      // Ignore malformed cover references.
    }
    const updated = new Date(Number.isSafeInteger(row.updateAt) ? row.updateAt * 1000 : NaN);
    return {
      id, title, coverUrl,
      author: array(row.authors).map(author => text(author?.name)).filter(Boolean).join('、'),
      genre: [...array(row.keywords), ...array(row.attentions)].map(text).filter(Boolean).join(' '),
      summary: wenku ? text(row.introduction) : text(row.introductionZh) || text(row.introductionJp),
      isComplete: ['已完结', '短篇'].includes(row.type),
      lastUpdate: row.updateAt != null && Number.isFinite(updated.getTime()) ? updated.toISOString() : null,
      chapterCount: count(row.total) ?? 0,
    };
  }

  function volumes(data) {
    const volumes = new Map();
    for (const row of [...array(data.volumeJp), ...array(data.volumeZh), ...array(data.volumes)]) {
      const remote = text(row?.volumeId ?? row);
      if (remote && !volumes.has(remote)) {
        volumes.set(remote, text(row?.titleZh) || text(row?.title) || text(row?.titleJp) || remote);
      }
    }
    return [...volumes].map(([remote, title]) => ({remote, title}));
  }

  function toc(data, wenku) {
    const rows = [];
    const seen = new Set();
    let volumeId = 0;
    let volumeTitle = '';
    for (const row of wenku ? volumes(data) : array(data.toc)) {
      if (!row || typeof row !== 'object') continue;
      const title = wenku ? row.title : text(row.titleZh) || text(row.titleJp);
      const remote = wenku ? row.remote : text(row.chapterId);
      if (!remote) {
        volumeId++;
        volumeTitle = title;
        continue;
      }
      if (seen.has(remote)) continue;
      seen.add(remote);
      rows.push({remote, title: title || '未命名章节', ...(wenku ? {} : {volumeId, volumeTitle})});
    }
    const chapters = new Map();
    for (const {remote, ...row} of rows) {
      const id = fingerprint(remote);
      if (chapters.has(id)) throw new Error('机翻机器人章节 ID 冲突');
      chapters.set(id, {id, remote, ...row});
    }
    return chapters;
  }

  async function browse({channel, filters = {}, sort, page = 1, query = ''}) {
    sort = sort?.toLowerCase();
    const wenku = isWenku(channel);
    const favorite = isFavorite(channel);
    const rank = channel === 'syosetuRank' || channel === 'kakuyomuRank';
    const kakuyomu = channel === 'kakuyomuRank';
    if (kakuyomu && page > 1) return {items: [], totalPages: 1};
    const folder = encode(filters.folder || 'all');
    if (favorite && !await getSession()) throw new Error('请先登录机翻机器人');
    const path = rank ? '/api/novel/rank/' + (kakuyomu ? 'kakuyomu' : 'syosetu')
      : favorite ? '/api/user/favored-' + (wenku ? 'wenku/' : 'web/') + folder
        : wenku ? '/api/wenku' : '/api/novel';
    const params = {page: page - 1, pageSize: 20, query};
    const range = filters.period || '每周';
    let request;
    if (rank) {
      request = kakuyomu ? {genre: '综合', range, status: '全部'} : {type: '综合', page, range, status: '全部'};
    } else if (wenku) {
      request = {...params, level: /^[0-4]$/.test(filters.level) ? filters.level : '0', ...(favorite ? {sort: 'create'} : {})};
    } else {
      request = {...params, provider: providers, type: sort === 'fullflag' ? '2' : '0',
        ...(favorite ? {level: '1', sort: 'create'} : {sort: sort === 'allvisit' ? '1' : '0'})};
    }
    const data = await api(path, {query: request, privateCatalogue: path === '/api/novel'});
    const items = await Promise.all(array(data.items).map(async row => {
      const provider = wenku ? 'wenku' : text(row?.providerId);
      const remote = text(wenku ? row?.id : row?.novelId);
      return provider && remote ? book(await identify(provider, remote), row, wenku) : null;
    }));
    return {items: items.filter(Boolean), totalPages: kakuyomu ? 1 : count(data.pageNumber)};
  }

  async function readBook(id, refresh) {
    const key = await reference(id);
    if (!key) return null;
    return books.load(id, refresh, async () => {
      const data = await api(detailPath(key), {allowMissing: true});
      if (!data) return null;
      const wenku = key.provider === 'wenku';
      const chapters = toc(data, wenku);
      const item = book(id, data, wenku);
      if (item) item.chapterCount = chapters.size || item.chapterCount;
      return {key, data, chapters, item};
    });
  }

  async function detail({id, refresh}) {
    return (await readBook(id, refresh))?.item ?? null;
  }

  const stringId = value => Number.isSafeInteger(value) ? String(value) : text(value);
  function favoriteFolders(data, wenku) {
    return array(data?.[wenku ? 'favoredWenku' : 'favoredWeb']).flatMap(row => {
      const id = stringId(row?.id);
      return id && id !== 'all' ? [{id, title: text(row.title) || id}] : [];
    });
  }

  function reviewPath({provider, remote}) {
    const subject = provider === 'wenku' ? 'wenku-' + remote : 'web-' + provider + '-' + remote;
    return '/api/v1/external/comment/novel/' + encode(subject);
  }

  async function comments({id, reviewId, page = 1}) {
    const key = await reference(id);
    if (!key) return {items: [], totalPages: 0};
    const size = reviewId == null ? 10 : 20;
    const path = reviewPath(key) + (reviewId == null ? '' : '/' + encode(reviewId) + '/reply');
    const data = await api(path, {authority: forum, query: {page, page_size: size}});
    const items = array(data?.items).filter(row => row?.status === 0 && !row.authorBlocked && row.id != null).map(row => ({
      id: String(row.id), author: text(row.authorUsername), content: text(row.content),
      ...(row.createdAt != null ? {createdAt: String(row.createdAt)} : {}),
      ...(reviewId == null ? {replyCount: count(row.replyCount) ?? 0} : {}),
    }));
    const total = count(data?.total);
    return {items, totalPages: total === null ? null : Math.ceil(total / size)};
  }

  registerSource({
    channels: () => channels,
    async filters({channelId}) {
      searchChannel = isWenku(channelId) ? 'wenku' : 'web';
      const groups = [];
      if (channelId === 'syosetuRank' || channelId === 'kakuyomuRank') {
        const options = ['每周', ...periods.filter(period => period !== '每周' &&
          (channelId !== 'kakuyomuRank' || period !== '季度'))];
        groups.push({id: 'period', name: '时间范围', options: options.map(value => ({value, label: value}))});
      }
      if (isWenku(channelId)) {
        groups.push({id: 'level', name: '文库分类', options: levels.map((label, index) => ({value: String(index), label}))});
      }
      if (isFavorite(channelId)) {
        const account = await getSession();
        const data = account ? await api('/api/user/favored') : null;
        const folders = favoriteFolders(data, isWenku(channelId));
        groups.push({id: 'folder', name: '收藏夹', options: [{value: 'all', label: '全部'},
          ...folders.map(({id, title}) => ({value: id, label: title}))]});
      }
      return groups;
    },
    list({channelId, filters, sort, page}) {
      searchChannel = isWenku(channelId) ? 'wenku' : 'web';
      return browse({channel: channelId || 'web', filters, sort, page});
    },
    async search({query, field, page = 1, channelId, refresh}) {
      query = query.trim();
      if (field === 'id' && query) {
        if (page !== 1) return {items: [], totalPages: 0};
        const web = /^([a-z]+)[/:]([a-zA-Z0-9_-]+)$/.exec(query);
        const id = web ? await identify(web[1], web[2])
          : /^[a-f0-9]{24}$/.test(query) ? await identify('wenku', query) : Number(query);
        const item = Number.isSafeInteger(id) && id > 0 ? await detail({id, refresh}) : null;
        return {items: item ? [item] : [], totalPages: item ? 1 : 0};
      }
      if (field === 'tags') {
        query = [...new Set(query.split(/[\s,，、;；]+/).map(term => term.replace(/^[#＃]+/, ''))
          .filter(Boolean))].sort().map(term => term + '$').join(' ');
      }
      const channel = channelId === 'syosetuRank' || channelId === 'kakuyomuRank' ? 'web' : channelId || searchChannel;
      return browse({channel, query, page});
    },
    detail,
    async chapters({id, refresh}) {
      const doc = await readBook(id, refresh);
      return doc ? [...doc.chapters.values()].map(({remote, ...row}) => row) : [];
    },
    async content({id, chapterId, refresh}) {
      const doc = await readBook(id, refresh);
      const chapter = doc?.chapters.get(chapterId);
      if (!chapter) throw new Error('机翻机器人暂未提供此章节');
      if (doc.key.provider === 'wenku') {
        return {content: '请点击右上角的云下载按钮，选择「下载 EPUB」，将带插图的文库卷导入本地书库。'};
      }
      const body = await api(detailPath(doc.key) + '/chapter/' + encode(chapter.remote));
      const original = array(body.paragraphs);
      const translated = translators.map(engine => array(body[engine + 'Paragraphs']));
      const size = original.length || Math.max(...translated.map(items => items.length));
      const aligned = translated.filter(items => items.length === size);
      const lines = Array.from({length: size}, (_, index) =>
        aligned.map(items => text(items[index])).find(Boolean) || text(original[index]));
      if (!lines.some(Boolean)) throw new Error('机翻机器人暂未提供此章节正文');
      return {content: lines.join('\n\n')};
    },
    reviews: args => comments({...args, reviewId: null}),
    reviewReplies: comments,
    async postReview({id, replyTo, content}) {
      const key = await reference(id);
      if (!key || !text(content)) throw new Error('无效的书籍或评论内容');
      const body = replyTo == null ? {content} : {content, rootId: replyTo};
      await api(reviewPath(key), {authority: forum, method: 'POST', body, requiresAccount: true});
      return {ok: true};
    },
    async favorite({id, action, folderId, previousFolderId}) {
      const key = await reference(id);
      if (!key) throw new Error('无效的书籍 ID');
      const wenku = key.provider === 'wenku';
      if (action === 'status') {
        const doc = await readBook(id);
        const folderId = stringId(doc?.data.favored) || null;
        const folders = favoriteFolders(await api('/api/user/favored', {requiresAccount: true}), wenku);
        return {favorited: folderId !== null, folderId, folders};
      }
      if (!['add', 'remove'].includes(action)) throw new Error('不支持的收藏操作');
      const add = action === 'add';
      const folder = add ? stringId(folderId) || '1' : stringId(previousFolderId) || stringId(folderId);
      if (!folder) throw new Error('请选择收藏夹');
      const path = wenku ? 'wenku/' + encode(folder) + '/' + encode(key.remote)
        : 'web/' + encode(folder) + '/' + encode(key.provider) + '/' + encode(key.remote);
      await api('/api/user/favored-' + path, {method: add ? 'PUT' : 'DELETE', requiresAccount: true});
      books.delete(id);
      return {favorited: add, folderId: add ? folder : null};
    },
    async bookUrl({id, chapterId}) {
      const key = await reference(id);
      if (!key) throw new Error('无效的书籍 ID');
      const path = detailPath(key).slice('/api'.length);
      if (chapterId == null || key.provider === 'wenku') return {url: origin + path};
      const chapter = (await readBook(id))?.chapters.get(chapterId);
      if (!chapter) throw new Error('机翻机器人暂未提供此章节');
      return {url: origin + path + '/chapter/' + encode(chapter.remote)};
    },
    async exportEpub({id, volumeId}) {
      const doc = await readBook(id);
      if (!doc) throw new Error('无效的书籍 ID');
      let path = detailPath(doc.key) + '/file';
      let query;
      let filename;
      if (doc.key.provider === 'wenku') {
        const volume = volumeId == null ? doc.chapters.values().next().value
          : doc.chapters.get(volumeId) ?? [...doc.chapters.values()].find(row => row.remote === volumeId);
        if (!volume) throw new Error('机翻机器人暂未提供此文库卷的 EPUB');
        path += '/' + encode(volume.remote);
        filename = /\.epub$/i.test(volume.remote) ? volume.remote : volume.remote + '.epub';
      } else {
        query = [['mode', 'priority'], ['translationsMode', 'priority'], ['type', 'epub'],
          ...translators.map(engine => ['translations', engine])];
        filename = (doc.item?.title || doc.key.remote) + '.epub';
      }
      const response = await api(path, {query, responseType: 'base64'});
      const base64 = (text(response.base64) || text(response.body)).replace(/^data:[^,]*;base64,/i, '');
      if (!base64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw new Error('机翻机器人未返回有效的 EPUB 文件');
      return {filename, base64};
    },
    async account() {
      const account = await getSession();
      return account ? {loggedIn: true, name: account.name} : {loggedIn: false};
    },
    async login() {
      books.clear();
      const current = ++generation;
      const result = await host.login.openWeb(origin + '/');
      if (!result?.loggedIn || current !== generation) return {loggedIn: false};
      if (renewing) await renewing.catch(() => null);
      if (current !== generation) return {loggedIn: false};
      session = null;
      anonymousUntil = 0;
      books.clear();
      signoutState = false;
      await host.storage.remove('signedOut');
      if (current !== generation) return {loggedIn: false};
      if (text(result.token)) {
        const next = accept(result.token);
        session = next;
        return {loggedIn: next.expires > now()};
      }
      return {loggedIn: Boolean(await getSession(true))};
    },
    async logout() {
      ++generation;
      session = null;
      signoutState = true;
      books.clear();
      await host.storage.set('signedOut', true);
      try {
        await host.http.fetch(auth + '/api/v1/auth/logout', {method: 'POST'});
      } catch {
        // The local session has already been cleared.
      }
      return {loggedIn: false};
    },
  });
})();
