'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file));
const sha = (data, algorithm = 'sha256') => crypto.createHash(algorithm).update(data).digest('hex');
const json = file => JSON.parse(read(file));
const string = value => typeof value === 'string';
const nonempty = value => string(value) && value.trim().length > 0;
const boolean = value => typeof value === 'boolean';
const integer = value => Number.isSafeInteger(value) && value >= 0;
const id = value => integer(value) && value > 0;
const nullable = check => value => value === null || check(value);
const optional = check => ({check});
const array = check => value => Array.isArray(value) && value.every(check);
const exact = (value, fields) => {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value));
  for (const key of Object.keys(value)) assert.ok(Object.hasOwn(fields, key), 'Unexpected field ' + key);
  for (const [key, rule] of Object.entries(fields)) {
    if (typeof rule === 'function') assert.ok(Object.hasOwn(value, key) && rule(value[key]), 'Invalid ' + key);
    else if (Object.hasOwn(value, key)) assert.ok(rule.check(value[key]), 'Invalid optional ' + key);
  }
  return true;
};
const absoluteUrl = value => string(value) && /^https?:$/.test(new URL(value).protocol);
const book = value => exact(value, {
  id, title: nonempty, author: optional(string), genre: optional(string), summary: optional(string),
  colors: optional(value => array(Number.isSafeInteger)(value) && value.length >= 2),
  isComplete: optional(boolean), coverUrl: optional(nullable(absoluteUrl)), isbn: optional(nullable(string)),
  lastUpdate: optional(nullable(string)), chapterCount: optional(integer),
});
const bookPage = value => exact(value, {
  items: array(book), totalPages: optional(nullable(integer)), totalItems: optional(nullable(integer)),
});
const replyFields = {id: nonempty, author: string, content: string, createdAt: optional(string)};
const reply = value => exact(value, replyFields);
const review = value => exact(value, {...replyFields, replyCount: optional(integer), replies: optional(array(reply))});
const comments = check => value => Array.isArray(value) ? array(check)(value) : exact(value, {
  items: array(check), totalPages: nullable(integer),
});
const sortKey = value => ['lastUpdate', 'postDate', 'allVisit', 'goodNum', 'fullFlag'].includes(value);
const searchMode = value => ['all', 'title', 'author', 'tags', 'id'].includes(value);
const resultSchemas = {
  channels: array(value => exact(value, {
    id: nonempty, name: nonempty, sorts: array(sortKey), searchModes: array(searchMode),
  })),
  filters: array(value => exact(value, {
    id: nonempty, name: nonempty, options: array(option => exact(option, {value: nonempty, label: nonempty})),
  })),
  list: bookPage,
  search: bookPage,
  detail: nullable(book),
  chapters: array(value => exact(value, {id, title: nonempty, volumeId: optional(integer), volumeTitle: optional(string)})),
  content: value => exact(value, {content: string}),
  reviews: comments(review),
  chapterReviews: comments(review),
  reviewReplies: comments(reply),
  postReview: value => exact(value, {ok: result => result === true}),
  bookUrl: value => exact(value, {url: url => absoluteUrl(url) && new URL(url).protocol === 'https:'}),
  favorite: value => exact(value, {
    favorited: boolean, folderId: nullable(nonempty),
    folders: optional(array(folder => exact(folder, {id: nonempty, title: nonempty}))),
  }),
  account: value => exact(value, {loggedIn: boolean, name: optional(string)}),
  login: value => exact(value, {loggedIn: boolean}),
  logout: value => exact(value, {loggedIn: boolean}),
  exportEpub: value => exact(value, {base64: nonempty, filename: name => string(name) && /\.epub$/i.test(name)}),
};
const required = ['list', 'search', 'detail', 'chapters', 'content'];
const listArgs = {channelId: '', filters: {}, sort: 'lastupdate', page: 1, refresh: false};
const searchArgs = {query: '测试', field: 'all', page: 1, refresh: false};
const fixtures = new Map([
  ['one.esjzone.reading', ['esjzone', verifyEsj]],
  ['cc.novalpie.reading', ['novalpie', verifyNovalPie]],
  ['cc.novelia.reading', ['novelia', verifyNovelia]],
]);

