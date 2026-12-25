(() => {
  const origin = 'https://www.esjzone.one';
  const pluginId = 'one.esjzone.reading';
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
  const chapterPages = cache(12, 300000);
  const accounts = cache(1, 60000);
  const selectors = {
    books: '.card.mb-30, .product-item',
    link: ".card-title a[href*='/detail/'], .product-title a[href*='/detail/']",
    title: '.book-detail h2',
    author: "ul.book-detail li a[href^='/tags/'], .card-other a[href^='/tags/']",
    summary: '.description',
    cover: '.main-img [data-src], .main-img img, .product-gallery img, .product-thumb img',
    tags: ".widget-tags.hidden-lg-up a.tag[href^='/tags/']",
    chapters: "#chapterList a[href*='/forum/'][href$='.html']",
    content: '.forum-content',
    account: '.account-link .user-name',
    reviews: '.comments-section .comment',
    reviewAuthor: '.comment-title',
    reviewDate: '.comment-meta:not(.comment-floor)',
    reviewContent: '.comment-text',
  };
  const select = (html, selector) => host.html.select(html, selector);
  const first = async (html, selector) => (await select(html, selector))[0];
  const value = async (html, selector) => (await first(html, selector))?.text.trim() || '';
  const chapterId = url => 1 + ((shaPrefix(url) / 0x100000) & 0x1fffffff);
  const bookId = url => 0x10000000 | ((shaPrefix(pluginId + '\n' + url) / 0x100000) & 0x0fffffff);
  const nextId = id => 0x10000000 | ((id + 1) & 0x0fffffff);

  function address(link, base = origin, external = false) {
    if (!link?.trim()) return null;
    try {
      const url = new URL(link, base);
      return url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash &&
        (external || url.origin === origin) ? url.href : null;
    } catch {
      return null;
    }
  }

  async function get(url, allowMissing = false) {
    const response = await host.http.fetch(url, {headers: {
      Accept: 'text/html,application/xhtml+xml',
      'User-Agent': 'Reading/SourceExtensions-1',
    }});
    if (allowMissing && response.status === 404) return null;
    if (response.status < 200 || response.status >= 300) {
      throw new Error('ESJ Zone HTTP ' + response.status);
    }
    return response.body;
  }

  async function book(html, url, id, title) {
    const [author, summary, image, tags] = await Promise.all([
      value(html, selectors.author), value(html, selectors.summary),
      first(html, selectors.cover), select(html, selectors.tags),
    ]);
    return {
      id, title, author, summary,
      genre: tags.slice(0, 80).map(tag => tag.text.trim()).join(' / '),
      colors: [0xff4d6457, 0xff252d30],
      coverUrl: address(image?.attributes.src ?? image?.attributes['data-src'], url, true),
    };
  }

  async function listPage(path, paged, page) {
    if (!paged && page > 1) return {items: [], totalPages: 1};
    const url = origin + path;
    const html = await get(url);
    const items = new Map();
    const fields = [selectors.link, selectors.author, selectors.summary, selectors.cover, selectors.tags].join(', ');
    const cards = (await select(html, selectors.books)).slice(0, 1000);
    // One selector RPC per card, in batches to bound outstanding bridge work.
    for (let offset = 0; offset < cards.length; offset += 24) {
      const batch = await Promise.all(cards.slice(offset, offset + 24).map(async card => {
        const rows = await select(card.html, fields);
        const link = rows.find(row => row.attributes.href?.includes('/detail/'));
        const target = address(link?.attributes.href, url);
        const title = link?.text.trim();
        if (!target || !title) return null;
        const id = await rememberBook(target, () => bookId(target), nextId);
        const hasClass = (row, name) => row.attributes.class?.split(/\s+/).includes(name);
        const tags = rows.filter(row => row.attributes.href?.startsWith('/tags/') && hasClass(row, 'tag'));
        const author = rows.find(row => row.attributes.href?.startsWith('/tags/') && !hasClass(row, 'tag'));
        const summary = rows.find(row => hasClass(row, 'description'));
        const image = rows.find(row => row.attributes.src || row.attributes['data-src']);
        return {
          id, title, author: author?.text.trim() || '', summary: summary?.text.trim() || '',
          genre: tags.slice(0, 80).map(tag => tag.text.trim()).join(' / '),
          colors: [0xff4d6457, 0xff252d30],
          coverUrl: address(image?.attributes['data-src'] || image?.attributes.src, target, true),
        };
      }));
      for (const item of batch) if (item) items.set(item.id, item);
    }
    return {items: [...items.values()], totalPages: paged ? null : 1};
  }

  function readBook(id, refresh) {
    return Promise.resolve(bookKey(id)).then(url => url ? books.load(id, refresh, async () => {
      const html = await get(url, true);
      if (html === null) return null;
      const chapters = await toc({url, html});
      return {url, html, chapters};
    }) : null);
  }

  async function readChapter(id, chapterId, refresh) {
    const doc = await readBook(id, refresh);
    const chapter = doc?.chapters.get(chapterId);
    if (!chapter) throw new Error('书源未找到此章节');
    return chapterPages.load(chapter.target, refresh, async () => ({
      url: chapter.target, html: await get(chapter.target),
    }));
  }

  async function toc({url, html}) {
    const chapters = new Map();
    const seen = new Set();
    for (const row of (await select(html, selectors.chapters)).slice(0, 5000)) {
      const target = address(row.attributes.href, url);
      const title = row.text.trim();
      if (!target || !title || seen.has(target)) continue;
      seen.add(target);
      let id = chapterId(target);
      while (chapters.has(id)) id++;
      chapters.set(id, {target, title});
    }
    return chapters;
  }

  function account(ignoreSignout = false) {
    return accounts.load('account', ignoreSignout, async () => {
      if (!ignoreSignout && await host.storage.get('signedOut')) return {loggedIn: false};
      const html = await get(origin + '/list-21/');
      const name = await value(html, selectors.account);
      return name ? {loggedIn: true, name} : {loggedIn: false};
    });
  }

  function clearSessionCaches() {
    accounts.clear();
    books.clear();
    chapterPages.clear();
  }

  async function comments(html) {
    if (!await first(html, '#content_end')) throw new Error('官网未返回评论区');
    const rows = (await select(html, selectors.reviews)).slice(0, 5000);
    const items = await Promise.all(rows.map(async (row, index) => {
      const [body, author, createdAt, quote] = await Promise.all([
        first(row.html, selectors.reviewContent), value(row.html, selectors.reviewAuthor),
        value(row.html, selectors.reviewDate), value(row.html, 'blockquote'),
      ]);
      const content = markupText(body?.html || '', null, '\n\n');
      if (!content) return null;
      const id = /^comment-(\d+)$/.exec(row.attributes.id)?.[1] || String(-(index + 1));
      return {id, author, content: quote ? '「' + quote + '」\n' + content : content,
        ...(createdAt ? {createdAt} : {})};
    }));
    return items.filter(Boolean);
  }

  registerSource({
    channels: () => [{id: 'catalog', name: '原创小说'}, {id: 'favorites', name: '个人收藏'}]
      .map(channel => ({...channel, sorts: [], searchModes: ['tags']})),
    async list({channelId, page = 1}) {
      if (channelId !== 'favorites') return listPage('/list-21/', false, page);
      if (!(await account()).loggedIn) throw new Error('请先登录 ESJ Zone');
      return listPage('/my/favorite/' + page, true, page);
    },
    async search({query, page = 1, channelId}) {
      query = query.trim();
      if (channelId === 'favorites') {
        if (!(await account()).loggedIn) throw new Error('请先登录 ESJ Zone');
        const result = await listPage('/my/favorite/' + page, true, page);
        if (query) result.items = result.items.filter(item => item.genre.split(' / ').includes(query));
        return result;
      }
      return listPage(query ? '/tags/' + encodeURIComponent(query) + '/' : '/list-21/', false, page);
    },
    async detail({id, refresh}) {
      const doc = await readBook(id, refresh);
      if (!doc) return null;
      return doc.detail ??= (async () => {
        const title = await value(doc.html, selectors.title) || await value(doc.html, 'h1') ||
          await value(doc.html, 'title');
        return title ? {...await book(doc.html, doc.url, id, title), chapterCount: doc.chapters.size} : null;
      })().catch(error => {
        delete doc.detail;
        throw error;
      });
    },
    async chapters({id, refresh}) {
      const doc = await readBook(id, refresh);
      return doc ? [...doc.chapters].map(([id, row]) => ({id, title: row.title})) : [];
    },
    async content({id, chapterId, refresh}) {
      const doc = await readChapter(id, chapterId, refresh);
      const body = await first(doc.html, selectors.content);
      if (!body) throw new Error('正文选择器未匹配');
      return {content: markupText(body.html, doc.url)};
    },
    async reviews({id, page = 1, refresh}) {
      const doc = page === 1 ? await readBook(id, refresh) : null;
      return doc ? comments(doc.html) : [];
    },
    async chapterReviews({id, chapterId, page = 1, refresh}) {
      if (page !== 1) return [];
      const doc = await readChapter(id, chapterId, refresh);
      return comments(doc.html);
    },
    async bookUrl({id, chapterId}) {
      const url = chapterId == null ? await bookKey(id) : (await readBook(id))?.chapters.get(chapterId)?.target;
      if (!url) throw new Error('书源未找到此页面');
      return {url};
    },
    account: () => account(),
    async login() {
      clearSessionCaches();
      const result = await host.login.openWeb(origin + '/my/login');
      if (!result?.loggedIn) return {loggedIn: false};
      clearSessionCaches();
      const verified = await account(true);
      if (verified.loggedIn) await host.storage.remove('signedOut');
      return {loggedIn: verified.loggedIn};
    },
    async logout() {
      clearSessionCaches();
      await host.storage.set('signedOut', true);
      await get(origin + '/my/logout');
      const verified = await account(true);
      accounts.clear();
      if (verified.loggedIn) throw new Error('官网仍显示已登录，请重试');
      return {loggedIn: false};
    },
  });
})();
