## ADDED Requirements

### Requirement: 发布前验证先于标签与发布
系统 MUST 在默认分支的显式版本触发后先测试、构建、检查、打包并在干净项目验证 tarball，创建新标签后才能发布已验证的工件。

#### Scenario: 前置验证失败
- **WHEN** verify 任务失败
- **THEN** create_tag 和 publish 均被阻断

#### Scenario: 发布工件
- **WHEN** verify 与 create_tag 成功
- **THEN** publish 核对同一 tarball 的校验值，通过受控 CI 发布并创建对应 Release

### Requirement: 发布检查使用 YAML 结构
系统 MUST 解析发布 YAML 的真实 job 依赖关系与成功条件。

#### Scenario: 标量与列表依赖
- **WHEN** publish.needs 使用 verify 标量、行内列表或块列表
- **THEN** 正确识别 verify 依赖

#### Scenario: 依赖缺失或绕过成功条件
- **WHEN** publish 或 create_tag 缺 verify，其他 job 含 verify，或启用绕过失败的条件
- **THEN** 检查失败