function load(entry, routes, html, login, store = new Map()) {
  const [directory] = fixtures.get(entry.id);
  assert.equal(entry.manifest, 'plugins/' + directory + '/manifest.json');
  assert.equal(entry.sha256, sha(read(entry.manifest)));
  const manifest = json(entry.manifest);
  exact(manifest, {
    schema: value => value === 2, id: value => value === entry.id, name: nonempty,
    version: value => value === '1.1.0', minApp: value => value === '0.3.0',
    description: nonempty, icon: value => value === 'icon.png', entry: value => value === 'source.js',
    entrySha256: value => string(value) && /^[a-f0-9]{64}$/.test(value),
    hosts: array(value => string(value) && /^(\*\.)?[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(value)),
    capabilities: array(value => Object.hasOwn(resultSchemas, value)),
  });
  assert.equal(new Set(manifest.capabilities).size, manifest.capabilities.length);
  for (const method of required) assert.ok(manifest.capabilities.includes(method), method);
  const icon = read('plugins/' + directory + '/' + manifest.icon);
  assert.equal(icon.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(icon.subarray(12, 16).toString(), 'IHDR');
  assert.equal(icon.readUInt32BE(16), 128);
  assert.equal(icon.readUInt32BE(20), 128);
  const source = read('plugins/' + directory + '/' + manifest.entry);
  assert.equal(manifest.entrySha256, sha(source));

  const storageCalls = [];
  const selectors = [];
  let elapsed = 0;
  const calls = new Set();
  const requests = [];
  let registered;
  const host = {
    http: {
      async fetch(raw, {method = 'GET', headers = {}, body, responseType} = {}) {
        const url = new URL(raw);
        assert.equal(url.protocol, 'https:');
        assert.ok(manifest.hosts.includes(url.hostname), raw);
        assert.ok(['GET', 'POST', 'DELETE', 'PUT', 'PATCH', 'HEAD'].includes(method));
        for (const [name, value] of Object.entries(headers)) {
          assert.doesNotMatch(name, /^(cookie|host|content-length|connection|transfer-encoding|proxy-authorization)$/i);
          assert.equal(typeof value, 'string');
        }
        const query = Object.fromEntries(url.searchParams);
        requests.push({url, method, query, headers, body, responseType});
        const respond = routes[method + ' ' + url.hostname + url.pathname] || routes[method + ' ' + url.pathname];
        assert.ok(respond, 'Unexpected request ' + method + ' ' + url.href);
        const response = await respond({query, headers, body, responseType, url});
        const isText = typeof response.body === 'string';
        return {
          status: response.status ?? 200, url: url.href,
          headers: {'content-type': isText ? 'text/html' : 'application/json', ...response.headers},
          body: isText ? response.body : JSON.stringify(response.body),
          base64: response.base64,
        };
      },
    },
    html: {select: async (markup, selector) => {
      selectors.push({markup, selector});
      return html(markup, selector);
    }},
    storage: {
      get: async key => { storageCalls.push(['get', key]); return store.get(key) ?? null; },
      set: async (key, value) => {
        storageCalls.push(['set', key]);
        store.set(key, JSON.parse(JSON.stringify(value)));
        return null;
      },
      remove: async key => { storageCalls.push(['remove', key]); store.delete(key); return null; },
    },
    crypto: Object.fromEntries(['sha256', 'md5', 'base64'].map(method => [method, () => {
      assert.fail('Unexpected crypto bridge call: ' + method);
    }])),
    login: {openWeb: async url => {
      assert.ok(manifest.capabilities.includes('login'));
      assert.ok(manifest.hosts.includes(new URL(url).hostname));
      return login(url);
    }},
  };
  Object.values(host).forEach(Object.freeze);
  const entryScript = source.toString();
  const hooks = entryScript.replace(/\}\)\(\);\s*$/, `
    testPrimitives(typeof shaPrefix === 'function' ? shaPrefix : null,
      typeof tokenClaims === 'function' ? tokenClaims : null);
  })();`);
  vm.runInNewContext(hooks, {
    host: Object.freeze(host), URL, URLSearchParams,
    Date: class extends Date { static now() { return super.now() + elapsed; } },
    testPrimitives(hash, decode) {
      if (hash) {
        for (const value of ['', 'abc', '中文📚', '\ud800', ...[55, 56, 64, 120].map(size => 'a'.repeat(size))]) {
          assert.equal(hash(value), parseInt(sha(value).slice(0, 13), 16));
        }
      }
      if (decode) {
        const claims = {sub: '读者📚ÿÿ', exp: 4102444800};
        const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
        assert.deepEqual(JSON.parse(JSON.stringify(decode('fixture.' + payload + '.sig'))), claims);
        assert.throws(() => decode('fixture.?.sig'), /Invalid JWT payload/);
      }
    },
    registerSource(value) { assert.equal(registered, undefined); registered = value; },
  }, {filename: entry.manifest.replace('manifest.json', manifest.entry), timeout: 1000});
  assert.deepEqual(Object.keys(registered).sort(), [...manifest.capabilities].sort());
  for (const method of manifest.capabilities) assert.equal(typeof registered[method], 'function', method);
  return {
    requests, selectors, storageCalls, store,
    advance(ms) { elapsed += ms; },
    times(pathname) { return requests.filter(request => request.url.pathname === pathname).length; },
    async call(method, args = {}) {
      const result = await registered[method](args);
      const bridged = JSON.parse(JSON.stringify(result));
      assert.ok(resultSchemas[method](bridged), 'Invalid result for ' + method);
      calls.add(method);
      return bridged;
    },
    done() {
      assert.deepEqual([...calls].sort(), [...manifest.capabilities].sort(), 'Untested capabilities');
    },
  };
}

const node = (text = '', html = '', attributes = {}) => ({text, html, attributes});
function htmlMock(rows) {
  return (markup, selector) => {
    assert.notEqual(selector, 'body', 'Unexpected plain HTML bridge call');
    assert.ok(Object.hasOwn(rows, selector), 'Unexpected CSS selector ' + selector);
    return rows[selector](markup);
  };
}

