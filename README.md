# dsh-tool-governance

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![release](https://github.com/vviLab/dsh-tool-governance/actions/workflows/release.yml/badge.svg)](https://github.com/vviLab/dsh-tool-governance/actions/workflows/release.yml)
![node](https://img.shields.io/badge/node-%3E%3D22.15.0-brightgreen)
![dsh](https://img.shields.io/badge/dsh-%3E%3D0.2.3--alpha.3%20%3C0.4.0-blue)

DeepSeek Harness（DSH）的工具精简与按需加载插件。

装多了插件和 MCP 服务后，AI 每次开场都得先把几十上百份工具说明书全部读一遍——既烧额度、占满上下文，又容易让轻量或稀疏模型在工具堆里挑花眼。

这个插件帮你把工具箱整理清楚：

- **常用工具直接用**：高频核心工具留在手边，说明过长的还能压短，只留关键用法。
- **冷门工具先收起来**：不常用的工具折进一份轻量目录，AI 真需要时再按名字点单解锁。
- **角色之间互不干扰**：每个 AI 角色（Preset）独立配置；装好后在你主动点击「保存」前，不会动任何现有工具。

---

## 实际效果

在真实网页版环境（`web` profile）中，对比开启治理前后同一类对话的首轮请求：

| 指标 | 开启前 | 开启后 | 变化 |
| --- | --- | --- | --- |
| 开场可见工具数 | 60 个 | 25 个（含 1 个加载工具） | 减少 35 个 |
| 工具说明总字数 | 60,529 字符 | 19,327 字符 | 减少 68.1% |
| 轻量目录字数 | 0 字符 | 3,269 字符 | +3,269 字符 |
| **净占用字数** | **60,529 字符** | **22,596 字符** | **净省 62.7%（37,933 字符）** |
| 首轮输入 / 缓存命中 | 28,010 / 0 tokens | 7,249 + 10,240 缓存 tokens | 需重算部分大幅下降 |

> 数据取自本机两次真实历史对话（`session-f5bb555c`、`session-edf3c297`）首轮请求。插件和 MCP 工具越多，省下来的上下文越明显——在超过 130 个工具的重度环境中，未精简时工具说明书体积可达 15 万字符以上。

---

## 快速开始（3 步上手）

环境要求：Node.js `>= 22.15.0`（如使用 DSH `0.3.x`，需同时满足其自身的 Node.js 版本要求），DSH `>= 0.2.3-alpha.3 < 0.4.0`。

### 第 1 步：安装插件

只需要一条 `dsh` 命令即可完成安装（如果你使用的不是 `web` profile，把命令里的 `web` 换成你的 profile 名）：

```bash
# 方式一：安装正式版安装包（推荐，速度快、版本固定）
dsh plugin --profile web add https://github.com/vviLab/dsh-tool-governance/releases/download/v2.5.5/dsh-tool-governance-2.5.5.tgz

# 方式二：从 GitHub 版本标签安装
dsh plugin --profile web add github:vviLab/dsh-tool-governance#v2.5.5
```

### 第 2 步：重启 DSH 并确认生效

重启 DSH 后，如果希望先用命令确认插件已挂载，可以运行：

```bash
dsh --profile web --dump-config
```

输出中出现 `id: tool-governance` 即表示挂载成功。

### 第 3 步：打开设置页完成初始化

进入 DSH 网页端的 **设置 → 工具治理**：

1. 首次进入会自动打开 **3 步初始化向导**，根据你的历史使用频率自动推荐哪些工具常驻、哪些收进按需目录。
2. 确认推荐方案并点击 **保存**，新建对话后即刻生效。

---

## 你能在设置页做什么

所有操作都在网页图形界面完成，不需要手改任何配置文件：

### 1. 为每个角色选择治理方式

| 模式 | 效果 | 适合场景 |
| --- | --- | --- |
| **关闭（直通）** | 保持原样，不做裁剪 | 想保留全部工具原貌的角色 |
| **按需加载（推荐）** | 按四档精细管理每个工具，冷门工具收进轻量目录 | 工具较多的主力角色（同时支持普通调用与 PTC 代码执行） |
| **仅自带工具** | 只保留角色自带工具和白名单，其余一律关闭 | 只需要极少固定工具的轻量角色（PTC 角色自动禁用） |

### 2. 四档工具状态

在「按需加载」模式下，每个工具都可以单独设为以下四档之一：

| 状态 | 含义 | 适合什么工具 |
| --- | --- | --- |
| **完整常驻** | 原样保留，随时可直接调用 | 高频且说明简洁的核心工具 |
| **精简常驻** | 保留全部参数，只把冗长的顶层说明压短 | 高频但原说明书特别长的工具 |
| **按需披露** | 开场收进轻量目录，AI 需要时自动解锁，本次对话内持续可用 | 偶尔用到的工具或 MCP 扩展 |
| **彻底屏蔽** | 该角色下不可见、不可调用 | 当前角色完全用不到的工具 |

### 3. 统一的三视图管理与 AI 批量起草

- **工具列表 / 精简描述 / 按需目录**：三个子页共用单行搜索栏与按分组折叠视图，可按工具名、分组名或文案内容实时筛选，点开任意一行即可就地修改；「精简描述」仅展示当前选为精简的工具，全站体积与节省统一按估算 Token 展示（悬停可查看估算规则与对应字符数），改动实时预览，点击「保存」才落盘。
- **AI 批量起草与语言选择**：精简描述与按需目录共用起草模型和「生成语言」设置——系统固定引导语统一采用简洁英文（与 DSH 宿主提示语境一致，更省 Token），AI 起草默认推荐 **English**，你也可以随时切换为 **跟随原文** 或 **中文**，后续起草将严格按你选择的语言生成。
- **数据统计与健康提醒**：横向对比各角色的常驻工具数与节省比例——「净节省」只按工具定义计算，「含目录」再把按需目录本身的开销扣掉，两个数同时展示，策略页与统计页口径一致；修改摘要或簇导语后尚未保存时，相关节省数字会标「待保存」，保存后更新；列出占用最高的 Top 10 工具；常驻工具超过 20 个时会给出温和提醒，帮助你照顾轻量或稀疏模型的选工具精度。
- **跟随界面语言与窄屏适配**：设置面板跟随 DSH 的语言设置自动切换中英文，窗口调窄时自动换行，支持键盘操作。

---

## 为什么能兼顾省钱与对话缓存

很多工具精简方案每轮按话题动态删减工具，反而会打断对话缓存（Prompt Cache），让响应变慢、费用上升。本插件通过三条原则尽量稳住缓存：

- **开场即固定**：轻量目录在会话开始时冻结，修改设置不会重写正在进行的对话前缀。
- **会话内只增不减**：按需工具解锁后在本场对话内持续可用，不会中途卸载。
- **自动适配新版路由**：在支持增量工具更新与历史系统提示更新的模型路由（如官方 `DeepSeek-V4.1-Flash`）上，本插件的冷启动折叠与单调解锁会自动走原生增量通道，解锁工具时不击穿前序缓存；在不支持该能力的旧路由上，解锁新工具仍会导致插入点之后的缓存重算，详见 [docs/product-specs/deferred-tool-loading-investigation.md](docs/product-specs/deferred-tool-loading-investigation.md)。

此外，插件零外部运行时依赖、零编译步骤、不修改 DSH 源码；配置文件损坏时会自动退回安全状态，绝不覆写你的原文件，也不影响 DSH 正常启动。

---

## 升级与卸载

```bash
# 升级：将版本号替换为 Releases 页最新版，直接再次执行 add 覆盖后重启 DSH
dsh plugin --profile web add https://github.com/vviLab/dsh-tool-governance/releases/download/v2.5.5/dsh-tool-governance-2.5.5.tgz

# 卸载：移除插件挂载，重启 DSH 后恢复原状
dsh plugin --profile web remove dsh-tool-governance
```

更多历史版本见 [Releases 页面](https://github.com/vviLab/dsh-tool-governance/releases)；隔离环境试装与彻底清理步骤见 [docs/install-and-rollback.md](docs/install-and-rollback.md)。

---

## 使用须知与已知限制

- **旧对话不会中途收回已解锁工具**：为保护缓存，修改规则后正在进行的旧对话不会卸载已带上的工具；新规则在新建对话或重启 DSH 后完整生效。
- **设置页显示的是规则，不是单场对话的实时解锁状态**：某场对话解锁了哪些工具以该对话记录为准；失效工具或已删除角色可通过顶部「清理失效」一键清理。
- **PTC 角色不支持「仅自带工具」**：界面会自动禁止选择；若手动写入配置，运行时会安全回退为不裁剪并提示。
- **第三方自管预设工具不会被强行折叠**：Claude Code 等预设会在角色层自行改写工具定义，本插件会保留原文并在界面标为「预设自管」，对其设置「按需披露」或「彻底屏蔽」不会实际生效。
- **DSH `0.3.x` 原生 MCP 按需加载器自动共存**：新版 MCP 服务器自带的 `mcp__<server>__load_tools` 加载器会自动豁免，避免嵌套加载或误删原生目录。
- **估算 Token 只用于相对比较**：界面里的 Token 数是按 DeepSeek 官方平均换算（英文字符约 0.3、中文字符约 0.6 Token/字符）估算的，不是模型分词器的精确结果；不同模型、JSON 工具定义与特殊 Token 会带来偏差，实际用量以模型返回的用量统计（usage）为准。
- **实验性 SQLite 会话存储暂不计入频次统计**：如果你在 DSH `0.3.x` 中手动开启了实验性 SQLite 会话存储，初始化向导的历史频率统计暂只读取默认 JSONL 日志；日常工具治理本身不受影响。

---

## 延伸阅读

- [CHANGELOG.md](CHANGELOG.md) — 各版本更新记录
- [docs/install-and-rollback.md](docs/install-and-rollback.md) — 隔离试装、验证与完整回退指南
- [docs/design.md](docs/design.md) — 架构设计、native/PTC 机制、缓存保护与排障
- [docs/spec.md](docs/spec.md) — 核心产品与技术规格
- [docs/product-specs/v2.0-sparse-model-performance.md](docs/product-specs/v2.0-sparse-model-performance.md) — 稀疏/轻量模型治理与质量观测规格
- [docs/product-specs/v2.1-slim-resident-tools.md](docs/product-specs/v2.1-slim-resident-tools.md) — 精简常驻工具描述规格
- [docs/product-specs/v2.5-draft-language-option.md](docs/product-specs/v2.5-draft-language-option.md) — AI 生成语言选项与英文控制面规格
- [docs/product-specs/agent-preset-compatibility.md](docs/product-specs/agent-preset-compatibility.md) — 第三方自管预设兼容说明
- [docs/product-specs/deferred-tool-loading-investigation.md](docs/product-specs/deferred-tool-loading-investigation.md) — 缓存断点根因与各模型路由支持差异调研
- [AGENTS.md](AGENTS.md) / [CONTRIBUTING.md](CONTRIBUTING.md) — 维护者开发边界、本地联调与发布流程

## 反馈与许可

- 问题与建议欢迎提交 [Issues](https://github.com/vviLab/dsh-tool-governance/issues)。
- 本项目基于 [MIT License](LICENSE) 开源。
