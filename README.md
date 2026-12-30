# dsh-tool-governance

[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](LICENSE)
[![release](https://github.com/vviLab/dsh-tool-governance/actions/workflows/release.yml/badge.svg)](https://github.com/vviLab/dsh-tool-governance/actions/workflows/release.yml)
![node](https://img.shields.io/badge/node-%3E%3D22.15.0-brightgreen)
![dsh](https://img.shields.io/badge/dsh-%3E%3D0.2.3--alpha.3%20%3C0.5.0-blue)

**中文** | [English](README.en.md)

DeepSeek Harness（DSH）的工具精简与按需加载插件。

装多了插件和 MCP 服务后，AI 每次开场都得先把几十上百份工具说明书全部读一遍——既占满上下文、多花费用，又容易让轻量或稀疏模型在工具堆里挑花眼。这个插件把工具箱按角色理顺：

- **高频工具留在手边**：常用工具直接可用，说明过长的可只压缩文案、不减功能。
- **冷门工具先收进目录**：不常用的工具折成一份轻量索引，AI 需要时再按名解锁。
- **按角色隔离，默认零改动**：每个 AI 角色（Preset）独立配置；安装后在你主动点击「保存」前，不会动任何现有工具。

---

## 实测效果

在真实网页版环境（`web` profile）对比开启治理前后同类对话的首轮请求：

| 指标 | 开启前 | 开启后 | 变化 |
| --- | --- | --- | --- |
| 开场可见工具 | 60 个 | 25 个（含 1 个加载工具） | 减少 35 个 |
| 工具说明总字数 | 60,529 字符 | 19,327 字符 | -68.1% |
| 按需目录开销 | 0 字符 | 3,269 字符 | +3,269 字符 |
| **首轮净占用** | **60,529 字符** | **22,596 字符** | **净省 62.7%（-37,933 字符）** |
| 首轮输入 / 缓存命中 | 28,010 / 0 tokens | 7,249 + 10,240 缓存 tokens | 需重算部分大幅下降 |

> 样本取自本机真实会话（`session-f5bb555c`、`session-edf3c297`）。工具越多省得越明显；在 130+ 工具环境中，未治理的工具定义可达 15 万字符以上。

---

## 3 步快速上手

环境要求：Node.js `>= 22.15.0`（使用 DSH 时需同时满足其 Node.js 要求），DSH `>= 0.2.3-alpha.3 < 0.5.0`。

### 1. 安装插件

把命令中的 `web` 换成你实际使用的 profile 名称：

```bash
# 推荐：安装固定版本安装包（速度快）
dsh plugin --profile web add https://github.com/vviLab/dsh-tool-governance/releases/download/v3.4.0/dsh-tool-governance-3.4.0.tgz

# 或从 GitHub 标签安装
dsh plugin --profile web add github:vviLab/dsh-tool-governance#v3.4.0
```

### 2. 重启 DSH 并确认挂载

重启后可运行以下命令确认输出中出现 `id: tool-governance` 与 `id: auxiliary-model-tool-governance-draft`：

```bash
dsh --profile web --dump-config
```

### 3. 在设置页完成初始化

打开 DSH 网页端 **设置 → 工具治理**，首次进入会自动弹出 **3 步初始化向导**——按你的历史使用频率生成推荐策略，确认后点击 **保存**，新建对话即刻生效。

---

## 核心能力

全部操作都在网页图形界面完成，无需手改配置文件：

### 按角色选择治理模式

| 模式 | 说明 | 适用角色 |
| --- | --- | --- |
| **关闭（直通）** | 保持原样，不裁剪、不注册加载器 | 需要原样保留全部工具的角色 |
| **按需披露（推荐）** | 逐工具设置四档状态（**完整常驻 / 精简常驻 / 按需披露 / 彻底屏蔽**），兼容普通调用与代码模式（PTC） | 工具较多的主力角色 |
| **仅自带工具** | 置顶保留角色自带工具，通过统一列表开关与前缀规则管理白名单，其余一律屏蔽 | 聊天、极简等轻量角色（代码模式角色自动禁用） |

### 统一设置面板亮点

- **直观管理与 AI 起草**：策略页统一按分组列表呈现，工具名下方直接显示一句话摘要（悬停可看完整摘要与原描述），支持搜索、筛选与整组批量切换；「精简描述」与「按需目录」支持调用模型一键批量起草（默认推荐 English，可切换跟随原文或中文）。没有单独指定模型时，DSH 0.4 起会跟随 DSH 的辅助模型设置，旧版 DSH 则跟随 Profile 默认模型。DSH 0.4 起还可在 DSH 的插件页（Plugins）打开「工具治理文案起草」，单独选择该任务使用的模型与推理档位（默认最低档）。如果在本插件的设置面板里保存了固定路线，仍以面板路线为准；想使用独立设置页，请先在面板把路线重置为跟随辅助模型。
- **一致的节省统计**：策略页与统计页统一按估算 Token 展示「净节省」与「含目录」节省比例，列出占用 Top 10 工具，并在常驻工具超过 20 个时给出温和提醒。
- **开箱即用的体验**：自动跟随 DSH 中英文语言与深浅色主题，适配窄屏与键盘操作；零外部运行时依赖，不修改 DSH 源码，配置损坏时自动安全退回。

---

## 缓存友好设计

相比每轮动态删减工具的做法，本插件通过三条原则尽量稳住对话缓存（Prompt Cache）：

1. **开场冻结目录**：按需目录在会话开始时固定，修改设置不会改写进行中的旧对话前缀。
2. **会话内只增不减**：工具解锁后在本场对话内持续可用，中途不卸载。
3. **自动走原生增量通道**：在支持增量工具更新与历史系统提示更新的模型路由（如 `DeepSeek-V4.1-Flash`）上，解锁工具不会击穿前序缓存；在不支持的旧路由上，解锁新工具仍会触发插入点之后的缓存重算（详见[调研报告](docs/product-specs/deferred-tool-loading-investigation.md)）。

---

## 升级与卸载

```bash
# 升级：将版本号替换为 Releases 页最新版，再次执行 add 后重启 DSH
dsh plugin --profile web add https://github.com/vviLab/dsh-tool-governance/releases/download/v3.4.0/dsh-tool-governance-3.4.0.tgz

# 卸载：移除插件并重启 DSH 即恢复原状
dsh plugin --profile web remove dsh-tool-governance
```

隔离试装与彻底清理步骤见 [docs/install-and-rollback.md](docs/install-and-rollback.md)。

---

## 使用须知

- **新规则对新对话完整生效**：为保护缓存，正在进行的旧对话不会中途收回已可见或已解锁的工具，也不会改写目录。
- **界面估算 Token 仅供参考**：按英文 0.3 / 中文 0.6 Token/字符估算，用于相对对比；实际计费以模型返回的用量为准。
- **自动避让内置与第三方自管工具**：Claude Code 等第三方自管工具（标为「预设自管」）与 DSH 原生 MCP 加载器会自动豁免，避免冲突。
- **独立起草设置页依赖 DSH 0.4**：DSH 0.4 起才会在插件页出现「工具治理文案起草」；旧版 DSH 仍按面板路线、插件配置或 Profile 默认模型选择起草模型。
- **配置文件损坏时如何恢复**：DSH 启动时若配置文件已损坏或读不到，工具治理会退回「未初始化」状态（不裁剪工具、不注入目录）；修好或还原配置文件后重启即可恢复。运行期间才检测到损坏时，会保持上一份有效策略继续生效，也不会静默覆盖损坏文件。
- **实验性 SQLite 存储**：若手动开启 DSH 的 SQLite 会话存储，初始化向导的历史频率暂只读取默认 JSONL 日志，不影响日常治理。

---

## 文档与许可

- [CHANGELOG.md](CHANGELOG.md) — 版本更新记录
- [docs/install-and-rollback.md](docs/install-and-rollback.md) — 隔离试装与完整回退
- [docs/design.md](docs/design.md) · [docs/spec.md](docs/spec.md) — 架构设计、机制细节与完整规格
- [CONTRIBUTING.md](CONTRIBUTING.md) · [AGENTS.md](AGENTS.md) — 本地开发、测试与发布流程

欢迎在 [Issues](https://github.com/vviLab/dsh-tool-governance/issues) 反馈问题。本项目采用 [MITNC-1.1](LICENSE) 源码可用协议发布。