async function verifyEsj(entry) {
  let signedIn = false;
  const cardFields = [
    ".card-title a[href*='/detail/'], .product-title a[href*='/detail/']",
    "ul.book-detail li a[href^='/tags/'], .card-other a[href^='/tags/']",
    '.description', '.main-img [data-src], .main-img img, .product-gallery img, .product-thumb img',
    ".widget-tags.hidden-lg-up a.tag[href^='/tags/']",
  ].join(', ');
  const sample = htmlMock({
    '.card.mb-30, .product-item': markup => markup === 'catalog' ? [node('', 'card')] : [],
    [cardFields]: () => [
      node('测试', '', {href: '/detail/123.html'}), node('作者', '', {href: '/tags/作者'}),
      node('摘要', '', {class: 'description'}), node('', '', {'data-src': 'https://covers.example.org/1.jpg'}),
      node('奇幻', '', {href: '/tags/奇幻', class: 'badge tag'}),
    ],
    '.book-detail h2': () => [node('测试')],
    "ul.book-detail li a[href^='/tags/'], .card-other a[href^='/tags/']": () => [node('作者')],
    '.description': () => [node('摘要')],
    '.main-img [data-src], .main-img img, .product-gallery img, .product-thumb img': () =>
      [node('', '', {'data-src': 'https://covers.example.org/1.jpg'})],
    ".widget-tags.hidden-lg-up a.tag[href^='/tags/']": () => [node('奇幻')],
    "#chapterList a[href*='/forum/'][href$='.html']": () =>
      [node('第一章', '', {href: '/forum/123/1.html'}), node('重复', '', {href: '/forum/123/1.html'}),
        node('第二章', '', {href: '/forum/123/2.html'})],
    '.forum-content': () => [node('', '<p>第一段<br>第二段<img src="/pic.jpg?x=1&amp;y=2"></p><script>noise</script>')],
    '.account-link .user-name': () => signedIn ? [node('读者')] : [],
    '#content_end': () => [node()],
    '.comments-section .comment': () => [node('', 'comment', {id: 'comment-22'})],
    '.comment-title': () => [node('读者')],
    '.comment-meta:not(.comment-floor)': () => [node('2026-01-01')],
    '.comment-text': () => [node('', '评论')],
    blockquote: () => [],
  });
  const routes = {
    'GET /list-21/': ({headers}) => {
      assert.equal(headers['User-Agent'], 'Reading/SourceExtensions-1');
      return {body: 'catalog'};
    },
    'GET /tags/%E6%B8%AC%20%E8%A9%A6/': () => ({body: 'catalog'}),
    'GET /detail/123.html': () => ({body: 'detail'}),
    'GET /forum/123/1.html': () => ({body: 'chapter'}),
    'GET /forum/123/2.html': () => ({body: 'chapter'}),
    'GET /my/favorite/2': () => ({body: 'catalog'}),
    'GET /my/logout': () => { signedIn = false; return {body: ''}; },
  };
  const plugin = load(entry, routes, sample, async url => {
    assert.equal(url, 'https://www.esjzone.one/my/login');
    signedIn = true;
    return {loggedIn: true};
  });
  const {call} = plugin;
  assert.deepEqual(await call('channels'), [
    {id: 'catalog', name: '原创小说', sorts: [], searchModes: ['tags']},
    {id: 'favorites', name: '个人收藏', sorts: [], searchModes: ['tags']},
  ]);
  const [book] = (await call('list', listArgs)).items;
  assert.equal(book.id, 0x10000000 | (parseInt(sha('one.esjzone.reading\nhttps://www.esjzone.one/detail/123.html').slice(0, 8), 16) & 0x0fffffff));
  assert.equal((await call('search', {...searchArgs, query: '測 試', field: 'tags'})).items[0].id, book.id);
  assert.deepEqual(await call('list', {...listArgs, page: 2}), {items: [], totalPages: 1});
  assert.equal(book.genre, '奇幻');
  assert.equal(book.author, '作者');
  assert.equal(book.summary, '摘要');
  assert.equal(book.coverUrl, 'https://covers.example.org/1.jpg');
  assert.equal(plugin.selectors.filter(row => row.markup === 'card').length, 2);
  assert.deepEqual(plugin.storageCalls, [['get', 'book:' + book.id], ['set', 'book:' + book.id]]);
  assert.equal((await call('detail', {id: book.id})).chapterCount, 2);
  assert.equal(await call('detail', {id: 1}), null);
  const chapters = await call('chapters', {id: book.id});
  assert.equal(chapters.length, 2);
  assert.equal(chapters[0].id, 1 + (parseInt(sha('https://www.esjzone.one/forum/123/1.html').slice(0, 8), 16) & 0x1fffffff));
  const chapter = {id: book.id, chapterId: chapters[0].id};
  assert.deepEqual(await call('content', chapter), {
    content: '第一段\n\n第二段\n\n<!--image-->https://www.esjzone.one/pic.jpg?x=1&y=2<!--image-->',
  });
  await call('content', {...chapter, chapterId: chapters[1].id});
  assert.equal((await call('chapterReviews', chapter))[0].id, '22');
  assert.deepEqual(await call('chapterReviews', {...chapter, page: 2}), []);
  assert.deepEqual(await call('bookUrl', chapter), {url: 'https://www.esjzone.one/forum/123/1.html'});
  assert.deepEqual(await call('bookUrl', {id: book.id}), {url: 'https://www.esjzone.one/detail/123.html'});
  assert.equal(plugin.times('/detail/123.html'), 1);
  assert.equal(plugin.times('/forum/123/1.html'), 1);
  await call('detail', {id: book.id, refresh: true});
  assert.equal(plugin.times('/detail/123.html'), 2);
  plugin.advance(300001);
  await Promise.all([call('detail', {id: book.id}), call('chapters', {id: book.id})]);
  assert.equal(plugin.times('/detail/123.html'), 3);
  assert.equal((await call('reviews', {id: book.id, page: 1}))[0].id, '22');
  assert.deepEqual(await call('reviews', {id: book.id, page: 2}), []);
  assert.deepEqual(await call('account'), {loggedIn: false});
  assert.deepEqual(await call('login'), {loggedIn: true});
  assert.equal((await call('account')).name, '读者');
  await call('chapters', {id: book.id});
  assert.equal(plugin.times('/detail/123.html'), 4);
  assert.equal((await call('list', {...listArgs, channelId: 'favorites', page: 2})).items[0].id, book.id);
  assert.deepEqual(await call('logout'), {loggedIn: false});
  assert.deepEqual(await call('account'), {loggedIn: false});
  const restarted = load(entry, routes, sample, undefined, plugin.store);
  assert.equal((await restarted.call('detail', {id: book.id})).id, book.id);
  assert.equal((await restarted.call('list', listArgs)).items[0].id, book.id);
  assert.deepEqual(restarted.storageCalls, [['get', 'book:' + book.id]]);
  plugin.done();
}

