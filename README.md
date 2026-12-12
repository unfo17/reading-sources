# Reading 书源仓库

在 Reading 的「我的 → 设置 → 书源扩展」选择「添加 Reading 书源仓库」。手动添加时可以使用仓库主页或以下索引地址。

```text
https://raw.githubusercontent.com/unfo17/reading-sources/main/index.json
```

选择并安装需要的书源。机翻机器人和 NovalPie 可在「我的 → 设置 → 账户管理」登录。ESJ Zone 第 3 版需 Preview 39 或更高版本，可在「账户管理」通过官网登录，也可在发现页直接打开，浏览公开原创书目、搜索和阅读公开章节；Preview 39 支持其详情页书名、正文换行和公开图片。

## 编写自己的书源

[通用扩展开发指南](AUTHORING.md) 包含可复制的 HTML 和 JSON 配置。Preview 40 起，第三方仓库也能声明官网账户、登录后栏目、分页搜索和公开 EPUB 下载。复制生成脚本和 `drivers/` 中需要的声明式配置即可创建自己的仓库。修改 `repository.json` 设置仓库名称。

### 评论、收藏与标签

[完整互动配置](examples/community.json) 支持图书和章节评论、回复、官网收藏、标签、官网链接及公开下载。按网站支持范围删除可选字段。Preview 41 统一了互动入口，机翻机器人和 NovalPie 的第 3 版扩展内含对应的请求参数、回复结构和收藏方式。

运行 `python3 tools/rebuild_index.py --check` 可只读检查所有配置和索引。仓库在推送和提交拉取请求时自动校验。

## 更新规则

1. 修改 `drivers/` 中对应的 JSON 文件。NovalPie 的浏览器规则放在 `drivers/novalpie/`。增加对应描述文件的 `version`。
2. 运行 `python3 tools/rebuild_index.py`。命令会把浏览器规则打包到 `sources/`，并在 `index.json` 中记录描述文件的 SHA-256。
3. 将规则、打包后的描述文件和索引一起提交到 `main`。用户在 Reading 内刷新仓库并点击「更新」后，即可使用新版规则。

`driver.routes` 声明登录、目录、正文和下载路径，花括号中的参数由应用编码。`driver.fields` 使用点号取嵌套字段和竖线列出候选字段。`driver.values` 指定请求参数、会话字段和下载选项。`driver.parameters` 可按 `操作名.参数名` 重命名查询参数。

NovalPie 的浏览器规则负责发送官网请求、提取章节正文、读取积分报价、提交已确认的请求并识别生成的 EPUB。应用提供官网 WebView、凭据存储、用户确认、文件校验和导入。修改这些通用能力或协议版本时需要更新应用。旧版 connector 仅用于兼容这两个站点。

[Reading 项目](https://github.com/unfo17/fork-reader) · [通用书源编写指南](https://github.com/unfo17/fork-reader/blob/codex/reader-catalogue-search/docs/SOURCE_EXTENSIONS.md)

[创建独立仓库和配置独立目录、正文接口](AUTHORING.md#独立仓库与方法协议reading-preview-42-起) · [完整模板](examples/methods.json)

### Preview 43

[字段转换说明](AUTHORING.md) 与 [JSON 模板](examples/methods.json) 支持多语言标题回退、作者数组合并和标签整理。机翻机器人与 NovalPie 的第 4 版扩展还提供栏目配置和接口依赖清单。运行 `node tools/browser_test.js` 可离线验证浏览器请求、正文、积分确认及分块导出，不连接真实账号。

### Preview 44

[搜索方式与发现栏目](AUTHORING.md) 支持自定义搜索模式、登录可见栏目与独立筛选。可从 [完整模板](examples/methods.json) 开始修改。

ESJ Zone v6 增加登录后的个人收藏，搭配 Preview 45 及以上版本可查看作品和章节评论。

ESJ Zone v7 配合 Preview 46 及以上版本，可从评论列表进入官网编辑器，回复时定位原评论。最终发送由用户在官网确认。
