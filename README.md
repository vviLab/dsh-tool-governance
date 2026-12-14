# dsh-tool-governance

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![release](https://github.com/vviLab/dsh-tool-governance/actions/workflows/release.yml/badge.svg)](https://github.com/vviLab/dsh-tool-governance/actions/workflows/release.yml)
![node](https://img.shields.io/badge/node-%3E%3D22.15.0-brightgreen)
![dsh](https://img.shields.io/badge/dsh-%3E%3D0.2.3--alpha.3%20%3C0.4.0-blue)

DeepSeek Harness（DSH）的工具精简与按需加载插件。

装多了插件和 MCP 服务，AI 每次开场都得背完几十上百份工具说明书。这个插件只做两件事：

- **省成本**：把冷门工具折进轻量目录、把冗长的常用工具说明压短，显著减少开场 Token 占用；系统提示与轻量目录在会话内保持冻结，不因配置变更而改写。
- **保注意力**：少塞无关工具，避免稀疏或轻量模型在工具海里「挑花眼」，让选工具更准、推理更稳。

> 按角色（Preset）独立配置，全网页点选，不改 DSH 源码；装好后在你主动点「保存」前不会动任何工具。

---

## 为什么需要它

- **痛点**：插件越装越多，哪怕只是简单聊两句，PDF、定时任务、后台管理等工具的全套说明书也会照单全收——既烧额度、挤占上下文，又分散模型注意力。
- **难点**：不能每轮按话题临时删减工具，否则会打断系统提示前缀，导致对话缓存（Prompt Cache）反复失效，反而更慢更贵。
- **解法**：对话开场只放**常用工具**和一份**固定的轻量目录**；冷门工具平时收起，AI 真需要时再按名称精准解锁，且会话内**只增不减**——既省 Token、保注意力，又稳住缓存命中率。

### 实测效果

在真实网页版环境（`web` profile）对开启前后的首轮请求做对比：

| 指标 | 开启前 | 开启后 | 变化 |
| --- | --- | --- | --- |
| 开场可见工具数 | 60 个 | 25 个（含 1 个加载工具） | 减少 35 个 |
| 工具说明总字数 | 60,529 字符 | 19,327 字符 | 减少 68.1% |
| 轻量目录字数 | 0 字符 | 3,269 字符 | +3,269 字符 |
| **净占用字数** | **60,529 字符** | **22,596 字符** | **净省 62.7%（37,933 字符）** |
| 首轮输入 / 缓存命中 | 28,010 / 0 tokens | 7,249 + 10,240 缓存 tokens | 需重算部分大幅下降 |

> 数据取自本机两次真实历史对话（`session-f5bb555c`、`session-edf3c297`）首轮请求。工具越多省得越明显——在 131 个工具的重度环境中，未精简时说明书体积可达 15 万字符以上。

---

## 快速开始

环境要求：Node.js `>= 22.15.0`（若使用 DSH `0.3.x`，需同时满足其自身的 Node.js 版本要求），DSH `>= 0.2.3-alpha.3 < 0.4.0`。

```bash
# 1. 安装当前最新正式版（v2.5.2）；如使用其他 profile，将 web 替换即可
dsh plugin --profile web add https://github.com/vviLab/dsh-tool-governance/releases/download/v2.5.2/dsh-tool-governance-2.5.2.tgz

# 2. （可选）检查挂载：输出中看到 id: tool-governance 即就绪
dsh --profile web --dump-config
```

安装后**重启 DSH**，打开网页 **设置 → 工具治理**，按 3 步向导确认推荐方案并保存即可生效。

---

## 核心功能

### 1. 按角色（Preset）选模式

每个 AI 角色互不影响，未配置时默认不干预：

| 模式 | 做什么 | 适用角色 |
| --- | --- | --- |
| **直通**（`passthrough`） | 保持原样，不做裁剪 | 所有角色 |
| **治理**（`governance`） | 按四档精细管理每个工具（推荐） | 所有角色 |
| **仅保留预设自带**（`preset-only`） | 只留角色自带工具 + 白名单，其余全部关闭 | 仅普通模式角色（PTC 角色自动禁用） |

### 2. 治理模式的四档状态

| 状态 | 效果 | 适合什么工具 |
| --- | --- | --- |
| **完整常驻** | 原样保留，随时可调 | 高频且说明简洁的核心工具 |
| **精简常驻** | 保留全部参数，只压短顶层描述（支持手写或 AI 批量起草） | 高频但原说明书过长的工具 |
| **按需披露** | 开场收进轻量目录，AI 需要时按名解锁，本轮对话内持续可用 | 偶尔用到的工具或 MCP 扩展 |
| **彻底屏蔽** | 本角色下彻底不可见、不可调用 | 当前角色完全不需要的工具 |

### 3. 全图形化面板

打开 **设置 → 工具治理**，无需手改任何配置文件：

- **初始化向导**：根据你的历史使用频率自动推荐常驻与按需清单，可一键应用或跳过。
- **策略与文案配置**：「工具列表」「精简描述」「按需目录」三个子页采用统一的单行搜索栏与按分组折叠视图——均支持按工具名、分组名或文案内容即时搜索与状态筛选，点开任意行即可就地编辑；「精简描述」与「按需目录」共用同一套起草模型与**生成语言**设置（默认「跟随原文」，也可指定英文或中文），均支持「批量 AI 起草」，且「按需目录」支持为单个分组单独重起草导语，所有改动实时预览并并列展示估算 Token，点「保存」才生效。
- **数据统计**：横向对比各角色的模式、常驻工具数与净节省比例，查看占用 Top 10 工具；常驻工具偏多时会给出温和提醒。
- **跟随界面语言**：面板支持中文与英文，跟随 DSH 的「语言」设置自动切换；未安装语言服务的环境照常显示中文。
- **窄窗口与键盘可用**：设置窗口调窄时工具栏自动换行、列表改为两行布局，字符数等关键数字不会被隐藏；页签、折叠行与「更多」菜单都可用键盘操作。

### 4. 安全与兼容

- **缓存友好，但不承诺零影响**：目录文本开场即固定、静态提示段撤回后不恢复、工具在会话内只增不减，这些措施保住了系统提示前缀。需要说明的是：AI 解锁新工具时，工具定义会按名称顺序插入工具清单，插入点之后的缓存前缀需重算——这是 DSH 当前的工具清单排序机制决定的，代价与解锁时的对话长度成正比。想进一步降低开销，可在支持「延迟加载工具」的路由上启用 DSH 原生机制，详见 [docs/product-specs/deferred-tool-loading-investigation.md](docs/product-specs/deferred-tool-loading-investigation.md)。
- **出错兜底**：配置文件损坏时自动退回安全状态，绝不覆写原文件，不影响 DSH 正常启动。
- **双模式兼容**：同时支持普通工具调用（native）与代码执行调用（PTC）；子代理默认仅对继承上下文的分叉子代理生效，也可按需切为全部子代理。
- **零负担**：零外部依赖、零编译步骤，不改动 DSH 原程序。

---

## 安装、升级与卸载

以下操作均只需 `dsh` 命令，无需安装 `gh` 或手动下载压缩包：

```bash
# 方式一：安装正式版安装包（推荐，速度快、版本固定）
dsh plugin --profile web add https://github.com/vviLab/dsh-tool-governance/releases/download/v2.5.2/dsh-tool-governance-2.5.2.tgz

# 方式二：从 GitHub 版本标签安装
dsh plugin --profile web add github:vviLab/dsh-tool-governance#v2.5.2

# 升级：将上方版本号替换为 Releases 页最新版，直接再次执行 add 覆盖即可
# 卸载：移除插件挂载，重启 DSH 后恢复原状
dsh plugin --profile web remove dsh-tool-governance
```

查看历史版本请访问 [Releases 页面](https://github.com/vviLab/dsh-tool-governance/releases)；隔离试装与彻底清理步骤见 [docs/install-and-rollback.md](docs/install-and-rollback.md)。

---

## 使用须知

- **PTC 角色不支持「仅保留预设自带」**：界面会自动禁止选择；若手动写入配置文件，运行时会安全回退为不裁剪并提示。
- **旧对话不会中途收回已展开工具**：为保护 Prompt Cache，修改规则后正在进行的旧对话不会卸载已带上的按需工具；新规则在新建对话或重启 DSH 后完整生效。
- **设置页展示的是规则配置，不是实时会话状态**：某条对话里已解锁哪些工具以该对话记录为准；失效工具或已删除角色可通过顶部「清理失效」按钮一键清理。
- **极少数第三方 MCP 工具**：若名称被系统改写或截断，其附加说明文字可能有少量残留。
- **第三方自管工具不会被真正折叠或屏蔽**：Claude Code 等预设会在 Agent 层自行改写工具说明，治理会保留预设原文并跳过精简与折叠，设置页以「预设自管」标注；对这些工具配置「按需披露」或「彻底屏蔽」不会实际生效。
- **历史使用频率统计仅读取默认 JSONL 会话日志**：如果在 DSH `0.3.x` 中手动切换了实验性的 SQLite 会话存储，初始化向导与统计脚本暂不会计入 SQLite 中的新会话，日常工具治理本身不受影响。

---

## 相关文档

- [CHANGELOG.md](CHANGELOG.md) — 各版本面向使用者的更新日志
- [docs/install-and-rollback.md](docs/install-and-rollback.md) — 隔离环境试装、验证与完整回退
- [docs/design.md](docs/design.md) — 架构设计、native/PTC 机制、缓存保护与排障
- [docs/spec.md](docs/spec.md) — v1.0.0 产品与技术规格
- [docs/product-specs/v2.0-sparse-model-performance.md](docs/product-specs/v2.0-sparse-model-performance.md) — v2.0.0 稀疏模型性能治理规格
- [docs/product-specs/v2.5-draft-language-option.md](docs/product-specs/v2.5-draft-language-option.md) — v2.5.0 AI 生成语言选项与双语目录框架规格
- [docs/product-specs/v2.1-slim-resident-tools.md](docs/product-specs/v2.1-slim-resident-tools.md) — v2.1.0 精简常驻工具定义规格
- [docs/product-specs/agent-preset-compatibility.md](docs/product-specs/agent-preset-compatibility.md) — 第三方自管预设兼容规格与验收状态
- [docs/product-specs/deferred-tool-loading-investigation.md](docs/product-specs/deferred-tool-loading-investigation.md) — 缓存断点根因、原生延迟加载机制与 provider 支持差异调研
- [docs/ui-demo/unified-three-views-final-demo.html](docs/ui-demo/unified-three-views-final-demo.html) — 三视图统一与搜索工具最终版交互原型（浏览器直接打开）
- [docs/ui-demo/settings-panel-demo.html](docs/ui-demo/settings-panel-demo.html) — 设置页完整架构与统计视图交互原型（浏览器直接打开）
- [AGENTS.md](AGENTS.md) / [CONTRIBUTING.md](CONTRIBUTING.md) — 开发边界、本地安装与发布流程
- [docs/exec-plans/completed/](docs/exec-plans/completed/) / [docs/handoffs/](docs/handoffs/) — 验收归档与交接记录

## 贡献与反馈

- 问题与建议请提交 [Issues](https://github.com/vviLab/dsh-tool-governance/issues)。
- 提交 Pull Request 前请运行 `npm test`，并遵循 [AGENTS.md](AGENTS.md) 中的零依赖、零构建约定。

## License

[MIT](LICENSE)
