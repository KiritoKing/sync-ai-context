## ADDED Requirements

### Requirement: 已打包 ESM 声明可严格消费
系统 MUST 保留公开 API 的类型约束、CLI 入口及 Node 18 运行时兼容性，并提供独立 tarball 消费检查。

#### Scenario: 严格 TypeScript 消费
- **WHEN** 临时项目安装 tarball 并使用 TypeScript 5.9.3 的 NodeNext、Node16 或 Bundler 解析
- **THEN** 合法调用编译通过，错误调用仍产生类型错误，skipLibCheck 关闭时声明也可解析

#### Scenario: 干净安装运行 CLI
- **WHEN** 使用 Node 24 或 Node 18.20.8 运行消费检查
- **THEN** init、Schema 校验、sync、check、doctor 及冲突、链接、退出码用例成功

### Requirement: 公开协作流程可独立执行
仓库 MUST 提供贡献入口、问题与 PR 模板、负责人及证据约定，并保留私密安全反馈入口说明。

#### Scenario: 贡献者复现并提交补丁
- **WHEN** 贡献者依据公开指南工作
- **THEN** 可使用 Markdown 提案、项目命令与失败测试形成 PR，提交真实证据及风险，维护者负责评审与发布决策
