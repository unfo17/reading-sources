# 自定义书源

从「我的 → 设置 → 书源扩展」添加仓库的 `index.json` 网址。在仓库里选择要安装的书源。安装后可在「发现」的书源扩展入口浏览和搜索，也可从「已安装」打开书源。卸载扩展会保留书签、阅读记录和已下载章节。

支持账户的书源安装后，可在「我的 → 设置 → 账户管理」登录。Reading 打开时会检查已添加的仓库，「书源扩展」会标出可更新的书源。打开仓库并点「更新」，即可使用新的登录、阅读和下载规则。[Reading 书源仓库](https://github.com/unfo17/reading-sources)

## 复制一个可运行的示例

[示例仓库](https://github.com/unfo17/fork-reader/tree/codex/reader-catalogue-search/docs/source-extension-example)提供一部自编短篇。可直接添加它的 [HTTPS 索引](https://raw.githubusercontent.com/unfo17/fork-reader/codex/reader-catalogue-search/docs/source-extension-example/index.json)。

1. 复制 `source-extension-example` 目录，放到支持公开 HTTPS 的静态站点。
2. 在 `source.json` 和 `index.json` 填写同一套 `id`、`name` 和 `version`。每个扩展对应一个书源。给不同的书源使用不同的反向域名 ID。
3. 修改 `source.json` 后运行 `shasum -a 256 source.json`，将摘要填到索引对应条目的 `sha256`。发布新版本时增加两处 `version`，再更新摘要。
4. 在应用中添加新的 `index.json` 网址，点击安装。

## 书源描述

`source.json` 使用 UTF-8。共有两种格式。

### JSON 图书接口

- `format` 为 `json`。`catalog` 指向返回 `{"books":[...]}` 的列表。每条书籍需要 `title` 与 `url`，可附加 `author`、`summary`、`genre`、`cover` 和 `complete`。
- 书籍详情由条目的 `url` 返回，包含同样的书籍字段和 `chapters` 数组。每章包含 `title` 与 `url`。
- 章节地址返回 `{"paragraphs":["第一段","第二段"]}`。应用会同时显示章节标题。搜索在图书列表中匹配标题、作者、分类和简介。
- `catalog` 默认相对于描述文件。列表中的图书链接、详情中的章节地址和封面都可使用相对链接。

### HTML 网页

使用 CSS 选择器识别服务器直接返回的内容。例如：

```json
{
  "schema": 1,
  "id": "org.example.library",
  "name": "示例网页书库",
  "version": 1,
  "format": "html",
  "baseUrl": "https://novels.example.org/",
  "catalog": "/novels/",
  "search": "/search?q={query}",
  "selectors": {
    "books": ".book",
    "bookLink": "a.title",
    "author": ".author",
    "summary": ".summary",
    "cover": "img.cover",
    "chapters": "#chapters li",
    "chapterLink": "a",
    "content": "article.novel-text"
  }
}
```

`books` 匹配列表条目，`bookLink` 在条目内提取标题与链接。`chapters` 匹配目录行，`chapterLink` 在行内定位章节链接。若目录选择器直接匹配链接，应用会直接读取该链接。`content` 匹配正文容器。填写 `search` 后，`{query}` 会自动编码为搜索关键词。省略 `search` 时在当前书源列表中搜索。正文提取段落文字。可填写 `selectors.title` 指定详情页书名，省略时优先读取 `h1`。当正文使用 `<br>` 分段时，可设置 `preserveLineBreaks: true`。开启 `includeImages` 可提取正文图片，开启 `allowExternalCovers` 可加载站外公开 HTTPS 封面。

## 发布与兼容

- 仓库索引及描述文件必须使用同一 HTTPS 站点。书源可通过 `baseUrl` 声明另一个 HTTPS 站点，安装前会显示该域名。目录、书籍、正文和封面应保持在此站点。
- 第一版支持公开的 JSON 接口和静态 HTML，适合自建站点及有权限使用的图书接口。插件使用声明式配置，兼容描述格式由 Reading 的 `schema` 字段标识。
- 保持书源 ID 和书籍、章节地址稳定，可继续使用已保存的阅读位置。第三方书源的界面与系统更新相互独立。

## Preview 40 通用书源协议

第三方仓库可直接发布 HTML 和 JSON 书源。应用读取扩展声明生成账户、发现栏目、搜索和图书操作。书源名称、域名和 ID 无需在应用登记。支持已有字段的规则更新只需增加扩展版本号并重新生成索引。

### 完整 JSON 模板

以下域名仅为示例。替换为有权接入的网站，并删除站点不具备的能力。无需登录、下载或额外栏目时，只需保留基础字段。

```json
{
  "schema": 1,
  "id": "org.example.library",
  "name": "示例书库",
  "version": 1,
  "format": "json",
  "baseUrl": "https://books.example.org/",
  "catalog": "/api/latest?page={page}",
  "search": "/api/search?q={query}&page={page}",
  "webAccount": {
    "login": "/login",
    "profile": "/api/me",
    "logout": "/logout",
    "format": "json",
    "account": "user.name"
  },
  "sections": [
    {"name": "排行", "path": "/api/top?page={page}"},
    {"name": "我的收藏", "path": "/api/favorites?page={page}", "requiresLogin": true}
  ],
  "fields": {
    "books": "result.items",
    "book.title": "label",
    "book.url": "href",
    "detail": "result",
    "detail.title": "label",
    "detail.chapters": "toc",
    "chapter.title": "name",
    "chapter.url": "href",
    "paragraphs": "data.text"
  },
  "actions": [
    {"name": "官网详情", "type": "link", "field": "website"},
    {"name": "下载 EPUB", "type": "epub", "field": "files.epub"}
  ]
}
```

### 各项能力

- `webAccount` 在 Android 和 iOS 创建官网登录入口。账户资料和退出使用同源 GET。账户响应为 HTML 时省略 `format`，在 `account` 填写用户名元素的 CSS 选择器。JSON 使用点分路径。游客应返回空用户名或 JSON null，缺失字段会报告验证失败。浏览器管理 Cookie，会员书目、搜索、目录和正文使用同源会话。只支持网站自身的同源登录流程。
- 书源根级 `requiresLogin: true` 在登录前只提供登录入口。单个栏目也可独立设置此字段。退出后自动从受限栏目切回可浏览书目。
- `sections` 最多 24 项，使用该书源的列表解析规则。列表、栏目和搜索地址支持 `{page}`，从 1 开始，末页之后应返回空列表。省略该参数时只请求一页。
- `fields` 针对 JSON 接口，各层路径以当前对象为起点。列表、详情、章节正文分别由 `books`、`detail` 和 `paragraphs` 定位，`@` 表示响应根节点。列表项、详情对象和目录行的映射分别使用 `book.`、`detail.` 和 `chapter.` 前缀。未指定的字段沿用原名。正文为字符串数组。
- `actions` 最多 8 个，`field` 是详情对象内的 JSON 路径或 HTML 链接元素选择器。缺失及跨域链接不显示。使用 `link` 打开浏览器，`@book` 指向图书详情原地址。使用 `epub` 下载不需要 Cookie 的公开同源直链，用户确认后导入本地书架，文件上限 64 MiB。
- 扩展不执行第三方自定义脚本。积分支付和专用令牌协议仍需要额外支持。机翻机器人和 NovalPie 的旧版 connector 保留兼容，第三方请使用上面的声明式格式。

### 维护仓库

可复制 [书源仓库的生成脚本](https://github.com/unfo17/reading-sources/blob/main/tools/rebuild_index.py)，在自己的仓库创建 `drivers/` 并放入每个书源的 JSON 文件。执行 `python3 tools/rebuild_index.py` 生成 `sources/` 和 `index.json`。发布后将 HTTPS 索引地址交给用户。仓库根目录可放置 `repository.json` 自定义仓库名，例如 `{"name":"我的书源"}`。

## Preview 41 互动模板

复制 [examples/community.json](https://github.com/unfo17/reading-sources/blob/main/examples/community.json) 后，保留网站支持的字段即可。没有评论时删除 `community.reviews` 和 `community.chapterReviews`。没有收藏时删除 `community.favorite`。没有下载时删除对应的 `actions` 条目。展示入口由实际声明决定，第三方书源不必注册 ID。

### 作品、章节与标签

- JSON 用 `fields.book.tags`、`fields.detail.tags` 对应标签数组或字符串，用 `fields.detail.id`、`fields.chapter.id` 对应网站编号。字段名含点，值表示相对于条目的点分路径。
- HTML 用 `selectors.tags` 匹配标签元素，用 `selectors.bookId`、`selectors.chapterId` 提取页面和目录行中的编号文字。省略时取对应 URL 的最后一段。内部进度编号与网站编号分开。
- 书目请求可声明 `queries.catalog`、`queries.search` 或以栏目名为键的参数表。支持 `{page}`、`{page0}`、`{query}`，分别代表从 1 和 0 开始的页码、搜索词。`{query?}` 在关键词为空时省略该参数。地址中的占位符与参数表选用一种即可。

### 评论与回复

`community.reviews` 和 `community.chapterReviews` 独立配置，使用相同格式，返回 JSON。阅读页优先打开本章评论，只有作品评论时打开作品评论。

| 字段 | 作用 |
|---|---|
| list | GET 列表。items 指向数组，pages 指向总页数，也可提供 total 路径和 size 数值 |
| fields | 将 id、user、userId、content、timestamp、title、replies 映射到评论对象，replies 指回复数 |
| children | 嵌套回复数组路径。单独分页请求回复时改用 replies 操作 |
| where、blocked | 匹配指定字段值，或过滤屏蔽标记为 true 的记录 |
| publish、reply | 用户确认后提交评论或回复，省略相应字段时隐藏发送入口 |

每个操作使用同源绝对路径 `path`，可附加 `query` 和 JSON 对象 `body`。读取使用 GET，写入明确填写 POST、PUT、PATCH 或 DELETE。变量包括 `{book}`、`{chapter}`、`{page}`、`{reply}`、`{content}`、`{folder}`。正文直接作为 JSON 字段值传递，不能作为代码执行。网页书源的写操作需要已验证的同源 Cookie 会话。需要专用签名、其他认证协议或额外验证码的网站不适用。

### 官网收藏

普通收藏提供 `status` 查询、`field` 布尔字段、`add` 和 `remove` 操作。分组收藏用 `current` 指向图书详情中的收藏夹编号，另填 `folders` 的 path、items、id 和 title。保存与取消时用 `{folder}` 引用目标或原收藏夹。在发现页查看个人书单可另配 requiresLogin 栏目。

### 发布前自检

执行 `python3 tools/rebuild_index.py`，再执行 `python3 tools/rebuild_index.py --check`。校验会检查版本递增、重复 ID、缺失操作、请求方法、索引与文件摘要。检查通过只说明配置和生成结果一致，实际接口还需使用获授权的账户测试。

## 独立仓库与方法协议（Reading Preview 42 起）

在 reading-sources 根目录运行以下命令。把目录、唯一 ID、名称、网站地址改成自己的值。目标目录必须尚不存在。

```sh
python3 tools/new_repository.py ../my-books org.example.books 示例书库 https://books.example.org/
cd ../my-books
```

编辑 drivers/library.json。模板中的路径和字段仅供演示。删除网站不提供的 actions、community 子项、登录和私有栏目。没有登录时同时删除写操作。不要提交账号、密钥或 Cookie。

|调用|输入|返回值映射|
|---|---|---|
|catalog 和 search|页码、搜索词|fields.books 指向数组。每项 book.id、book.title，选填 book.cover、book.author、book.tags、book.summary|
|methods.detail|{book} 取列表中的 id|fields.detail 指向对象，detail.id、detail.title，其他字段同上|
|methods.chapters|{book} 取详情中的 id|fields.chapters 指向数组，每项 chapter.id、chapter.title|
|methods.chapter|{chapter} 取目录中的 id|fields.paragraphs 指向字符串数组|
|community.reviews 和 chapterReviews|书号、可选章节号、页码|list.items 和 list.pages 指向评论数组和总页数，fields 映射作者、内容和回复数|

methods 的三个 GET 方法可独立省略，分别回退到 book.url、detail.chapters、chapter.url。编号按单个 URI 组件编码。请求使用同源 HTTPS。字段路径相对于当前对象，@ 表示自身。复杂站点可在自己的服务端实现以上返回结构，第三方配置不执行任意设备代码。

每次修改提高 version，在自己的仓库根目录执行下列命令，将 drivers、sources、index.json、repository.json 和 tools 一并推送到自己的公开 GitHub 仓库。

```sh
python3 tools/rebuild_index.py
python3 tools/rebuild_index.py --check
```

在「我的 → 设置 → 书源扩展 → 添加书源仓库」粘贴 GitHub 主页（默认 main），选择书源并安装。其他分支可以粘贴 GitHub 的 index.json 文件页或原始 HTTPS 地址。更新时保持 ID、仓库和站点不变。

## 返回字段转换（Preview 43 起）

第三方 JSON 书源在顶层声明 returns。book、detail、chapter 分别在列表单本、详情对象、目录单项上运行。每条规则只读取原始对象，paths 按顺序取值，已有 fields 同名映射优先。没有返回规则时保留原字段。第三方仓库使用 json 或 html，受保护的 connector 和浏览器脚本仅供内置凭据通道使用。

```json
{
  "returns": {
    "book": {
      "title": {"paths":["title.zh","title.original"]},
      "author": {"op":"join","paths":["authors"],"item":"name","separator":"、"},
      "tags": {"op":"join","paths":["labels","genres"]},
      "cover": {"paths":["images.large","images.small"]},
      "complete": {"op":"matches","paths":["status"],"oneOf":["finished","short"]}
    },
    "detail": {
      "summary": {"op":"html","paths":["description"]}
    },
    "chapter": {
      "title": {"paths":["translation","name"]}
    }
  }
}
```

- first 为默认操作，跳过 null 和空白字符串。join 合并多个字段或数组，默认以斜线分隔，item 可从对象数组提取属性。
- matches 支持 oneOf 精确匹配或 contains 子串匹配。html 提取纯文字。seconds 将整数秒时间戳转成本地 ISO 时间字符串。
- 每个对象最多 48 条规则，每条最多 16 个路径。规则无法执行脚本或发起请求。
- 仅在实际网站返回对应字段时使用示例。更新后增加 version 并重新生成索引。

## 搜索方式与发现栏目（Preview 44 起）

HTML 和 JSON 扩展都可以声明以下字段。完整配置见 examples/methods.json。

```json
{
  "catalogLabel": "全部小说",
  "catalog": "/api/latest?page={page}",
  "search": "/api/find?q={query}&page={page}",
  "searchModes": [
    {"id":"all","name":"综合","hint":"搜索书名、作者或标签"},
    {"id":"author","name":"作者"},
    {"id":"original","name":"原文书名","path":"/api/original?q={query}&page={page}"}
  ],
  "queries": {"search":{"scope":"{field}"}},
  "filters": [
    {"name":"排序","parameter":"sort","options":{"new":"最新","hot":"热门"}}
  ],
  "sections": [
    {"name":"我的收藏","path":"/api/me/books?page={page}","requiresLogin":true},
    {"name":"排行榜","path":"/api/top?page={page}","filters":[
      {"name":"周期","parameter":"period","options":{"week":"周榜","month":"月榜"}}
    ]}
  ]
}
```

- searchModes 按声明顺序展示，首项为默认值。只有一个选项时隐藏选择栏。最多 24 项，编号唯一，建议使用 all、title、author、tags、id 表示通用语义，也可自定义。模式相同的书源可在切换时保留选项。
- search 或模式专属 path 可使用 {field}。queries.search 对所有搜索模式生效，示例中的作者搜索会发送 scope=author。只填写网站可以实际处理的模式。
- catalogLabel 为默认栏目名称。sections 按顺序追加栏目。使用 requiresLogin 时还需要配置 webAccount，没有登录能力时删除私有栏目。
- filters 仅用于发现页的当前栏目，选项键是请求参数值，首项为默认值。每个栏目最多 12 组，每组最多 64 项。避免使用分页等已有参数名。点击应用后生效，切换栏目各自保留，重启后恢复默认。

## 页面内评论（Preview 45 起）

HTML 书源可用 htmlReviews.reviews 解析详情页书评，用 htmlReviews.chapterReviews 解析当前章节页评论。两者各自可选。没有独立 JSON 接口时，直接使用页面内的评论列表。仅支持读取，不能与同类型 community 配置并用。

```json
{
  "htmlReviews": {
    "reviews": {
      "items": ".comments .comment",
      "content": ".body",
      "user": ".author",
      "quote": "blockquote",
      "timestamp": "time",
      "ready": ".comments"
    }
  }
}
```

items 和 content 必填。ready 用于判断页面是否加载成功，应选择没有评论时也存在的元素。其他字段均相对于每条评论。列表按网页顺序读取，包含页面内隐藏的分页，不自动请求其他页面。只需章节评论时将 reviews 换成 chapterReviews。旧版应用忽略 htmlReviews。

## 官网编辑器（Preview 46 起）

HTML 书源可以在 htmlReviews.reviews 和 htmlReviews.chapterReviews 中分别添加两个可选字段。需要配置 webAccount。没有发布权限的站点可省略这两个字段。

| 字段 | 含义 | 示例 |
| --- | --- | --- |
| composeAnchor | 官网新评论表单附近的元素 ID，不带井号 | reply |
| replyPrefix | 评论容器元素 ID 的固定前缀，后接十进制正整数 | comment- |

例如页面内有 `<h4 id="reply">` 和 `<div class="comment" id="comment-123">`，则在对应规则中填写以下字段。

```json
{
  "items": ".comment",
  "content": ".comment-text",
  "composeAnchor": "reply",
  "replyPrefix": "comment-"
}
```

Reading 打开当前作品或章节的原始网址，并定位到编辑器或评论。回复时请在原帖下选择官网回复按钮。最终发送、验证码及结果提示由官网处理。返回后 Reading 刷新列表，不根据页面关闭推断发布成功。没有有效编号或编号重复的评论不会按列表顺序生成回复地址。两个字段只接受以字母开头的字母、数字、下划线与连字符，最多 64 字符，不接受脚本或网址。

如果站点支持 JSON 接口，请使用 community 下的 publish 和 reply 配置原生编辑器。同一类评论只选一种接入方式。发版前检查未登录、已登录、读缓存、刷新、首条与末条回复，以及作品和章节是否各自指向正确的网址。

## HTML 原生评论（Preview 47 起）

在 htmlReviews 的 reviews 或 chapterReviews 中加入 nativeForm。两处互相独立，各自可只填 publish 或 reply。配置后以 nativeForm 为准。旧客户端仍使用 composeAnchor 和 replyPrefix。要求网页账户、user 作者选择器以及带稳定唯一 ID 的评论行。回复还要求 replyPrefix。

```json
{
  "nativeForm": {
    "publish": {
      "form": "form.add",
      "editor": "textarea",
      "submit": "button[type=submit]"
    },
    "reply": {
      "trigger": "a.reply",
      "attribute": "data-target",
      "form": "form.respond",
      "target": "input[name=parent]",
      "editor": "[contenteditable=true]",
      "mirror": "input[name=content]",
      "submit": "button[type=submit]"
    }
  }
}
```

form 在原页面唯一匹配同源 POST 表单。editor、submit、可选的隐藏字段 mirror 和回复目标 target 均相对表单唯一匹配。trigger 在原评论内定位，用于展开回复表单。其 data 属性值须与 target 的值相同。链接按钮须无跳转或仅含锚点。

用户在 Reading 确认发送后，由官网表单处理会话和提交。应用只在同页发现新增的评论编号且作者、正文匹配时确认成功。审核、验证码、分页或网站改写正文可能导致无法确认，此时先查看官网，避免重复发送。不满足这些条件的站点请使用官网编辑器或 JSON 接口。
