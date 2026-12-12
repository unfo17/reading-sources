const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const fixture = JSON.parse(fs.readFileSync('sources/novalpie.json', 'utf8')).driver;
const run = (name, args, global) => vm.runInNewContext(
  fixture.scripts[name].replace(/\{\{([A-Za-z]+)\}\}/g, (_, key) => {
    assert.ok(Object.hasOwn(args, key), key);
    return String(args[key]);
  }),
  global,
);

async function check() {
  const window = {
    localStorage: { getItem: (key) => key === 'new_token' ? 'fake-session' : null },
  };
  await run('request', {
    origin: 'https://novalpie.cc', id: 1, tokenKey: '"new_token"',
    refresh: '"/api/sessions/refresh"', profile: '"/api/users/me"',
    request: JSON.stringify({address:'/api/v2/find',method:'GET',timeout:500,deadline:2000})
  }, {
    location: {origin:'https://novalpie.cc'}, window, document: {cookie:''},
    AbortController, setTimeout, clearTimeout, atob,
    fetch: async (address, options) => {
      assert.equal(address, '/api/v2/find');
      assert.equal(options.headers.Authorization, 'Bearer fake-session');
      return {ok:true,status:200,headers:new Headers({'Content-Type':'application/json'}),
        json:async()=>({data:{name:'样例'}})};
    },
  });
  assert.equal(JSON.parse(window.__readingNovalPieResponse).data.data.name, '样例');

  const context = {window,location:{origin:'https://novalpie.cc'}};
  assert.equal(run('response',{origin:context.location.origin,id:2},context),false);
  assert.equal(run('response',{origin:context.location.origin,id:1},context),window.__readingNovalPieResponse);
  const paragraph = {nodeType:1, tagName:'P', matches: (selector)=>selector.startsWith('p,'),
    childNodes:[{nodeType:3,textContent:'章节 正文'}]};
  const block = {nodeType:1,tagName:'DIV',innerText:'章节 正文',
    matches:(selector)=>selector.startsWith('p,'), querySelector:()=>null,childNodes:[paragraph]};
  const article = {querySelector:()=>null,querySelectorAll:()=>[block]};
  const heading = {textContent:'第 1 章-"章节名"'};
  assert.deepEqual(JSON.parse(run('chapter', {
    origin:'https://novalpie.cc',path:'"/book/8/21"',chapter:21,
  },{
    location:{origin:'https://novalpie.cc',pathname:'/book/8/21'},
    document:{readyState:'complete',querySelector:(selector)=>selector==='article.reader-content'?article:heading},
    Node:{ELEMENT_NODE:1,TEXT_NODE:3},
  })),{heading:'章节名',paragraphs:['章节 正文']});

  let pressed = 0;
  const node = (textContent) => ({textContent});
  const button = { ...node('支付5积分并下载'), click:()=>pressed++ };
  const total = { ...node('本次合计'), nextElementSibling:node('5') };
  const dialog = {
    querySelector:()=>node('下载'),
    querySelectorAll: (query)=>({
      'button:not(:disabled) span':[{...node('EPUB'),closest:()=>({click(){}})}],
      'span':[total], 'div':[node('当前积分: 20'),node('需满足最低积分: 5')],
      'button':[button]
    })[query] || []
  };
  const browser = { window:{}, URL:class { static createObjectURL = ()=>''; static revokeObjectURL(){} },
    Blob, HTMLAnchorElement: class { click(){} }, MutationObserver:class { constructor(cb){this.cb=cb;} observe(){} disconnect(){} },
    document:{body:{querySelectorAll:()=>[dialog]},querySelector:()=>({click(){}})}
  };
  run('prepareExport',{onBook:'true',onExport:'true',id:1},browser);
  assert.equal(run('exportReady',{onBook:'true',id:1},browser),true);
  assert.equal(run('exportReady',{onBook:'false',id:1},browser),false);
  const quote = JSON.parse(run('quote',{onExport:'true'},browser));
  assert.deepEqual(quote,{balance:20,cost:5,minimum:5,available:true});
  assert.equal(pressed,0);
  assert.equal(run('submit',{onExport:'true',expected:'({balance:20,cost:4,minimum:5})'},browser),false);
  assert.equal(pressed,0);
  assert.equal(run('submit',{onExport:'true',expected:JSON.stringify(quote)},browser),true);
  assert.equal(run('submit',{onExport:'true',expected:JSON.stringify(quote)},browser),false);
  assert.equal(pressed,1);
  browser.window.__readingNovalPieExport.blob = new Blob(['abcdef']);
  browser.FileReader=class { readAsDataURL(blob) {
    assert.equal(blob.size,3);
    this.result='data:application/octet-stream;base64,YmNk';
    this.onload();
  }};
  run('readChunk',{onExport:'true',offset:1,end:4},browser);
  assert.deepEqual(JSON.parse(run('chunk',{onExport:'true'},browser)),{offset:1,data:'YmNk'});
  run('closeExport',{onExport:'true'},browser);

  console.log('NovalPie request, chapter extraction and confirmation smoke checks passed');
}
check().catch(error => {console.error(error);process.exit(1);});
