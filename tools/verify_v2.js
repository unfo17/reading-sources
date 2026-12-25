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
const resultSchemas = {
  channels: array(value => exact(value, {id: nonempty, name: nonempty})),
  filters: array(value => exact(value, {
    id: nonempty, name: nonempty, options: array(option => exact(option, {value: nonempty, label: nonempty})),
  })),
  list: bookPage,
  search: bookPage,
  detail: nullable(book),
  chapters: array(value => exact(value, {id, title: nonempty, volumeId: optional(integer), volumeTitle: optional(string)})),
  content: value => exact(value, {content: string}),
  reviews: array(value => exact(value, {id: nonempty, author: string, content: string, createdAt: optional(string)})),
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

function load(entry, routes, html, login) {
  const [directory] = fixtures.get(entry.id);
  assert.equal(entry.manifest, 'plugins/' + directory + '/manifest.json');
  assert.equal(entry.sha256, sha(read(entry.manifest)));
  const manifest = json(entry.manifest);
  exact(manifest, {
    schema: value => value === 2, id: value => value === entry.id, name: nonempty,
    version: value => string(value) && /^\d+\.\d+\.\d+$/.test(value), minApp: value => value === '0.3.0',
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

  const store = new Map();
  const calls = new Set();
  const requests = [];
  let registered;
  const host = {
    http: {
      async fetch(raw, {method = 'GET', headers = {}, body} = {}) {
        const url = new URL(raw);
        assert.equal(url.protocol, 'https:');
        assert.ok(manifest.hosts.includes(url.hostname), raw);
        assert.ok(['GET', 'POST', 'DELETE', 'PUT', 'PATCH', 'HEAD'].includes(method));
        for (const [name, value] of Object.entries(headers)) {
          assert.doesNotMatch(name, /^(cookie|host|content-length|connection|transfer-encoding|proxy-authorization)$/i);
          assert.equal(typeof value, 'string');
        }
        const query = Object.fromEntries(url.searchParams);
        requests.push({url, method, query, headers});
        const respond = routes[method + ' ' + url.hostname + url.pathname] || routes[method + ' ' + url.pathname];
        assert.ok(respond, 'Unexpected request ' + method + ' ' + url.href);
        const response = await respond({query, headers, body});
        const isText = typeof response.body === 'string';
        return {
          status: response.status ?? 200, url: url.href,
          headers: {'content-type': isText ? 'text/html' : 'application/json', ...response.headers},
          body: isText ? response.body : JSON.stringify(response.body),
        };
      },
    },
    html: {select: async (markup, selector) => html(markup, selector)},
    storage: {
      get: async key => store.get(key) ?? null,
      set: async (key, value) => { store.set(key, JSON.parse(JSON.stringify(value))); return null; },
      remove: async key => { store.delete(key); return null; },
    },
    crypto: {
      sha256: async value => sha(value),
      md5: async value => sha(value, 'md5'),
      base64: async (value, decode = false) => decode
        ? Buffer.from(value, 'base64').toString('utf8') : Buffer.from(value).toString('base64'),
    },
    login: {openWeb: async url => {
      assert.ok(manifest.capabilities.includes('login'));
      assert.ok(manifest.hosts.includes(new URL(url).hostname));
      return login(url);
    }},
  };
  Object.values(host).forEach(Object.freeze);
  vm.runInNewContext(source.toString(), {
    host: Object.freeze(host), URL, URLSearchParams,
    registerSource(value) { assert.equal(registered, undefined); registered = value; },
  }, {filename: entry.manifest.replace('manifest.json', manifest.entry), timeout: 1000});
  assert.deepEqual(Object.keys(registered).sort(), [...manifest.capabilities].sort());
  for (const method of manifest.capabilities) assert.equal(typeof registered[method], 'function', method);
  return {
    requests,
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
    if (selector === 'body') return [node(markup.replace(/<[^>]+>/g, ''))];
    assert.ok(Object.hasOwn(rows, selector), 'Unexpected CSS selector ' + selector);
    return rows[selector](markup);
  };
}

async function verifyEsj(entry) {
  let signedIn = false;
  const sample = htmlMock({
    '.card.mb-30, .product-item': markup => markup === 'catalog' ? [node('', 'card')] : [],
    ".card-title a[href*='/detail/'], .product-title a[href*='/detail/']": () =>
      [node('测试', '', {href: '/detail/123.html'})],
    '.book-detail h2': () => [node('测试')],
    "ul.book-detail li a[href^='/tags/'], .card-other a[href^='/tags/']": () => [node('作者')],
    '.description': () => [node('摘要')],
    '.main-img [data-src], .main-img img, .product-gallery img, .product-thumb img': () =>
      [node('', '', {'data-src': 'https://covers.example.org/1.jpg'})],
    ".widget-tags.hidden-lg-up a.tag[href^='/tags/']": () => [node('奇幻')],
    "#chapterList a[href*='/forum/'][href$='.html']": () =>
      [node('第一章', '', {href: '/forum/123/1.html'}), node('重复', '', {href: '/forum/123/1.html'})],
    '.forum-content': () => [node('', '<p>第一段<br>第二段</p><script>noise</script>')],
    '.account-link .user-name': () => signedIn ? [node('读者')] : [],
    '#content_end': () => [node()],
    '.comments-section .comment': () => [node('', 'comment', {id: 'comment-22'})],
    '.comment-title': () => [node('读者')],
    '.comment-meta:not(.comment-floor)': () => [node('2026-01-01')],
    '.comment-text': () => [node('', '评论')],
    blockquote: () => [],
  });
  const plugin = load(entry, {
    'GET /list-21/': ({headers}) => {
      assert.equal(headers['User-Agent'], 'Reading/SourceExtensions-1');
      return {body: 'catalog'};
    },
    'GET /tags/%E6%B8%AC%20%E8%A9%A6/': () => ({body: 'catalog'}),
    'GET /detail/123.html': () => ({body: 'detail'}),
    'GET /forum/123/1.html': () => ({body: 'chapter'}),
    'GET /my/favorite/2': () => ({body: 'catalog'}),
    'GET /my/logout': () => { signedIn = false; return {body: ''}; },
  }, sample, async url => {
    assert.equal(url, 'https://www.esjzone.one/my/login');
    signedIn = true;
    return {loggedIn: true};
  });
  const {call} = plugin;
  assert.equal((await call('channels')).length, 2);
  assert.deepEqual(await call('filters', {channelId: 'catalog'}), []);
  const [book] = (await call('list', listArgs)).items;
  assert.equal(book.id, 0x10000000 | (parseInt(sha('one.esjzone.reading\nhttps://www.esjzone.one/detail/123.html').slice(0, 8), 16) & 0x0fffffff));
  assert.equal((await call('search', {...searchArgs, query: '測 試', field: 'tags'})).items[0].id, book.id);
  assert.deepEqual(await call('list', {...listArgs, page: 2}), {items: [], totalPages: 1});
  assert.equal((await call('detail', {id: book.id})).chapterCount, 1);
  assert.equal(await call('detail', {id: 1}), null);
  const chapters = await call('chapters', {id: book.id});
  assert.equal(chapters.length, 1);
  assert.deepEqual(await call('content', {id: book.id, chapterId: chapters[0].id}), {content: '第一段\n\n第二段'});
  assert.equal((await call('reviews', {id: book.id, page: 1}))[0].id, '22');
  assert.deepEqual(await call('reviews', {id: book.id, page: 2}), []);
  assert.deepEqual(await call('account'), {loggedIn: false});
  assert.deepEqual(await call('login'), {loggedIn: true});
  assert.equal((await call('account')).name, '读者');
  assert.equal((await call('list', {...listArgs, channelId: 'favorites', page: 2})).items[0].id, book.id);
  assert.deepEqual(await call('logout'), {loggedIn: false});
  assert.deepEqual(await call('account'), {loggedIn: false});
  plugin.done();
}

async function verifyNovalPie(entry) {
  let profileStatus = 401;
  let readerBody = 'chapter';
  const token = 'fixture.' + Buffer.from(JSON.stringify({exp: 1})).toString('base64url') + '.signature';
  const row = {novel_id: 8, title: '译名', authorName: '作者', description: '<p>简介</p>',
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
        sort_by: 'favorite_count', sort_order: 'desc',
      });
      return wrapped({results: [row], pagination: {total: 120, limit: 60}});
    },
    'GET /api/favorites': ({query, headers}) => {
      assert.equal(headers.Authorization, 'Bearer fresh-token');
      assert.deepEqual(query, {page: '1', limit: '20', type: 'novel', sort_field: 'created_at', sort_order: 'desc'});
      return wrapped({favorites: [{novel: row, object_id: 8}]});
    },
    'GET /api/novels/8/detail': () => wrapped(row),
    'GET /api/novels/9/detail': () => ({status: 404, body: {}}),
    'GET /api/v2/novels/8/chapters': () => wrapped({chapters: [
      {chapter_id: '21', title_zh: '第一章', title: '原名'},
      {id: 21, title: '重复'},
      {id: 22, chapter_number: 4},
    ]}),
    'GET /book/8/21': () => ({body: readerBody}),
    'GET /api/comments': ({query}) => {
      assert.deepEqual(query, {type: 'book', book_id: '8', page: '2', limit: '10'});
      return wrapped({comments: [{id: 51, authorName: '读者', content: '评论', createdAt: '2026-01-01'}]});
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
    'article.reader-content > .chapter-item': () => [],
    'article.reader-content > .page-container > .page-content, article.reader-content > div:not([class])': () => [],
    'article.reader-content > .chapter-item[data-chapter-id="21"] > .chapter-separator + div:not([class])': () =>
      [node('正文', '<p>正文</p>')],
    '.max-w-md > .text-red-600': () => [],
  }), async url => {
    assert.equal(url, 'https://novalpie.cc/login');
    profileStatus = 200;
    return {loggedIn: true, token};
  });
  const {call} = plugin;
  assert.equal((await call('channels')).length, 2);
  assert.deepEqual(await call('filters', {channelId: 'novalPie'}), []);
  const page = await call('list', {...listArgs, sort: 'goodnum'});
  const [book] = page.items;
  assert.equal(book.id, 0x20000008);
  assert.equal(book.summary, '简介');
  assert.equal(page.totalPages, 2);
  assert.equal((await call('search', {...searchArgs, field: 'author'})).items[0].id, book.id);
  assert.equal((await call('search', {...searchArgs, query: '#甲 ＃abc,甲', field: 'tags', page: 2})).items[0].id, book.id);
  assert.equal((await call('search', {...searchArgs, field: 'id', query: '8'})).items[0].id, book.id);
  assert.equal(await call('detail', {id: 0x20000009}), null);
  assert.deepEqual(await call('detail', {id: book.id}), book);
  assert.deepEqual(await call('chapters', {id: book.id}), [{id: 21, title: '第一章'}, {id: 22, title: '第 4 章'}]);
  assert.equal((await call('reviews', {id: book.id, page: 2}))[0].id, '51');
  assert.deepEqual(await call('account'), {loggedIn: false});
  assert.deepEqual(await call('login'), {loggedIn: true});
  assert.equal((await call('account')).name, '读者');
  assert.deepEqual(await call('content', {id: book.id, chapterId: 21}), {content: '正文'});
  readerBody = 'spa shell';
  await assert.rejects(call('content', {id: book.id, chapterId: 21}), /浏览器中加载/);
  assert.equal((await call('list', {...listArgs, channelId: 'novalPieFavorites'})).items[0].id, book.id);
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
  const bookRow = {providerId: 'syosetu', novelId: 'n1234', titleZh: '译名', titleJp: '原名',
    authors: [{name: '作者'}], keywords: ['奇幻'], attentions: ['注意'], updateAt: 1700000000, type: '已完结'};
  const wenkuRow = {id: wenkuId, title: '文库书'};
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
        provider: providers, type: signedIn ? '2' : '0', sort: '0',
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
    'GET /api/user/favored': () => ({body: {favoredWeb: [{id: 'my-web', title: '网络'}], favoredWenku: []}}),
    'GET /api/user/favored-web/my-web': ({query}) => {
      assert.deepEqual(query, {page: '0', pageSize: '20', query: '', provider: providers, type: '0', level: '1', sort: 'create'});
      return page(bookRow);
    },
    'GET /api/user/favored-wenku/all': ({query}) => {
      assert.deepEqual(query, {page: '1', pageSize: '20', query: '', level: '4', sort: 'create'});
      return page(wenkuRow);
    },
    'GET /api/novel/syosetu/n1234': () => ({body: {...bookRow, toc: [
      {titleZh: '第一卷'}, {chapterId: 'part_1', titleZh: '第一章'},
      {chapterId: 'part_1', titleZh: '重复'}, {chapterId: 'part_2', titleJp: '原文'},
    ]}}),
    ['GET /api/wenku/' + wenkuId]: () => ({body: wenkuRow}),
    'GET /api/novel/syosetu/n1234/chapter/part_1': () => ({body: {
      paragraphs: ['原文一', '原文二', '原文三'], sakuraParagraphs: ['译文一', '', ''],
      gptParagraphs: ['', '译文二', ''], youdaoParagraphs: ['不对齐'],
    }}),
    'GET forum.novelia.cc/api/v1/external/comment/novel/web-syosetu-n1234': ({query}) => {
      assert.deepEqual(query, {page: '2', page_size: '10'});
      return {body: {items: [
        {id: 1, status: 0, authorUsername: '作者', content: '评论', createdAt: '2026-01-01'},
        {id: 2, status: 0, authorBlocked: true}, {id: 3, status: 1},
      ]}};
    },
    ['GET forum.novelia.cc/api/v1/external/comment/novel/wenku-' + wenkuId]: ({query}) => {
      assert.deepEqual(query, {page: '1', page_size: '10'});
      return {body: {items: [{id: 4, status: 0, authorUsername: '作者', content: '文库评论'}]}};
    },
  }, () => assert.fail('JSON connector used HTML bridge'), async url => {
    assert.equal(url, 'https://n.novelia.cc/');
    signedIn = true;
    return {loggedIn: true};
  });
  const {call} = plugin;
  assert.equal((await call('channels')).length, 6);
  assert.equal((await call('filters', {channelId: 'syosetuRank'}))[0].options.length, 6);
  assert.equal((await call('filters', {channelId: 'kakuyomuRank'}))[0].options.length, 5);
  assert.equal((await call('list', {...listArgs, channelId: 'syosetuRank', filters: {period: '季度'}, page: 2})).totalPages, 3);
  assert.equal((await call('list', {...listArgs, channelId: 'kakuyomuRank'})).totalPages, 1);
  assert.deepEqual(await call('list', {...listArgs, channelId: 'kakuyomuRank', page: 2}), {items: [], totalPages: 1});
  assert.equal((await call('filters', {channelId: 'wenku'}))[0].options.length, 5);
  const [wenku] = (await call('list', {...listArgs, channelId: 'wenku', filters: {level: '3'}})).items;
  assert.equal((await call('search', searchArgs)).items[0].id, wenku.id);
  assert.equal((await call('search', {...searchArgs, field: 'id', query: wenkuId})).items[0].id, wenku.id);
  assert.deepEqual(await call('chapters', {id: wenku.id}), []);
  assert.equal((await call('reviews', {id: wenku.id, page: 1}))[0].id, '4');
  const [book] = (await call('list', listArgs)).items;
  assert.equal(book.lastUpdate, '2023-11-14T22:13:20.000Z');
  assert.equal((await call('search', {...searchArgs, query: '＃甲 #乙 甲', field: 'tags', page: 2})).items[0].id, book.id);
  assert.equal((await call('search', {...searchArgs, query: 'syosetu/n1234', field: 'id'})).items[0].id, book.id);
  assert.equal(await call('detail', {id: 1}), null);
  assert.equal((await call('detail', {id: book.id})).chapterCount, 2);
  const chapters = await call('chapters', {id: book.id});
  assert.equal(chapters[0].volumeId, 1);
  assert.equal(chapters[0].volumeTitle, '第一卷');
  assert.deepEqual(await call('content', {id: book.id, chapterId: chapters[0].id}), {content: '译文一\n\n译文二\n\n原文三'});
  assert.equal((await call('reviews', {id: book.id, page: 2})).length, 1);
  assert.deepEqual(await call('account'), {loggedIn: false});
  assert.deepEqual(await call('login'), {loggedIn: true});
  assert.equal((await call('account')).name, '读者');
  await call('list', {...listArgs, sort: 'fullflag'});
  assert.deepEqual(plugin.requests.filter(request => request.url.pathname === '/api/novel').slice(-2).map(
    request => request.query.level), ['0', '1']);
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
