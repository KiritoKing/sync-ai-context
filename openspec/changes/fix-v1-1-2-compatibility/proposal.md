## Why

修复 copy 模式忽略非托管符号链接后覆盖目标、link 模式对带别名父目录的错误解析、配置路径重叠及发版校验顺序问题。修复 [#2](https://github.com/KiritoKing/sync-ai-context/issues/2) 的 NodeNext/Node16 类型解析，并保持已有配置和声明的 CLI 运行时兼容。

## What Changes

- 普通 copy 同步保护额外或修改的文件、目录和软链条目。全体选中操作先检查真实路径重叠；替换前准备新条目。
- link 从真实父目录创建相对链接并检查可访问的真实落点。
- 新配置使用正确 Schema 地址和 Copilot 技能目录；旧配置沿原路径执行并提示。
- ESM 声明输出包含可解析的相对扩展名；最低运行时 Node 18 保持可用。
- 发布改为默认分支手动指定版本，验证精确 tarball 后才建标签和发布。补全公开协作入口。
- 保持现有 CLI、配置结构、单源及整目录 copy/link 模型。增量同步、多源和自动配置迁移留待独立提案。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `context-strategy-sync`：同步边界、真实路径和初始化兼容性。
- `oss-cli-docs-and-metadata`：打包声明及消费检查、公开协作流程。
- `oss-cli-release-automation`：发布触发及验证顺序。

## Impact

涉及同步引擎、文件系统工具、预设、配置读取、ESM 导入、包元信息和 CI、双语文档及贡献模板。新增开发依赖 YAML 和 Ajv，使用支持 Node 18 的 Inquirer 版本。使用 rstest 失败测试和独立 tarball 消费项目验证。