async function verifyNovalPie(entry) {
  let profileStatus = 401;
  let readerBody = 'chapter';
  let readerStatus = 200;
  let favorited = false;
  let expectedSort = 'favorite_count';
  const token = 'fixture.' + Buffer.from(JSON.stringify({exp: 1})).toString('base64url') + '.signature';
  const row = {novel_id: 8, title: '译名', authorName: '作者', description: '<p>简介 &amp; &#x1f4da;</p><script>ignore</script>', platform: 'translated',
    tags: ['标签'], chapterNum: 2, status: 'completed', photoTrueUrl: '/cover.png'};
  const wrapped = value => ({body: {success: true, data: value}});
  const plugin = load(entry, {
    'GET /api/search': ({query}) => {
      assert.deepEqual(query, query.tags ? {
        page: '2', limit: '60', tags: 'abc,甲', scope: 'all', match_type: 'fuzzy_strict',
        sort_by: 'relevance', sort_order: 'desc',
      } : query.q ? {
        page: '1', limit: '60', q: '测试', scope: 'author', match_type: 'fuzzy_strict',
        sort_by: 'relevance', sort_order: 'desc',
      } : {
        page: '1', limit: '60', scope: 'all', match_type: 'fuzzy_strict',
        sort_by: expectedSort, sort_order: 'desc',
      });
      const results = query.q || query.tags ? [row]
        : Array.from({length: 60}, (_, index) => ({...row, novel_id: 8 + index}));
      return wrapped({results, pagination: {total: 120, limit: 60}});
    },
    'GET /api/favorites': ({query, headers}) => {
      assert.equal(headers.Authorization, 'Bearer fresh-token');
      assert.deepEqual(query, {page: '1', limit: '20', type: 'novel', sort_field: 'created_at', sort_order: 'desc'});
      return wrapped({favorites: [{novel: row, object_id: 8}]});
    },
    'GET /api/novels/8/detail': () => wrapped(row),
    'GET /api/novels/9/detail': () => ({status: 404, body: {}}),
    ...Object.fromEntries(Array.from({length: 24}, (_, index) => {
      const remote = 30 + index;
      return ['GET /api/novels/' + remote + '/detail', () => wrapped({...row, novel_id: remote})];
    })),
    'GET /api/v2/novels/8/chapters': () => wrapped({chapters: [
      {chapter_id: '21', title_zh: '第一章', title: '原名'},
      {id: 21, title: '重复'},
      {id: 22, chapter_number: 4},
    ]}),
    'GET /book/8/21': () => ({body: readerBody, status: readerStatus}),
    'GET /book/8/22': () => ({body: 'chapter'}),
    'GET /api/comments': ({query}) => {
      const chapter = query.type === 'chapter';
      assert.deepEqual(query, chapter ? {type: 'chapter', book_id: '8', chapter_id: '21', page: '1', limit: '10'}
        : {type: 'book', book_id: '8', page: '2', limit: '10'});
      return wrapped({pagination: {pages: 3}, comments: [{
        id: chapter ? 61 : 51, authorName: '读者', content: '评论', createdAt: '2026-01-01',
        replyCount: 1, ...(chapter ? {} : {replies: [{id: 52, authorName: '作者', content: '回复'}]}),
      }]});
    },
    'GET /api/comments/61/replies': ({query}) => {
      assert.deepEqual(query, {page: '2', limit: '10'});
      return wrapped({pagination: {pages: 2}, replies: [{id: 62, authorName: '作者', content: '章节回复'}]});
    },
    'POST /api/comments': ({body, headers}) => {
      assert.equal(headers['Content-Type'], 'application/json');
      const data = JSON.parse(body);
      assert.deepEqual(data, data.type === 'chapter'
        ? {type: 'chapter', book_id: 8, chapter_id: 21, content: '章节评'}
        : {type: 'book', book_id: 8, content: '书评'});
      return wrapped({});
    },
    'POST /api/comments/51/replies': ({body}) => {
      assert.deepEqual(JSON.parse(body), {content: '回复正文'});
      return {status: 204, body: ''};
    },
    'GET /api/favorites/status': ({query}) => {
      assert.deepEqual(query, {object_id: '8', type: 'translated'});
      return wrapped({isFavorited: favorited});
    },
    'POST /api/favorites': ({body}) => {
      assert.deepEqual(JSON.parse(body), {
        object_id: 8, favorite_type: 'translated', action: favorited ? 'remove' : 'add', group_id: 0,
      });
      favorited = !favorited;
      return wrapped({});
    },
    'GET /api/users/me': ({headers}) => {
      if (profileStatus === 401) return {status: 401, body: {}};
      assert.equal(headers.Authorization, 'Bearer fresh-token');
      return wrapped({user: {id: 2, username: '读者'}});
    },
    'POST /api/sessions/refresh': ({headers}) => {
      assert.equal(headers['Content-Type'], 'application/json');
      return profileStatus === 401 ? {status: 401, body: {}} : wrapped({token: 'fresh-token'});
    },
    'DELETE /api/sessions': ({headers}) => {
      assert.equal(headers.Authorization, 'Bearer fresh-token');
      return {status: 204, body: ''};
    },
  }, htmlMock({
    'article.reader-content > .chapter-item[data-chapter-id="21"]': markup => markup === 'chapter' ? [node()] : [],
    'article.reader-content > .chapter-item[data-chapter-id="22"]': () => [node()],
    'article.reader-content > .chapter-item[data-chapter-id="21"] > .chapter-separator > h2': () => [node('第一章')],
    'article.reader-content > .chapter-item[data-chapter-id="22"] > .chapter-separator > h2': () => [],
    'article.reader-content > .chapter-item[data-chapter-id="22"] > .chapter-separator + div:not([class])': () =>
      [node('次章', '<p>次章</p>')],
    'article.reader-content > .chapter-item': () => [],
    'article.reader-content > .page-container > .page-content, article.reader-content > div:not([class])': () => [],
    'article.reader-content > .chapter-item[data-chapter-id="21"] > .chapter-separator + div:not([class])': () =>
      [node('正文', '<p>正文<img src="https://covers.example.org/illustration.jpg"></p><div hidden>隐藏</div>')],
    '.max-w-md > .text-red-600': () => [],
  }), async url => {
    assert.equal(url, 'https://novalpie.cc/login');
    profileStatus = 200;
    return {loggedIn: true, token};
  });
  const {call} = plugin;
  assert.deepEqual(await call('channels'), [
    {id: 'novalPie', name: 'NovalPie 书目', sorts: ['lastUpdate', 'postDate', 'allVisit', 'goodNum'],
      searchModes: ['all', 'title', 'author', 'tags', 'id']},
    {id: 'novalPieFavorites', name: 'NovalPie 收藏', sorts: [], searchModes: ['all']},
  ]);
  const page = await call('list', {...listArgs, sort: 'goodnum'});
  const [book] = page.items;
  assert.equal(page.items.length, 60);
  assert.equal(plugin.selectors.length, 0);
  assert.equal(book.id, 0x20000008);
  assert.equal(book.summary, '简介 & 📚');
  for (const [sort, remoteSort] of [
    ['goodNum', 'favorite_count'], ['postDate', 'created_at'], ['postdate', 'created_at'],
    ['allVisit', 'site_read_count'], ['allvisit', 'site_read_count'], ['lastUpdate', 'updated_at'],
  ]) {
    expectedSort = remoteSort;
    await call('list', {...listArgs, sort});
  }
  assert.equal(page.totalPages, 2);
  assert.equal((await call('search', {...searchArgs, field: 'author'})).items[0].id, book.id);
  assert.equal((await call('search', {...searchArgs, query: '#甲 ＃abc,甲', field: 'tags', page: 2})).items[0].id, book.id);
  assert.equal((await call('search', {...searchArgs, field: 'id', query: '8'})).items[0].id, book.id);
  assert.equal(await call('detail', {id: 0x20000009}), null);
  assert.deepEqual(await call('detail', {id: book.id}), book);
  assert.deepEqual(await call('chapters', {id: book.id}), [{id: 21, title: '第一章'}, {id: 22, title: '第 4 章'}]);
  const bookArgs = {id: book.id};
  const chapterArgs = {...bookArgs, chapterId: 21};
  const reviews = await call('reviews', {...bookArgs, page: 2});
  assert.equal(reviews.totalPages, 3);
  assert.deepEqual(reviews.items[0].replies, [{id: '52', author: '作者', content: '回复'}]);
  assert.equal(reviews.items[0].replyCount, 1);
  assert.deepEqual(await call('reviewReplies', {...bookArgs, reviewId: '51'}),
    {items: reviews.items[0].replies, totalPages: 1});
  assert.equal((await call('chapterReviews', chapterArgs)).items[0].id, '61');
  assert.equal((await call('reviewReplies', {...chapterArgs, reviewId: '61', page: 2})).items[0].id, '62');
  assert.deepEqual(await call('bookUrl', bookArgs), {url: 'https://novalpie.cc/book/8'});
  assert.deepEqual(await call('bookUrl', chapterArgs), {url: 'https://novalpie.cc/book/8/21'});
  await call('chapters', bookArgs);
  assert.equal(plugin.times('/api/novels/8/detail'), 1);
  assert.equal(plugin.times('/api/v2/novels/8/chapters'), 1);
  assert.deepEqual(await call('account'), {loggedIn: false});
  assert.deepEqual(await call('login'), {loggedIn: true});
  assert.equal((await call('account')).name, '读者');
  const profileRequests = plugin.times('/api/users/me');
  assert.deepEqual(await call('content', chapterArgs), {
    content: '第一章\n\n正文\n\n<!--image-->https://covers.example.org/illustration.jpg<!--image-->',
  });
  assert.deepEqual(await call('content', {...chapterArgs, chapterId: 22}), {content: '次章'});
  assert.equal(plugin.times('/api/users/me'), profileRequests);
  assert.equal(plugin.times('/api/novels/8/detail'), 1);
  await call('chapters', bookArgs);
  assert.equal(plugin.times('/api/v2/novels/8/chapters'), 2);
  await call('detail', {...bookArgs, refresh: true});
  assert.equal(plugin.times('/api/novels/8/detail'), 2);
  plugin.advance(60001);
  await call('account');
  assert.equal(plugin.times('/api/users/me'), profileRequests + 1);
  readerStatus = 401;
  await assert.rejects(call('content', chapterArgs), /HTTP 401/);
  readerStatus = 200;
  await call('account');
  assert.equal(plugin.times('/api/users/me'), profileRequests + 2);
  for (const [action, favorited] of [['status', false], ['add', true], ['status', true], ['remove', false]]) {
    assert.deepEqual(await call('favorite', {...bookArgs, action}), {favorited, folderId: favorited ? '1' : null});
  }
  for (const args of [
    {...bookArgs, content: '书评'}, {...chapterArgs, content: '章节评'}, {...bookArgs, replyTo: '51', content: '回复正文'},
  ]) assert.deepEqual(await call('postReview', args), {ok: true});
  readerBody = 'spa shell';
  await assert.rejects(call('content', {id: book.id, chapterId: 21}), /浏览器中加载/);
  assert.equal((await call('list', {...listArgs, channelId: 'novalPieFavorites'})).items[0].id, book.id);
  for (let remote = 30; remote < 53; remote++) await call('detail', {id: 0x20000000 + remote});
  await call('detail', bookArgs); // Touch the oldest entry before inserting a 25th book.
  await call('detail', {id: 0x20000000 + 53});
  await call('detail', bookArgs);
  assert.equal(plugin.times('/api/novels/8/detail'), 2);
  await call('detail', {id: 0x20000000 + 30});
  assert.equal(plugin.times('/api/novels/30/detail'), 2);
  assert.deepEqual(await call('logout'), {loggedIn: false});
  assert.deepEqual(await call('account'), {loggedIn: false});
  plugin.done();
}

