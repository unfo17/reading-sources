(() => {
  const origin = 'https://n.novelia.cc';
  const auth = 'https://auth.novelia.cc';
  const forum = 'https://forum.novelia.cc';
  const providers = 'syosetu,kakuyomu,hameln,novelup,pixiv,alphapolis';
  const channels = [
    {id: 'web', name: '网络小说'}, {id: 'wenku', name: '文库小说'},
    {id: 'syosetuRank', name: '成为小说家吧榜单'}, {id: 'kakuyomuRank', name: 'Kakuyomu 榜单'},
    {id: 'webFavorites', name: '网络小说收藏'}, {id: 'wenkuFavorites', name: '文库小说收藏'},
  ];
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
  let anonymous = false;

  async function accept(value) {
    const token = text(value);
    const segments = token.split('.');
    if (segments.length !== 3) throw new Error('官网未返回有效的登录会话');
    const encoded = segments[1].replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(await host.crypto.base64(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, '='), true));
    if (!text(claims.sub) || !Number.isSafeInteger(claims.exp)) throw new Error('官网未返回有效的登录会话');
    return {token, name: claims.sub, expires: claims.exp,
      full: roles.includes(claims.role) && Number.isSafeInteger(claims.crat) && claims.crat > 0
        ? claims.crat + 30 * 86400 : Infinity};
  }

  async function getSession(force = false) {
    if (await host.storage.get('signedOut')) return null;
    if (!force && anonymous) return null;
    if (!force && session && session.expires > now() + 60) return session;
    if (!renewing) {
      const current = generation;
      renewing = (async () => {
        const response = await host.http.fetch(auth + '/api/v1/auth/refresh?app=n', {method: 'POST'});
        if (current !== generation) return null;
        if ([401, 403].includes(response.status)) {
          session = null;
          anonymous = true;
          return null;
        }
        if (!allowed(response)) throw new Error('机翻机器人登录服务返回 ' + response.status);
        const next = await accept(response.body);
        if (current !== generation) return null;
        anonymous = false;
        session = next;
        return session.expires > now() ? session : null;
      })().catch(error => {
        if (!force && session?.expires > now()) return session;
        throw error;
      }).finally(() => { renewing = null; });
    }
    return renewing;
  }

  async function api(path, {query = {}, authority = origin, allowMissing = false, privateCatalogue = false} = {}) {
    let account = await getSession().catch(() => null);
    const send = full => {
      const params = new URLSearchParams(privateCatalogue ? {...query, level: full ? '0' : '1'} : query).toString();
      const url = authority + path + (params ? '?' + params : '');
      const headers = account ? {Authorization: 'Bearer ' + account.token} : {};
      return host.http.fetch(url, {headers});
    };
    let full = privateCatalogue && account?.full <= now();
    let response = await send(full);
    if (response.status === 401 && account && response.headers['www-authenticate']?.includes('invalid_token')) {
      account = await getSession(true);
      if (!account) throw new Error('登录已失效，请重新登录');
      full = privateCatalogue && account.full <= now();
      response = await send(full);
    }
    if (full && [401, 403].includes(response.status)) response = await send(false);
    if (allowMissing && response.status === 404) return null;
    if (!allowed(response)) throw new Error('机翻机器人请求失败（' + response.status + '）');
    return JSON.parse(response.body);
  }

  async function fingerprint(value) {
    // Thirteen hex digits fit exactly in JavaScript and in Reading's Dart int.
    return parseInt((await host.crypto.sha256(value)).slice(0, 13), 16) + 1;
  }

  async function identify(provider, remote) {
    const key = provider + '/' + remote;
    const id = await fingerprint(key);
    const saved = await host.storage.get('book:' + id);
    if (saved && saved !== key) throw new Error('机翻机器人书籍 ID 冲突');
    if (!saved) await host.storage.set('book:' + id, key);
    return id;
  }

  async function reference(id) {
    const key = await host.storage.get('book:' + id);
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

  async function toc(data) {
    const rows = [];
    const seen = new Set();
    let volumeId = 0;
    let volumeTitle = '';
    for (const row of array(data.toc)) {
      if (!row || typeof row !== 'object') continue;
      const title = text(row.titleZh) || text(row.titleJp);
      const remote = text(row.chapterId);
      if (!remote) {
        volumeId++;
        volumeTitle = title;
        continue;
      }
      if (seen.has(remote)) continue;
      seen.add(remote);
      rows.push({remote, title: title || '未命名章节', volumeId, volumeTitle});
    }
    const identified = await Promise.all(rows.map(async ({remote, ...row}) => ({
      id: await fingerprint(remote), remote, ...row,
    })));
    if (new Set(identified.map(row => row.id)).size !== identified.length) throw new Error('机翻机器人章节 ID 冲突');
    return identified;
  }

  async function browse({channel, filters = {}, sort, page, query = ''}) {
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

  async function detail({id}) {
    const key = await reference(id);
    if (!key) return null;
    const data = await api(detailPath(key), {allowMissing: true});
    if (data === null) return null;
    const wenku = key.provider === 'wenku';
    const item = book(id, data, wenku);
    if (item && !wenku) item.chapterCount = (await toc(data)).length || item.chapterCount;
    return item;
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
        const folders = array(data?.[isWenku(channelId) ? 'favoredWenku' : 'favoredWeb']);
        groups.push({id: 'folder', name: '收藏夹', options: [{value: 'all', label: '全部'},
          ...folders.filter(row => text(row?.id) && row.id !== 'all').map(row => ({
            value: text(row.id), label: text(row.title) || text(row.id),
          }))]});
      }
      return groups;
    },
    list({channelId, filters, sort, page}) {
      searchChannel = isWenku(channelId) ? 'wenku' : 'web';
      return browse({channel: channelId || 'web', filters, sort, page});
    },
    async search({query, field, page}) {
      query = query.trim();
      if (field === 'id' && query) {
        if (page !== 1) return {items: [], totalPages: 0};
        const web = /^([a-z]+)[/:]([a-zA-Z0-9_-]+)$/.exec(query);
        const id = web ? await identify(web[1], web[2])
          : /^[a-f0-9]{24}$/.test(query) ? await identify('wenku', query) : Number(query);
        const item = Number.isSafeInteger(id) && id > 0 ? await detail({id}) : null;
        return {items: item ? [item] : [], totalPages: item ? 1 : 0};
      }
      if (field === 'tags') {
        query = [...new Set(query.split(/[\s,，、;；]+/).map(term => term.replace(/^[#＃]+/, ''))
          .filter(Boolean))].sort().map(term => term + '$').join(' ');
      }
      return browse({channel: searchChannel, query, page});
    },
    detail,
    async chapters({id}) {
      const key = await reference(id);
      if (!key || key.provider === 'wenku') return [];
      const data = await api(detailPath(key), {allowMissing: true});
      return data ? (await toc(data)).map(({remote, ...row}) => row) : [];
    },
    async content({id, chapterId}) {
      const key = await reference(id);
      if (!key || key.provider === 'wenku') throw new Error('机翻机器人暂未提供此章节');
      const path = detailPath(key);
      const data = await api(path);
      const chapter = (await toc(data)).find(row => row.id === chapterId);
      if (!chapter) throw new Error('机翻机器人暂未提供此章节');
      const body = await api(path + '/chapter/' + encode(chapter.remote));
      const original = array(body.paragraphs);
      const translated = translators.map(engine => array(body[engine + 'Paragraphs']));
      const size = original.length || Math.max(...translated.map(items => items.length));
      const aligned = translated.filter(items => items.length === size);
      const lines = Array.from({length: size}, (_, index) =>
        aligned.map(items => text(items[index])).find(Boolean) || text(original[index]));
      if (!lines.some(Boolean)) throw new Error('机翻机器人暂未提供此章节正文');
      return {content: lines.join('\n\n')};
    },
    async reviews({id, page}) {
      const key = await reference(id);
      if (!key) return [];
      const subject = key.provider === 'wenku' ? 'wenku-' + key.remote : 'web-' + key.provider + '-' + key.remote;
      const data = await api('/api/v1/external/comment/novel/' + encode(subject), {
        authority: forum, query: {page, page_size: 10},
      });
      return array(data.items).filter(row => row?.status === 0 && !row.authorBlocked && row.id != null).map(row => ({
        id: String(row.id), author: text(row.authorUsername), content: text(row.content),
        ...(row.createdAt != null ? {createdAt: String(row.createdAt)} : {}),
      }));
    },
    async account() {
      const account = await getSession();
      return account ? {loggedIn: true, name: account.name} : {loggedIn: false};
    },
    async login() {
      const current = ++generation;
      const result = await host.login.openWeb(origin + '/');
      if (!result?.loggedIn || current !== generation) return {loggedIn: false};
      if (renewing) await renewing.catch(() => null);
      if (current !== generation) return {loggedIn: false};
      session = null;
      anonymous = false;
      await host.storage.remove('signedOut');
      if (text(result.token)) {
        const next = await accept(result.token);
        if (current !== generation) return {loggedIn: false};
        session = next;
        return {loggedIn: next.expires > now()};
      }
      return {loggedIn: Boolean(await getSession(true))};
    },
    async logout() {
      ++generation;
      session = null;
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
