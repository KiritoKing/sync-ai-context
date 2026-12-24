# sync-ai-context

[![CI](https://github.com/KiritoKing/sync-ai-context/actions/workflows/ci.yml/badge.svg)](https://github.com/KiritoKing/sync-ai-context/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/sync-ai-context.svg)](https://www.npmjs.com/package/sync-ai-context)
[![npm downloads](https://img.shields.io/npm/dm/sync-ai-context.svg)](https://www.npmjs.com/package/sync-ai-context)
[![License](https://img.shields.io/github/license/KiritoKing/sync-ai-context.svg)](./LICENSE)
[![Provenance](https://github.com/KiritoKing/sync-ai-context/actions/workflows/release.yml/badge.svg)](https://github.com/KiritoKing/sync-ai-context/actions/workflows/release.yml)

面向 AI 工具上下文的配置驱动同步 CLI，支持单一源、多目标同步与一致性校验，支持 `skills` 目录、可选的单文件记忆入口，以及模块化规则快照。

## 功能特性

- 支持 `source.kind=canonical|tool` 单一来源
- 支持可选 `memoryPath`，用于同步 `AGENTS.md`、`CLAUDE.md` 等单文件记忆上下文
- 支持 `link` 与 `copy` 两种目标模式
- 提供 `init`、`sync`、`check`、`doctor` 命令
- 本地离线生成托管规则快照并校验 token 预算
- 支持 `--dry-run` 与 `--force` 冲突策略
- 支持显式触发的 CI 发包、Release/Tag 与 provenance 证明

## 安装

```bash
npm install -g sync-ai-context
```

不全局安装也可直接运行：

```bash
npx sync-ai-context sync --dry-run
```

## 快速开始

在项目根目录创建 `context-sync.config.json`：

```json
{
  "$schema": "https://raw.githubusercontent.com/KiritoKing/sync-ai-context/main/context-sync.schema.json",
  "source": {
    "kind": "tool",
    "tool": "claude",
    "skillsPath": ".claude/skills",
    "memoryPath": "CLAUDE.md"
  },
  "targets": {
    "codex": {
      "skillsPath": ".agents/skills",
      "memoryPath": "AGENTS.md",
      "mode": "link"
    },
    "cursor": {
      "skillsPath": ".cursor/skills",
      "memoryPath": ".cursor/rules/project.mdc",
      "mode": "copy"
    },
    "copilot": {
      "skillsPath": ".github/skills",
      "memoryPath": ".github/copilot-instructions.md",
      "mode": "copy"
    }
  }
}
```

执行同步：

```bash
context-sync sync
```

## 初始化与 Schema

在空目录执行 `context-sync init`，交互选择来源、目标和同步模式，生成配置并自动填写 Schema URL。已有配置需要确认后才能覆盖。Copilot 新预设使用 `.github/skills` 与 `.github/copilot-instructions.md`，参见 [GitHub 官方技能路径说明](https://docs.github.com/en/copilot/concepts/customizations/agent-skills)。

- Schema 最新版：`https://raw.githubusercontent.com/KiritoKing/sync-ai-context/main/context-sync.schema.json`
- 固定版本：将 URL 中的 `main` 替换为已发布的版本标签。
- npm 包也包含 `context-sync.schema.json`，可供离线验证。

旧 Schema URL 和 Copilot 的旧路径 `.github/instructions/skills` 仍可解析。CLI 会提示手动调整，原配置和路径保持原样。

## 命令说明

```bash
# 初始化配置
context-sync init

# 同步所有目标
context-sync sync

# 同步单个目标
context-sync sync --target codex

# 仅预览，不写入
context-sync sync --dry-run

# 强制覆盖冲突
context-sync sync --force

# 校验目标一致性
context-sync check

# 基础健康检查
context-sync doctor
```

## 模块化规则快照

在 `rules/sections/*.md` 维护 Markdown 分片，在 `rules/config.yaml` 配置组合与预算，例如：

```yaml
version: 1
defaults:
  profile: default
  placement: tail
  max_tokens: 2000
  tokenizer: o200k_base
profiles:
  default:
    sections: [common]
  extended:
    sections: [common, extra]
```

```bash
sync-ai-context rules generate --source . --profile default -o AGENTS.md
sync-ai-context rules check --source . --profile default -o AGENTS.md --json
sync-ai-context rules check --source . --profile default -o AGENTS.md --fix
sync-ai-context rules generate --source . --profile extended -o other/AGENTS.md --dry-run
```

`context-sync rules` 也是可用入口。`--source` 接受含 `rules/config.yaml` 的仓库根或直接含 `config.yaml` 的目录。省略 sections 或配置 `["*"]` 时按文件名字典序；显式列表按配置顺序。`--sections` 仅允许选择当前 profile 内的分片。`--placement`、`--max-tokens` 和 `--tokenizer` 可覆盖配置，tokenizer 支持 `o200k_base` 与 `cl100k_base`。仅有命名 profile 的配置可以省略 `defaults.profile`。单独生成或检查时显式指定名称，`rules check --all` 和 `rules sync` 会枚举全部已配置的 profile。

完整输出（含非托管内容）必须满足离线 token 预算。check 漂移退出 1 且只读；generate 和 check --fix 复用原托管槽、保留槽外字节，拒绝非法标记、超预算及写入规则源。未变化的快照保持原文件，--dry-run 只计算不写。输出软链接必须指向已存在的文件。并发冲突或遗留锁须检查现场后再重试。

旧生成器迁移时先在独立副本比对字节与 token，验证后每个输出只选择一个写入入口。不要将同一个快照同时作为记忆复制同步的覆盖目标。

### 跨设备共享规则源

维护端按批准的分域清单发布共享分片，各接收端保留自己的配置及设备规则。清单格式示例：

```json
{"version": 1, "domains": {"personal": ["common"]}}
```

```bash
sync-ai-context rules sync --source publisher/rules --target receiver/rules \
  --manifest approved-rules.json --expected '{"common":"<上次验收的SHA-256>"}' --dry-run
sync-ai-context rules sync --source publisher/rules --target receiver/rules \
  --manifest approved-rules.json --expected '{"common":"<上次验收的SHA-256>"}' --stage receiver-candidate
sync-ai-context rules check --all --source receiver-candidate --json
```

首次建立基线要求共享源哈希一致。后续按上次接收端已验哈希校验，发现独立修改即拒写。dry-run 展示分片差异、冲突及各 profile 预测哈希/token，不写文件。stage 只创建新候选目录，基于接收端原配置、设备分片及非托管槽更新授权源并重新生成各 profile，输入不变。完全一致时不创建候选目录。控制器必须单独核验两端批准的同一清单，仅传输共享分片，交换接收端本地候选前再验基线并保留本端回退备份。混合快照不作为跨端传输的规则源。`check --all` 校验 config.yaml 声明的全部约定位置快照。

## 行为语义

### source.kind

- `canonical`: 使用独立目录作为唯一来源
- `tool`: 直接使用工具目录作为唯一来源
- `memoryPath`: source 和 target 都配置时，`sync/check/doctor` 会额外处理该单个记忆文件

### target mode

- `link` 模式：
  - 从目标实际父目录创建指向真实源路径的相对符号链接，支持父目录本身为软链的情况
  - `check` 检查真实落点和可访问性，错指或悬空返回 `symlink mismatch`，不可读取的源也会失败
- `copy` 模式：
  - 将已配置的源目录或单文件复制到目标路径
  - `check` 发现文件、目录或软链条目漂移时返回 `copy drift`，报告 `modified/missing/extra`；单文件报告内容不一致
  - 普通同步保护额外或已修改的条目，包括非托管软链和空目录；源中的软链按软链复制

### 当前范围

- 当前版本支持 `skillsPath` 加一个可选的 `memoryPath`
- 暂不支持目录级 `rules/` 映射或多文件规则分发

### 冲突策略

- `--dry-run`: 只输出计划动作，不写入文件系统
- `--force`: 冲突时允许覆盖目标状态，替换软链条目时保留其外部引用内容。
- 同源、源目标互相包含、软链别名导致的重叠，以及选中目标之间的重叠均在任何写入前拒绝，`--force` 同样受此限制。工具目录作为源时，从目标中移除该工具自身。
- 替换前先准备新条目；安装失败时尝试恢复原条目。同步期间请保持源及目标路径稳定。

## 开发

```bash
pnpm install
pnpm run test
pnpm exec biome lint --diagnostic-level=error .
pnpm exec tsc --noEmit
pnpm run build
pnpm run check:oss
pnpm run check:badges
pnpm run check:package
```

## 发布与供应链证明

- 在默认分支历史中的提交上推送稳定版标签 `vX.Y.Z` 会自动触发[发布工作流](.github/workflows/release.yml)。普通分支推送只运行 CI。维护者也可以从默认分支手动指定 `X.Y.Z`。
- 先测试、构建、打包并在干净项目安装验证，再核对标签。手动运行时如缺少标签才创建。发布任务核对校验值并使用 `--provenance` 发布同一 tarball。
- 干净消费检查覆盖 NodeNext、Node16 和 Bundler 类型解析、合法调用及故意错误的调用，并在 Node 24 和 Node 18.20.8 上验证安装后的 CLI。验证失败会阻断发布。若后续步骤失败，请保留标签并按[恢复说明](CONTRIBUTING.md#commit-and-release)核查 CI 和 npm 状态，再决定是否重试。
- README 中 `Provenance` 徽章用于展示流水线构建发布状态

## 徽章维护

- 必需徽章：`CI`、`npm version`、`npm downloads`、`License`、`Provenance`
- 通过 `pnpm run check:badges` 做自动校验

## 协作与安全

- 贡献指南：[CONTRIBUTING.md](./CONTRIBUTING.md) · [社区协作](./COMMUNITY.md)
- 行为准则：[CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md)
- 安全策略：[SECURITY.md](./SECURITY.md)
- 变更记录：[CHANGELOG.md](./CHANGELOG.md)

## 许可证

MIT，见 [LICENSE](./LICENSE)。