async function verifyNovelia(entry) {
  const accountToken = 'fixture.' + Buffer.from(JSON.stringify({
    sub: '读者', exp: 4102444800, crat: 946684800, role: 'member',
  })).toString('base64url') + '.signature';
  const providers = 'syosetu,kakuyomu,hameln,novelup,pixiv,alphapolis';
  const wenkuId = '1234567890abcdefabcdefab';
  let signedIn = false;
  let webFolder = null;
  let wenkuFolder = null;
  let expectedType = '0';
  let expectedSort = '0';
  const base64 = 'UEsDBA==';
  const bookRow = {providerId: 'syosetu', novelId: 'n1234', titleZh: '译名', titleJp: '原名',
    authors: [{name: '作者'}], keywords: ['奇幻'], attentions: ['注意'], updateAt: 1700000000, type: '已完结'};
  const wenkuRow = {id: wenkuId, title: '文库书', volumeJp: [{volumeId: '卷一.epub', total: 3}],
    volumeZh: [{volumeId: '卷一.epub'}, {volumeId: '卷二', title: '第二卷'}]};
  const page = row => ({body: {items: [row], pageNumber: 3}});
  const plugin = load(entry, {
    'POST auth.novelia.cc/api/v1/auth/refresh': ({query}) => {
      assert.deepEqual(query, {app: 'n'});
      return signedIn ? {body: accountToken} : {status: 401, body: ''};
    },
    'POST auth.novelia.cc/api/v1/auth/logout': () => { signedIn = false; return {status: 204, body: ''}; },
    'GET /api/novel': ({query, headers}) => {
      assert.deepEqual(query, {
        page: query.query ? '1' : '0', pageSize: '20', query: query.query ? '乙$ 甲$' : '',
        provider: providers, type: expectedType, sort: expectedSort,
        level: signedIn && query.level === '0' ? '0' : '1',
      });
      if (signedIn) assert.equal(headers.Authorization, 'Bearer ' + accountToken);
      if (query.level === '0') return {status: 403, body: {}};
      return page(bookRow);
    },
    'GET /api/wenku': ({query}) => {
      assert.deepEqual(query, {page: '0', pageSize: '20',
        query: query.query ? '测试' : '', level: query.query ? '0' : '3'});
      return page(wenkuRow);
    },
    'GET /api/novel/rank/syosetu': ({query}) => {
      assert.deepEqual(query, {type: '综合', page: '2', range: '季度', status: '全部'});
      return page(bookRow);
    },
    'GET /api/novel/rank/kakuyomu': ({query}) => {
      assert.deepEqual(query, {genre: '综合', range: '每周', status: '全部'});
      return page(bookRow);
    },
    'GET /api/user/favored': () => ({body: {favoredWeb: [{id: 'my-web', title: '网络'}], favoredWenku: [{id: 'my-wenku', title: '文库'}]}}),
    'GET /api/user/favored-web/my-web': ({query}) => {
      assert.deepEqual(query, {page: '0', pageSize: '20', query: '', provider: providers, type: '0', level: '1', sort: 'create'});
      return page(bookRow);
    },
    'GET /api/user/favored-wenku/all': ({query}) => {
      assert.deepEqual(query, {page: '1', pageSize: '20', query: '', level: '4', sort: 'create'});
      return page(wenkuRow);
    },
    'GET /api/novel/syosetu/n1234': () => ({body: {...bookRow, favored: webFolder, toc: [
      {titleZh: '第一卷'}, {chapterId: 'part_1', titleZh: '第一章'},
      {chapterId: 'part_1', titleZh: '重复'}, {chapterId: 'part_2', titleJp: '原文'},
    ]}}),
    ['GET /api/wenku/' + wenkuId]: () => ({body: {...wenkuRow, favored: wenkuFolder}}),
    'GET /api/novel/syosetu/n1234/chapter/part_1': () => ({body: {
      paragraphs: ['原文一', '原文二', '原文三'], sakuraParagraphs: ['译文一', '', ''],
      gptParagraphs: ['', '译文二', ''], youdaoParagraphs: ['不对齐'],
    }}),
    'GET /api/novel/syosetu/n1234/chapter/part_2': () => ({body: {paragraphs: ['下一章']}}),
    'GET /api/novel/syosetu/n1234/file': ({url, query, responseType, headers}) => {
      assert.deepEqual(query, {mode: 'priority', translationsMode: 'priority', type: 'epub', translations: 'youdao'});
      assert.deepEqual(url.searchParams.getAll('translations'), ['sakura', 'gpt', 'youdao']);
      assert.equal(responseType, 'base64');
      assert.equal(headers.Authorization, 'Bearer ' + accountToken);
      return {base64};
    },
    ['GET /api/wenku/' + wenkuId + '/file/' + encodeURIComponent('卷一.epub')]: ({responseType}) => {
      assert.equal(responseType, 'base64');
      return {base64};
    },
    ['GET /api/wenku/' + wenkuId + '/file/' + encodeURIComponent('卷二')]: ({responseType}) => {
      assert.equal(responseType, 'base64');
      return {body: base64};
    },
    'PUT /api/user/favored-web/my-web/syosetu/n1234': () => {
      webFolder = 'my-web';
      return {status: 204};
    },
    'DELETE /api/user/favored-web/my-web/syosetu/n1234': () => {
      webFolder = null;
      return {status: 204};
    },
    ['PUT /api/user/favored-wenku/my-wenku/' + wenkuId]: () => {
      wenkuFolder = 'my-wenku';
      return {status: 204};
    },
    ['DELETE /api/user/favored-wenku/my-wenku/' + wenkuId]: () => {
      wenkuFolder = null;
      return {status: 204};
    },
    'GET forum.novelia.cc/api/v1/external/comment/novel/web-syosetu-n1234/1/reply': ({query}) => {
      assert.deepEqual(query, {page: '2', page_size: '20'});
      return {body: {total: 21, items: [{id: 10, status: 0, authorUsername: '读者', content: '回复'}]}};
    },
    'POST forum.novelia.cc/api/v1/external/comment/novel/web-syosetu-n1234': ({headers, body}) => {
      assert.equal(headers.Authorization, 'Bearer ' + accountToken);
      assert.deepEqual(JSON.parse(body), {content: '回复正文', rootId: '1'});
      return {status: 204};
    },
    ['POST forum.novelia.cc/api/v1/external/comment/novel/wenku-' + wenkuId]: ({headers, body}) => {
      assert.equal(headers['Content-Type'], 'application/json');
      assert.deepEqual(JSON.parse(body), {content: '文库书评'});
      return {status: 204};
    },
    'GET forum.novelia.cc/api/v1/external/comment/novel/web-syosetu-n1234': ({query}) => {
      assert.deepEqual(query, {page: '2', page_size: '10'});
      return {body: {total: 11, items: [
        {id: 1, replyCount: 21, status: 0, authorUsername: '作者', content: '评论', createdAt: '2026-01-01'},
        {id: 2, status: 0, authorBlocked: true}, {id: 3, status: 1},
      ]}};
    },
    ['GET forum.novelia.cc/api/v1/external/comment/novel/wenku-' + wenkuId]: ({query}) => {
      assert.deepEqual(query, {page: '1', page_size: '10'});
      return {body: {total: 1, items: [{id: 4, status: 0, authorUsername: '作者', content: '文库评论'}]}};
    },
  }, () => assert.fail('JSON connector used HTML bridge'), async url => {
    assert.equal(url, 'https://n.novelia.cc/');
    signedIn = true;
    return {loggedIn: true};
  });
  const {call} = plugin;
  const channels = await call('channels');
  assert.deepEqual(Object.fromEntries(channels.map(channel => [channel.id, channel.sorts])), {
    web: ['lastUpdate', 'allVisit', 'fullFlag'], wenku: [], syosetuRank: [], kakuyomuRank: [],
    webFavorites: ['fullFlag'], wenkuFavorites: [],
  });
  for (const channel of channels) assert.deepEqual(channel.searchModes, ['all', 'tags', 'id']);
  assert.equal((await call('filters', {channelId: 'syosetuRank'}))[0].options.length, 6);
  assert.equal((await call('filters', {channelId: 'kakuyomuRank'}))[0].options.length, 5);
  assert.equal((await call('list', {...listArgs, channelId: 'syosetuRank', filters: {period: '季度'}, page: 2})).totalPages, 3);
  assert.equal((await call('list', {...listArgs, channelId: 'kakuyomuRank'})).totalPages, 1);
  assert.deepEqual(await call('list', {...listArgs, channelId: 'kakuyomuRank', page: 2}), {items: [], totalPages: 1});
  assert.equal((await call('filters', {channelId: 'wenku'}))[0].options.length, 5);
  const [wenku] = (await call('list', {...listArgs, channelId: 'wenku', filters: {level: '3'}})).items;
  assert.equal((await call('search', searchArgs)).items[0].id, wenku.id);
  assert.equal((await call('search', {...searchArgs, field: 'id', query: wenkuId})).items[0].id, wenku.id);
  const wenkuArgs = {id: wenku.id};
  const volumes = await call('chapters', wenkuArgs);
  assert.deepEqual(volumes.map(volume => volume.title), ['卷一.epub', '第二卷']);
  assert.match((await call('content', {...wenkuArgs, chapterId: volumes[0].id})).content, /下载 EPUB/);
  assert.equal((await call('reviews', wenkuArgs)).items[0].id, '4');
  assert.deepEqual(await call('bookUrl', wenkuArgs), {url: 'https://n.novelia.cc/wenku/' + wenkuId});
  assert.equal(plugin.times('/api/wenku/' + wenkuId), 1);
  const [book] = (await call('list', listArgs)).items;
  assert.equal(book.id, parseInt(sha('syosetu/n1234').slice(0, 13), 16) + 1);
  assert.equal(book.lastUpdate, '2023-11-14T22:13:20.000Z');
  assert.equal((await call('search', {...searchArgs, query: '＃甲 #乙 甲', field: 'tags', page: 2})).items[0].id, book.id);
  assert.equal((await call('search', {...searchArgs, query: 'syosetu/n1234', field: 'id'})).items[0].id, book.id);
  assert.equal(await call('detail', {id: 1}), null);
  assert.equal((await call('detail', {id: book.id})).chapterCount, 2);
  const chapters = await call('chapters', {id: book.id});
  assert.equal(chapters[0].id, parseInt(sha('part_1').slice(0, 13), 16) + 1);
  assert.equal(chapters[0].volumeId, 1);
  assert.equal(chapters[0].volumeTitle, '第一卷');
  assert.deepEqual(await call('content', {id: book.id, chapterId: chapters[0].id}), {content: '译文一\n\n译文二\n\n原文三'});
  const bookArgs = {id: book.id};
  const chapterArgs = {...bookArgs, chapterId: chapters[1].id};
  assert.deepEqual(await call('content', chapterArgs), {content: '下一章'});
  assert.deepEqual(await call('bookUrl', bookArgs), {url: 'https://n.novelia.cc/novel/syosetu/n1234'});
  assert.deepEqual(await call('bookUrl', chapterArgs), {url: 'https://n.novelia.cc/novel/syosetu/n1234/chapter/part_2'});
  const detailPath = '/api/novel/syosetu/n1234';
  assert.equal(plugin.times(detailPath), 1);
  assert.deepEqual(plugin.storageCalls.filter(call => call[1] === 'book:' + book.id), [
    ['get', 'book:' + book.id], ['set', 'book:' + book.id],
  ]);
  const reviews = await call('reviews', {...bookArgs, page: 2});
  assert.equal(reviews.totalPages, 2);
  assert.equal(reviews.items.length, 1);
  assert.equal(reviews.items[0].replyCount, 21);
  assert.deepEqual(await call('reviewReplies', {...bookArgs, reviewId: '1', page: 2}), {
    totalPages: 2, items: [{id: '10', author: '读者', content: '回复'}],
  });
  await call('chapters', {...bookArgs, refresh: true});
  assert.equal(plugin.times(detailPath), 2);
  assert.deepEqual(await call('account'), {loggedIn: false});
  assert.deepEqual(await call('login'), {loggedIn: true});
  assert.equal((await call('account')).name, '读者');
  await call('detail', bookArgs);
  assert.equal(plugin.times(detailPath), 3);
  expectedType = '2';
  await call('list', {...listArgs, sort: 'fullFlag'});
  await call('list', {...listArgs, sort: 'fullflag'});
  assert.deepEqual(plugin.requests.filter(request => request.url.pathname === '/api/novel').slice(-2).map(
    request => request.query.level), ['0', '1']);
  expectedType = '0';
  expectedSort = '1';
  await call('list', {...listArgs, sort: 'allVisit'});
  await call('list', {...listArgs, sort: 'allvisit'});
  assert.deepEqual(await call('exportEpub', bookArgs), {filename: '译名.epub', base64});
  assert.deepEqual(await call('exportEpub', wenkuArgs), {filename: '卷一.epub', base64});
  assert.deepEqual(await call('exportEpub', {...wenkuArgs, volumeId: volumes[1].id}), {filename: '卷二.epub', base64});
  await assert.rejects(call('exportEpub', {...wenkuArgs, volumeId: 'missing'}), /未提供/);
  assert.deepEqual(await call('postReview', {...bookArgs, replyTo: '1', content: '回复正文'}), {ok: true});
  assert.deepEqual(await call('postReview', {...wenkuArgs, content: '文库书评'}), {ok: true});
  for (const [args, folder, title] of [[bookArgs, 'my-web', '网络'], [wenkuArgs, 'my-wenku', '文库']]) {
    const folders = [{id: folder, title}];
    assert.deepEqual(await call('favorite', {...args, action: 'status'}), {favorited: false, folderId: null, folders});
    assert.deepEqual(await call('favorite', {...args, action: 'add', folderId: folder}), {favorited: true, folderId: folder});
    assert.deepEqual(await call('favorite', {...args, action: 'status'}), {favorited: true, folderId: folder, folders});
    assert.deepEqual(await call('favorite', {...args, action: 'remove', folderId: 'unused', previousFolderId: folder}),
      {favorited: false, folderId: null});
    assert.deepEqual(await call('favorite', {...args, action: 'status'}), {favorited: false, folderId: null, folders});
  }
  assert.equal((await call('filters', {channelId: 'webFavorites'}))[0].options[1].value, 'my-web');
  assert.equal((await call('list', {...listArgs, channelId: 'webFavorites', filters: {folder: 'my-web'}})).items[0].id, book.id);
  assert.equal((await call('list', {...listArgs, channelId: 'wenkuFavorites', filters: {level: '4'}, page: 2})).items[0].id, wenku.id);
  assert.deepEqual(await call('logout'), {loggedIn: false});
  assert.deepEqual(await call('account'), {loggedIn: false});
  plugin.done();
}

async function main() {
  const index = json('index.json');
  exact(index, {
    schema: value => value === 2, name: nonempty,
    plugins: array(value => exact(value, {id: value => fixtures.has(value), manifest: nonempty, sha256: nonempty})),
  });
  assert.deepEqual(index.plugins.map(entry => entry.id).sort(), [...fixtures.keys()].sort());
  for (const entry of index.plugins) {
    await fixtures.get(entry.id)[1](entry);
    console.log('Verified ' + entry.id);
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
