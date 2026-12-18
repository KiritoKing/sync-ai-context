## ADDED Requirements

### Requirement: 目标替换必须保护非托管条目与源路径
系统 MUST 在 copy 模式比较文件、目录和符号链接条目，并在任何选中同步写入前检查所有源及选中目标的路径重叠。

#### Scenario: 普通同步保留额外软链
- **WHEN** 目标存在源中没有的目录软链或悬空软链
- **THEN** check 报告差异，普通 sync 返回失败并保留目标条目及外部引用内容

#### Scenario: 配置路径重叠
- **WHEN** 源目标相同、嵌套、经软链别名重叠或选中目标相互包含
- **THEN** 包括 force 在内的同步必须在任何选中目标写入前返回失败

#### Scenario: 准备复制失败
- **WHEN** 新条目尚未准备成功
- **THEN** 旧目标应保持完整

### Requirement: link 必须检查真实且可访问的目的路径
系统 MUST 从真实父目录创建相对符号链接，并检查实际目标的可访问性和类型。

#### Scenario: 目标父目录为别名
- **WHEN** 目标父目录指向不同深度的实际目录
- **THEN** 从用户目标路径读取源内容成功，真实落点正确，可重复同步

#### Scenario: 链接错误或不可达
- **WHEN** 链接错指、悬空或无法读取
- **THEN** check 返回失败

### Requirement: 新预设与旧配置兼容
系统 MUST 为新配置提供正确的公开 Schema URL 和 Copilot 仓库级技能目录，并支持旧配置。

#### Scenario: 初始化新配置
- **WHEN** 用户选择 Copilot 预设
- **THEN** 生成 .github/skills 和 .github/copilot-instructions.md，Schema 地址与包内 Schema ID 一致且可验证

#### Scenario: 使用旧配置
- **WHEN** 旧 Schema 地址或旧 Copilot 预设路径存在
- **THEN** CLI 提供提示并保留原配置及路径

### Requirement: 同步安全和初始化行为测试
系统 MUST 以 rstest 失败测试先定义新增保护和兼容行为，再实现并执行回归。

#### Scenario: 回归验收
- **WHEN** 开发者运行测试
- **THEN** 路径重叠、非托管条目、真实链接和初始化新旧配置用例通过
