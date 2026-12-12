# Reading 书源仓库

在 Reading 的「我的 → 设置 → 书源扩展」中添加以下索引网址：

```text
https://raw.githubusercontent.com/unfo17/reading-sources/main/index.json
```

从列表安装「机翻机器人」或「NovalPie」。安装后点击书源登录，登录后在「发现」中浏览。已有的登录状态、书签和下载保存在设备上。

## 维护书源

1. 修改 `sources/` 下对应的描述文件，并增加 `version`。
2. 运行 `python3 tools/rebuild_index.py` 生成索引和校验摘要。
3. 将描述文件与 `index.json` 一起提交到 `main`。用户刷新仓库后可选择更新。

仓库维护书源的安装信息、显示名称与目录入口。Reading 的账号连接器负责登录、正文和下载，连接器代码变更随应用发布。[Reading 项目](https://github.com/unfo17/fork-reader) · [通用书源编写指南](https://github.com/unfo17/fork-reader/blob/codex/reader-catalogue-search/docs/SOURCE_EXTENSIONS.md)
