# dsh-tool-governance

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![release](https://github.com/vviLab/dsh-tool-governance/actions/workflows/release.yml/badge.svg)](https://github.com/vviLab/dsh-tool-governance/actions/workflows/release.yml)
![node](https://img.shields.io/badge/node-%3E%3D22.15.0-brightgreen)
![dsh](https://img.shields.io/badge/dsh-%3E%3D0.2.3--alpha.3%20%3C0.3.0-blue)

DeepSeek Harness（DSH）的「工具精简与按需加载」插件。

当你在 DSH 里装了很多插件和外部工具（如 MCP 服务）时，AI 每次开口前都得先把所有工具的详细说明书读一遍——不仅挤占对话空间、增加无谓消耗，还会让稀疏或轻量模型在几十上百个无关工具里「挑花眼」，影响选工具与推理表现。这个插件会把平时很少用到的工具先「收进一份轻巧的目录」，等 AI 真需要时再按需精准展开；全程不破坏对话缓存，还支持为不同的 AI 角色（预设 / Preset）分别设置不同的精简方案。

如果你在 DSH 中装了不少扩展工具，希望**AI 选工具更准、对话更轻快、额度更省**，同时又能按角色灵活控制哪些工具可用，这个插件就是为你准备的。

## 目录

- [快速开始](#快速开始)
- [它解决什么问题](#它解决什么问题)
- [功能特性](#功能特性)
- [安装、升级与卸载](#安装升级与卸载)
- [怎么使用](#怎么使用)
- [已知限制](#已知限制)
- [相关文档](#相关文档)
- [贡献与反馈](#贡献与反馈)
- [License](#license)

## 快速开始

只需要 `dsh` 命令，不需要额外安装 GitHub CLI（`gh`）或手动下载压缩包：

```bash
# 1. 一键安装当前最新正式版（v2.1.1）
# 默认网页版使用 web；如果你使用的是其他配置环境，请把 web 换成对应的 profile 名称
dsh plugin --profile web add https://github.com/vviLab/dsh-tool-governance/releases/download/v2.1.1/dsh-tool-governance-2.1.1.tgz

# 2. （可选）确认是否安装成功：输出里能看到 id: tool-governance 即表示已就绪
dsh --profile web --dump-config
```

安装完成后，**重启 DSH**，在网页界面打开 **设置 → 工具治理**，跟着 3 步新手引导确认推荐方案并保存即可。

> **放心试用**：在你主动点「保存」之前，插件处于待命状态，不会隐藏或改动任何工具。
>
> 当前命令对应最新正式版 `v2.1.1`；后续若有新版本，可在 [Releases 页面](https://github.com/vviLab/dsh-tool-governance/releases) 查看版本号并替换链接。更多安装方式见 [安装、升级与卸载](#安装升级与卸载)，开发者本地源码安装见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 它解决什么问题

- **工具越多，AI 越容易挑花眼，开场负担也越重**：你在 DSH 中装的插件和外部工具越多，每次对话开场带给 AI 的「工具说明书」就越厚。哪怕这次只是简单聊两句，PDF 解析、定时任务、后台管理这类很少用到的工具说明也会照单全收，不仅持续挤占对话记忆空间，还会干扰稀疏或轻量模型判断该用哪个工具；就连原本想保持轻量的极简角色（如 `minimal`），默认也会背上全部工具。
- **为什么不能每轮临时删减**：如果每一轮对话都按当下话题临时增删工具，就像每次说话前都重新排版说明书，会导致 AI 之前记住的对话缓存（Prompt Cache）频繁失效，反而变慢、变贵。
- **本插件的做法**：在对话一开始就固定一份轻巧的「工具目录」（冷门工具只保留名字和一句话简介），常用工具随时待命，冷门工具先收起来，等 AI 真的用到时再优先按名称精准展开。这样既减少无关工具干扰、提升选工具准确度，又大幅减负并保护缓存命中率，而且完全不改动 DSH 原程序。

### 实测效果

在真实网页版日常使用环境（`web` profile）中，对开启前后的真实对话首轮请求做了对比测量：

| 对比项 | 开启前 | 开启精简后 | 变化 |
| --- | --- | --- | --- |
| 开场带给 AI 的工具数 | 60 个 | 25 个（含 1 个按需加载工具） | 减少 35 个 |
| 工具说明书总字数 | 60,529 字符 | 19,327 字符 | 减少 68.1% |
| 轻巧目录占用的字数 | 0 字符 | 3,269 字符 | 增加 3,269 字符 |
| **工具说明净占用** | **60,529 字符** | **22,596 字符** | **净省 37,933 字符（62.7%）** |
| 首轮总输入 / 缓存命中 | 28,010 / 0 tokens | 7,249 + 10,240 缓存 tokens | 需重新计算的部分明显下降 |

> 数据取自本机两次真实历史对话（`session-f5bb555c`、`session-edf3c297`）的首轮请求，不包含后续聊天的自然增长。你装的工具越多，省下的空间越大——在未精简的重度环境中，工具数量曾达到 131 个、说明书体积达到 150,006 字符。

## 功能特性

### 三种模式，每个角色单独选

DSH 里的每个 AI 角色（Agent Preset）都可以独立选择一种模式，互不影响；未设置时默认「不干预」。

| 模式 | 效果说明 | 适用范围 |
| --- | --- | --- |
| **直通**（`passthrough`） | 保持原样，不隐藏任何工具 | 所有角色 |
| **治理**（`governance`） | 把工具分成「常驻 / 精简 / 按需 / 禁用」四档：高频但原说明过长的工具可直接在列表或分组头点选「精简」，再一键前往「精简描述」批量手写或 AI 起草简版说明（参数定义 100% 不动）并保存生效；冷门工具设为「按需」留在目录里按需展开，展开后在当前对话内一直可用 | 所有角色 |
| **仅保留预设自带**（`preset-only`） | 只保留该角色原本自带的工具和你手动放行的白名单工具，其余扩展工具全部关闭 | 仅普通模式角色（以代码执行方式调用工具的 PTC 角色不支持，界面会自动禁止选择） |

### 其他亮点

- **省空间也不伤缓存**：工具目录在对话开始时就固定下来，对话中途只增不减，不破坏对话缓存（Prompt Cache）。
- **默认零改动，出错也安全**：装好后在保存方案前不会动任何工具；万一配置文件意外损坏，会自动安全兜底（启动时按默认不干预运行，运行中则保持已生效规则不变），不会覆写你的原文件，也不会让 DSH 无法使用。
- **全图形化操作，实时看数量与省空间**：内置 3 步新手向导，优先根据你的历史使用频率自动推荐哪些工具常驻、哪些按需折叠（历史样本不足时自动保守回退）；页面会同时显示「常驻工具数」和预计省下的字数，在按需模式下常驻工具超过 20 个时会给出温和提醒（不阻断保存），确认后再保存，不满意随时放弃。
- **轻量无负担**：零外部依赖、零编译步骤，不改动 DSH 本体程序，随时可以一键卸载。
- **同时兼容两种调用模式**：无论是直接调用工具的普通角色（native），还是通过代码统一调用工具的高级角色（PTC），都能正常生效。

## 安装、升级与卸载

### 环境要求

- Node.js `>= 22.15.0`
- DeepSeek Harness（DSH）`>= 0.2.3-alpha.3 < 0.3.0`

### 两种安装方式（均只需 `dsh` 命令）

| 方式 | 适合人群 | 说明 |
| --- | --- | --- |
| **正式版安装包（推荐）** | 绝大多数用户 | 直接拉取打包好的正式版，速度最快、版本固定 |
| **GitHub 版本标签** | 习惯从源码标签安装的用户 | 按版本标签从 GitHub 直接拉取，同样无需手动下载 |

**方式一：安装正式版安装包（推荐，当前最新 `v2.1.1`）**

```bash
dsh plugin --profile web add https://github.com/vviLab/dsh-tool-governance/releases/download/v2.1.1/dsh-tool-governance-2.1.1.tgz
```

**方式二：从 GitHub 版本标签安装**

```bash
dsh plugin --profile web add github:vviLab/dsh-tool-governance#v2.1.1
```

> 如需在本地开发或用隔离环境试装，请参阅 [CONTRIBUTING.md](CONTRIBUTING.md) 与 [docs/install-and-rollback.md](docs/install-and-rollback.md)。

### 确认生效

```bash
dsh --profile web --dump-config   # 输出中应包含 id: tool-governance
```

然后重启对应的 DSH 实例，打开网页设置即可看到 **工具治理** 入口。

### 升级与卸载

```bash
# 升级：将下方 2.1.1 替换为 Releases 页的新版本号，再执行一次 add 即可覆盖升级，不需要先卸载
dsh plugin --profile web add https://github.com/vviLab/dsh-tool-governance/releases/download/v2.1.1/dsh-tool-governance-2.1.1.tgz

# 卸载：移除插件及其配置挂载
dsh plugin --profile web remove dsh-tool-governance
```

卸载后重启 DSH 即可恢复原状。如需彻底清理历史配置文件或在隔离环境中试装，见 [docs/install-and-rollback.md](docs/install-and-rollback.md)。

## 怎么使用

所有设置都在网页的 **设置 → 工具治理** 页面里点选完成，**完全不需要手改配置文件**：

1. **初始化向导**：第一次打开时，插件会帮你盘点当前装了哪些工具、平时哪些用得多，按角色给出一套保守的推荐方案。你可以直接确认生效，也可以先跳过（所有角色保持原样）。
2. **策略配置**：选定一个角色后，可以切换它的模式，把各个工具分别设为「常驻」「按需」或「禁用」，也可以按功能分组一键批量调整；在「目录摘要」子页里，还能预览和微调目录里给 AI 看的简介文字。
3. **数据统计**：一眼对比各个角色目前的模式、常驻工具数、工具占用字数和净节省比例（已扣除目录本身的字数），点进单个角色还能看到占用最大的前 10 个工具。

所有改动都会先在页面里实时预览节省效果，点击保存才会真正生效，随时可以放弃修改。如果对话中会用到「子代理」，默认只对继承当前上下文的分叉子代理应用同一套精简方案（以保护缓存），你也可以按需改成对所有子代理生效。

## 已知限制

- **部分高级角色不支持「仅保留预设自带」模式**：以代码方式调用工具的角色（PTC 模式）目前无法区分哪些工具是角色自带的，因此界面会禁止选择该模式；若手动在配置文件里强行写入，运行时会自动回退为不裁剪，并在页面给出提示。
- **少数第三方工具的说明文字可能无法完全折叠**：对于部分通过 MCP 接入、名称被系统改写或截断的工具，插件会尽力清理它的附加说明，但个别情况下可能有少量残留。
- **设置页只反映「当前配置」，不代表某条具体对话的实时状态**：设置页里的「豁免」「自管」等标签表示的是规则配置本身；某一条正在聊的对话里 AI 已经展开了哪些工具，请以那条对话里的实际记录为准。如果之前配置过的工具或角色被删掉了，顶部会出现「清理失效（N）」按钮方便一键清理。
- **修改规则后，正在进行中的旧对话不会中途收回已展开的工具**：为了不破坏对话缓存，旧对话里已经带上的「按需」工具不会中途撤回；如果你刚把某个「常驻」工具改成了「按需」，它会在下一轮生效。想让新规则立刻完整生效，新建一个对话或重启 DSH 即可。

## 相关文档

面向进阶用户与开发者：

- [docs/install-and-rollback.md](docs/install-and-rollback.md)：隔离环境试装、验证与完整回退步骤
- [docs/design.md](docs/design.md)：内部架构、普通 / PTC 双模式原理、缓存保护与排障指南
- [docs/spec.md](docs/spec.md)：v1.0.0 产品与技术规格说明
- [docs/product-specs/v2.1-slim-resident-tools.md](docs/product-specs/v2.1-slim-resident-tools.md)：v2.1.0 精简常驻工具定义（四态渐进式披露）独立规格
- [docs/product-specs/v2.0-sparse-model-performance.md](docs/product-specs/v2.0-sparse-model-performance.md)：v2.0.0 稀疏模型性能治理与质量可观测独立规格
- [docs/ui-demo/settings-panel-demo.html](docs/ui-demo/settings-panel-demo.html)：可直接在浏览器打开的设置界面交互原型（支持浅色 / 深色主题切换）
- [AGENTS.md](AGENTS.md)：项目开发边界、工程禁区与实测命令
- [CONTRIBUTING.md](CONTRIBUTING.md)：本地开发命令、目录结构、运行期文件说明与发布流程
- [docs/exec-plans/completed/](docs/exec-plans/completed/) 与 [docs/handoffs/](docs/handoffs/)：各版本验收记录与跨会话交接文档

## 贡献与反馈

- 遇到问题或有功能建议：欢迎提交 [Issues](https://github.com/vviLab/dsh-tool-governance/issues)
- 参与代码贡献：请提交 Pull Request，提交前请运行 `npm test` 并保持零运行时依赖与零构建约定；涉及插件加载与工具裁剪的改动请先阅读 [AGENTS.md](AGENTS.md)。

## License

[MIT](LICENSE)
