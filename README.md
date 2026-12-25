# Reading 书源仓库

`v2` 为 Reading 0.3.0 及以上版本提供 schema 2 JS 书源插件。发布后，在 Reading 的插件管理中订阅以下地址。

```text
https://raw.githubusercontent.com/unfo17/reading-sources/v2/index.json
```

旧版 Reading 请继续使用 `main` 的索引。此分支保留 `sources/` 和 `drivers/` 作为迁移对照。

| 插件 | 内容 |
| --- | --- |
| [ESJ Zone](plugins/esjzone/) | 原创小说、标签搜索、个人收藏、目录、正文、书评 |
| [NovalPie](plugins/novalpie/) | 书目、收藏、综合／书名／作者／标签／ID 搜索、目录、书评、HTTP 页面中已渲染的正文 |
| [机翻机器人](plugins/novelia/) | 网络小说、文库分类、两个榜单、收藏夹、搜索、网络小说目录与正文、书评 |

## 宿主限制

- ESJ Zone 使用官网登录和页面账号验证。Reading 内置的登录窗口只能导入当前页面可由 JavaScript 读取的 Cookie。
- NovalPie 使用官网登录页和 `/api/users/me` 验证。如果会话只保存在浏览器 Web Storage 或 HttpOnly Cookie，需要专用 `PluginLoginHandler`。处理器可返回 `{loggedIn: true, token: "..."}`，或导入官网 Cookie。需要运行官网 JavaScript 才能显示的章节仍需在官网阅读。
- 机翻机器人从官网打开登录，由 `auth.novelia.cc` 的刷新接口取得令牌。需要跨域或 HttpOnly Cookie 的登录可由专用处理器导入 auth 域的 Cookie，或返回 `{loggedIn: true, token: "..."}`。旧版的应用内用户名／密码表单和安全存储由原生应用负责。文库依照旧版接口提供书目信息，正文需经官网文件下载。
- schema 2 的正文为纯文本，书评接口只读取图书级评论。回复、发评、章节评论、收藏写入、书籍操作链接、富文本插图及原有 EPUB 下载流程需要额外的宿主能力。NovalPie 的 EPUB 下载还需要官网的积分报价确认及浏览器生成文件，机翻机器人的 EPUB 下载需要读取二进制响应。
- 索引包含清单的 `sha256` 供构建和校验工具使用。当前 Reading 安装器校验清单中的 `entrySha256`。

## 更新与验证

更新插件代码时递增清单的 `version`，再生成脚本和清单的摘要。

```sh
python3 tools/build_v2_index.py
python3 tools/build_v2_index.py --check
node tools/verify_v2.js
```

Node 测试使用模拟站点响应覆盖所有已声明的方法，校验请求和返回结构，无需真实账号。真机登录、动态章节和站点现行行为需在 Reading 中验证。
