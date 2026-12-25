(() => {
  const origin = 'https://www.esjzone.one';
  const pluginId = 'one.esjzone.reading';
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
  const chapterId = async url => 1 + (parseInt((await host.crypto.sha256(url)).slice(0, 8), 16) & 0x1fffffff);
  const bookId = async url => 0x10000000 |
    (parseInt((await host.crypto.sha256(pluginId + '\n' + url)).slice(0, 8), 16) & 0x0fffffff);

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
    for (const card of (await select(html, selectors.books)).slice(0, 1000)) {
      const link = await first(card.html, selectors.link);
      const target = address(link?.attributes.href, url);
      const title = link?.text.trim();
      if (!target || !title) continue;
      let id = await bookId(target);
      for (;;) {
        const saved = await host.storage.get('book:' + id);
        if (!saved || saved === target) break;
        id = 0x10000000 | ((id + 1) & 0x0fffffff);
      }
      await host.storage.set('book:' + id, target);
      items.set(id, await book(card.html, target, id, title));
    }
    return {items: [...items.values()], totalPages: paged ? null : 1};
  }

  async function readBook(id) {
    const url = await host.storage.get('book:' + id);
    if (!url) return null;
    const html = await get(url, true);
    return html === null ? null : {url, html};
  }

  async function toc({url, html}) {
    const chapters = new Map();
    const seen = new Set();
    for (const row of (await select(html, selectors.chapters)).slice(0, 5000)) {
      const target = address(row.attributes.href, url);
      const title = row.text.trim();
      if (!target || !title || seen.has(target)) continue;
      seen.add(target);
      let id = await chapterId(target);
      while (chapters.has(id)) id++;
      chapters.set(id, {target, title});
    }
    return chapters;
  }

  async function plain(html) {
    const markup = html
      .replace(/<(script|style|iframe|noscript|nav)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
      .replace(/[\t\r\n\f ]+/g, ' ')
      .replace(/<\/?(?:br|p|div|section|blockquote|li|h[1-6])\b[^>]*>/gi, '\n');
    return (await value(markup, 'body')).split('\n').map(line => line.trim()).filter(Boolean).join('\n\n');
  }

  async function account(ignoreSignout = false) {
    if (!ignoreSignout && await host.storage.get('signedOut')) return {loggedIn: false};
    const html = await get(origin + '/list-21/');
    const name = await value(html, selectors.account);
    return name ? {loggedIn: true, name} : {loggedIn: false};
  }

  registerSource({
    channels: () => [{id: 'catalog', name: '原创小说'}, {id: 'favorites', name: '个人收藏'}],
    filters: () => [],
    async list({channelId, page}) {
      if (channelId !== 'favorites') return listPage('/list-21/', false, page);
      if (!(await account()).loggedIn) throw new Error('请先登录 ESJ Zone');
      return listPage('/my/favorite/' + page, true, page);
    },
    search: ({query, page}) => query.trim()
      ? listPage('/tags/' + encodeURIComponent(query.trim()) + '/', false, page)
      : listPage('/list-21/', false, page),
    async detail({id}) {
      const doc = await readBook(id);
      if (!doc) return null;
      const title = await value(doc.html, selectors.title) || await value(doc.html, 'h1') ||
        await value(doc.html, 'title');
      return title ? {...await book(doc.html, doc.url, id, title), chapterCount: (await toc(doc)).size} : null;
    },
    async chapters({id}) {
      const doc = await readBook(id);
      return doc ? [...await toc(doc)].map(([id, row]) => ({id, title: row.title})) : [];
    },
    async content({id, chapterId}) {
      const doc = await readBook(id);
      const chapter = doc && (await toc(doc)).get(chapterId);
      if (!chapter) throw new Error('书源未找到此章节');
      const body = await first(await get(chapter.target), selectors.content);
      if (!body) throw new Error('正文选择器未匹配');
      return {content: await plain(body.html)};
    },
    async reviews({id, page}) {
      const doc = page === 1 ? await readBook(id) : null;
      if (!doc) return [];
      if (!await first(doc.html, '#content_end')) throw new Error('官网未返回评论区');
      const rows = (await select(doc.html, selectors.reviews)).slice(0, 5000);
      const items = await Promise.all(rows.map(async (row, index) => {
        const body = await first(row.html, selectors.reviewContent);
        const author = await value(row.html, selectors.reviewAuthor);
        const createdAt = await value(row.html, selectors.reviewDate);
        const content = await plain(body?.html || '');
        if (!content) return null;
        const quote = await value(row.html, 'blockquote');
        const id = /^comment-(\d+)$/.exec(row.attributes.id)?.[1] || String(-(index + 1));
        return {id, author, content: quote ? '「' + quote + '」\n' + content : content,
          ...(createdAt ? {createdAt} : {})};
      }));
      return items.filter(Boolean);
    },
    account: () => account(),
    async login() {
      const result = await host.login.openWeb(origin + '/my/login');
      if (!result?.loggedIn) return {loggedIn: false};
      const verified = await account(true);
      if (verified.loggedIn) await host.storage.remove('signedOut');
      return {loggedIn: verified.loggedIn};
    },
    async logout() {
      await host.storage.set('signedOut', true);
      await get(origin + '/my/logout');
      if ((await account(true)).loggedIn) throw new Error('官网仍显示已登录，请重试');
      return {loggedIn: false};
    },
  });
})();
