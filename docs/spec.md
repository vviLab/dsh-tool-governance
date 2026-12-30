# dsh-tool-governance 产品与技术规格说明书

> **一句话定位**：定义 `dsh-tool-governance` v1.0.0 的目标边界、核心能力规格、接口与配置契约、Web UI 交互规范及完整验收条件（A01–A12）。
>
> **版本与证据口径**：v1.0.0 首版规格（2026-12-05），同日按独立审核报告 v2.0 修正缺陷后复核；2026-12-06 增量修正面板状态列与恢复语义（`pinned` / `loaded` 拆分，见 `docs/exec-plans/completed/2026-12-06-panel-loaded-semantics.md`），并迁移会话事件读取至 `evaluateState()` / `readEvents()`（见 `docs/exec-plans/completed/2026-12-06-session-event-api-migration.md`）；2026-12-07 新增 v2.0.0 稀疏模型性能治理与质量可观测独立专题规格（见 `docs/product-specs/v2.0-sparse-model-performance.md`）与 v2.1.0 精简常驻工具定义独立专题规格（见 `docs/product-specs/v2.1-slim-resident-tools.md`）；2026-12-08 完成第三方自管预设兼容修复落地（见 `docs/product-specs/agent-preset-compatibility.md`），同日完成 v2.4.0 设置页 UI 审核 31 项修复（见 `docs/handoffs/2026-12-08-ui-review-fixes.md`），后者改变 §2.5 的界面规格但不改变 v1.0.0 验收范围；2026-12-09 新增 v2.5.0 AI 生成语言选项与主导语言双语目录框架规格（见 `docs/product-specs/v2.5-draft-language-option.md`）并将常驻原因说明改为悬停即时浮窗；2026-12-10 完成目录与 `tg_load_tools` 提示词正交去重、双语退订与调用卡片标题及零折叠空挂抑制；2026-12-15 完成全站估算 tokens 统一口径、fixed 浮层提示与使用率并集口径修复，以及多 Agent 热重载防僵尸卸载与 `tg_load_tools` 解锁后真实可见性校验修复（见 `docs/handoffs/2026-12-15-hmr-zombie-teardown-and-loader-verify.md`）；同日统一策略页与统计页的节省口径为「净节省 / 含目录」双数（见 `docs/handoffs/2026-12-15-unified-saving-metric.md`）；2026-12-16 补齐未保存摘要/簇导语触发的目录待保存标记、摘要草稿跨主标签切换保留与初始化向导顶部待保存提示；首轮独立 Review 后补上向导顶部对摘要未保存的识别，并将摘要脏标记限定在当前草稿模式为治理时参与展示与跨预设聚合（见 `docs/handoffs/2026-12-16-catalog-stale-gaps.md`）；2026-12-17 新增策略页与「仅自带工具」视图的工具列表单行摘要及完整摘要/原描述悬停浮窗、`/state` 返回 `summaries.entries`、搜索覆盖摘要与原描述，并将 `governance` 规格由三态补全为四态（含 `slim`，见 `docs/handoffs/2026-12-17-tool-list-summaries-v2.6.md`）；2026-12-27 发布 v3.2.0，适配 DSH 0.4（支持范围放宽至 `<0.5.0`，会话解锁状态优先经 `ctx.sessionData` 注册与 `getState` 读取，AI 起草接入 `auxiliaryModel` 插槽，见 [docs/handoffs/2026-12-27-dsh04-compat-and-aux-model.md](handoffs/2026-12-27-dsh04-compat-and-aux-model.md)）；2026-12-28 发布 v3.2.1，AI 起草接入宿主辅助模型的 `configure()` 推理控制并修正安装命令中的 tarball 文件名（见 [docs/handoffs/2026-12-28-v3.2.1-closeout.md](handoffs/2026-12-28-v3.2.1-closeout.md)）；2026-12-28 发布 v3.3.0，新增「工具治理文案起草」独立 DSH 设置页并实机验证官方 `bindSlot` 与真实模型请求（见 [docs/handoffs/2026-12-28-v3.3.0-independent-settings-row.md](handoffs/2026-12-28-v3.3.0-independent-settings-row.md)）；2026-12-28 发布 v3.3.1，修复保存固定起草路线时 DSH 插件页缺少「工具治理文案起草」入口的问题（设置行启动即声明任务，见 [docs/handoffs/2026-12-28-v3.3.1-saved-route-settings-page.md](handoffs/2026-12-28-v3.3.1-saved-route-settings-page.md)）；2026-12-30 本地完成 v3.4.0 独立审计全量修复（D1 已提交会话冻结、Host 运行时拆分为 `src/runtime/*` 与 `src/core/fs-store.js`、写盘串行加锁与损坏文件 `409`、AI 起草并发限流/断连中止、zstd 帧流式扫描与截断识别、面板 StrictMode 与无障碍修复及全量回归测试补齐，见 [docs/handoffs/2026-12-30-v3.4.0-audit-remediation.md](handoffs/2026-12-30-v3.4.0-audit-remediation.md)）。所有条款均与本仓库当前源码（`src/`）及 446 条自动化测试（`tests/*.test.mjs`，`npm test` 实测）一一对齐，已去除本地私有环境与过程流水信息。

## 1. 目标与边界

本插件面向 DeepSeek Harness（DSH）多工具环境，通过按 Preset 隔离的 opt-in 工具治理机制，兼顾「降低无关工具噪声以提升稀疏/轻量模型工具选择与推理表现」与「在不破坏 Prompt Cache 前缀的前提下降低每轮请求的工具定义上下文体积」双目标（v2.0.0 增量规格见 [docs/product-specs/v2.0-sparse-model-performance.md](product-specs/v2.0-sparse-model-performance.md)，v2.1.0 精简常驻四态规格见 [docs/product-specs/v2.1-slim-resident-tools.md](product-specs/v2.1-slim-resident-tools.md)）。

- **核心范围**：
  - 按 Agent Preset 分别配置 `passthrough`（直通）、`governance`（四态：完整常驻 / 精简常驻 / 按需披露 / 彻底屏蔽）与 `preset-only`（仅保留预设自带工具及白名单）[src/core/config.js#L17]。
  - 通过 `agent.ctx.tools.restrict({ deny })` 统一覆盖 native（工具数组）与 PTC（程序绑定及 `tools:sdk` 段）两种模式 [src/core/policy.js#L77-L137]。
  - 提供零构建 Web 设置页（3 步初始化向导、单行紧凑配置栏、四态工具表、精简描述与按需目录编辑、数据统计视图；中英双语、按面板宽度适配窄屏、键盘可达）[src/client.js]。
  - 提供静态分簇目录、`tg_load_tools` 增强型装载器、子代理分级治理与会话恢复/分支重放能力 [src/core/loader-tool.js#L64-L163] [src/core/sessions.js#L231-L321]。
- **非目标**：
  - 不修改 DSH 上游包源码。
  - 不接管上下文压缩链路（与 `billion-context` 等压缩插件相互独立）。
  - 不向运行时引入独立 `node_modules` 依赖。

**规格结论**：未初始化或配置损坏时一律保持零干预直通，仅在用户显式保存策略后施加裁剪，确保安装风险可控。

## 2. 核心功能规格

插件能力划分为作用域隔离、静态目录与摘要、装载器契约、子代理与恢复、Web UI 面板及配置持久化六大模块。

### 2.1 Preset 作用域与四态裁剪

- **四态定义**：`governance` 模式下每个工具可选 `resident`（完整常驻，默认不写盘）、`slim`（精简常驻，保留完整参数 JSON Schema，仅顶层描述改用手写或 AI 起草的精简文案，原文变更按 SHA-256 指纹自动回退，详见 `docs/product-specs/v2.1-slim-resident-tools.md`）、`deferred`（初始折叠、进静态目录、可经 `tg_load_tools` 解锁）与 `disabled`（永久 `deny`、不进目录、拒绝解锁）[src/core/config.js#L20]。
- **保留与豁免规则**：`run_code` 与 `tg_load_tools` 永不进入 `deny` 集合（`src/core/config.js`）；Agent 自有层注册的工具（Agent 可见、但全局视图与预设作用域均不提供）天然豁免于 `restrict()`：对其配置的 `deferred` / `disabled` 不会进入 `deny`、按需目录与禁用计数，面板按实际生效的 `resident` 状态展示并标为「豁免」（`src/core/policy.js`、`src/runtime/agent-governor.js`）；上游自管工具在 `deferred` / `slim` 态下自动退让，仅在显式设为 `disabled` 时施加本层 `deny`。Preset 级「自管」判定仅汇总完整预设作用域差集与受治理**主会话 Agent** 的 `upstreamHidden` 交集，不纳入子代理（避免子代理自身 `toolFilter` 裁剪把主会话正常工具误标为「自管」），且与工具是否已配置为 `deferred` 无关（`src/runtime/snapshot.js`）。
- **`preset-only` 隔离**：计算全局工具减去 `presetOwn ∪ keep ∪ keepPrefixes ∪ 自有层豁免` 的差集施加 `deny`，不注册 `tg_load_tools`；上游自管工具与普通全局工具同属差集，面板「屏蔽」计数包含它们 [src/core/policy.js#L117-L137]。PTC 等不可枚举预设无法枚举自带绑定，面板禁止选择该模式；若手工把文件写成 `preset-only`，运行期降级为不裁剪并在 `/state` 的 `warnings` 中告警。
- **第三方自管预设边界**：在 `agent.ctx` 重注册同名工具的预设（如 `claude-code`）会让这些工具落入 Agent 自有层；治理对其配置的 `deferred` / `disabled` 只保留配置值，实际仍常驻，面板按「预设自管」展示、悬停即时浮窗提示「预设自管，实际常驻」并禁用编辑，`slim` 通过能力表预置与后置调度自动让权，动态检测亦兜底未知预设的同名覆写（详见 `docs/product-specs/agent-preset-compatibility.md`）。提示词自管预设（如 `liangshen`）在 `system-prompt/assemble` 后回读 `tool-governance:catalog` 段，缺失时告警且其同类加载器受防死锁保护保持常驻。

### 2.2 静态分簇目录、摘要挡位与缓存保护

- **内置分簇与导语**：内置 11 个工具簇（`src/core/clusters.js`），内置簇与自动归簇默认导语均为空、按需由用户填写或 AI 起草，且按需目录中仅含 1 个工具的簇不渲染/不注入导语；目录头声明优先按 `names` 精准加载、仅确需同簇多个配套工具时传 `clusters` 的选用策略（单批 20 项上限与整簇豁免配额在 `tg_load_tools` 参数 schema 声明），控制面文案统一输出英文（`src/core/policy.js`、`src/core/loader-tool.js`）。
- **三级摘要回退**：按「本地覆盖表（`tool-governance-summaries.json`）→ 出厂摘要表（`src/data/summaries.json`，前缀校验）→ 边界感知截断（`summarize()`，≤ 120 码点）」解析 [src/core/policy.js#L240-L293]。
- **会话内冻结**：`attachAgent` 时快照摘要与簇导语表，运行中修改摘要仅对新会话生效，不重写当前会话目录段（`src/runtime/agent-governor.js`）。
- **模型联合起草**：支持 `compact`（中 14 / 英 28）/ `standard`（中 30 / 英 60）/ `detailed`（中 90 / 英 120）三挡长度控制（`src/core/summaries.js`），按簇分组起草并仅为多工具按需簇可选回填候选簇导语（≤ 80 码点），透传前端未保存簇导语草稿并支持单行重起草附带同簇只读兄弟上下文；推理模型返回空正文时自动以 `reasoningEffort: off` 重试一次。精简常驻描述起草留约 85% 安全余量、超限自动定向压缩重试 1 次且不静默硬截断。起草模型来源按「面板保存 → 插件配置 → DSH 0.4 辅助模型 → Profile 默认模型」解析，辅助模型不可用时自动回退 Profile 默认；普通起草尝试经宿主 `llm.prepareCall()` 应用辅助模型的 `configure()` 推理策略，空正文 `off` 重试绕过该控制，旧宿主回退 `llm.stream()`（`src/runtime/drafting.js`、`src/core/aux-model.js`）。DSH 0.4 起，`cordis.patch.yml` 插入的 `auxiliary-model-tool-governance-draft` 行（加载本包 `./aux-slot`）为该任务提供独立插件设置页，可分别选择模型（跟随辅助模型、跟随主模型或固定路由）与推理档位；行偏好实时读取自 `model` / `reasoningEffort` 配置字段，`@deepseek-ai/schemastery` 为可选 peer，缺失时设置字段降级但任务仍按默认策略起草。设置行启动即声明 `tool-governance-draft` 任务（与主插件 `bindSlot` / service 回退描述符一致），因此面板保存固定路线或插件配置模型而跳过辅助解析时，DSH 插件页仍会列出任务设置入口；面板路线仍优先，使用任务设置页需先在面板重置路线。

### 2.3 `tg_load_tools` 装载器与静态段撤回

- **展开与按需挂载契约**：仅当当前 Preset 存在可加载的折叠工具（或同会话内已进入模型步/恢复过历史装载）时挂载 `tg_load_tools`，零折叠工具时不空挂注册；一旦 `tg_load_tools` 在当前会话已提交（`loaderCommittedInSession === true`），会话中途即使策略切至直通或移除全部折叠工具也不卸载/重注册，改为调用时拒绝并由新会话生效。`names` 单批上限 `MAX_LOAD_BATCH = 20`，`clusters` 单批上限 `MAX_CLUSTER_BATCH = 20`（整簇展开的工具数豁免 20 项上限），单项名称/簇标识长度上限 `MAX_NAME_LENGTH = 128`（超长项以 `reason: 'invalid'` 拒绝，不进入相似名扫描）；合法项部分成功装载，未知项附带最多 3 条相似名建议 `suggestions`，全成功时 `available: []`（`src/core/policy.js`）。当宿主可校验实时可见集（原生视图或暴露 `tools.visible()` 的 PTC 宿主）时，`tg_load_tools` 在重新施加掩码后校验目标是否真正进入 Agent 可见视图：被外部 `restrict()` 隐藏或上游撤回的目标会从 `loaded` 回滚、升级为 `upstreamHidden` 并以 `reason: 'failed'` 拒绝（支持同批其余可见项部分成功）；此前已解锁但后续不再暴露的工具亦以 `reason: 'failed'` 拒绝，不再谎报 `alreadyLoaded`（`createLoaderTool()` / `expandLoadRequest()` / `readLiveVisible()`）。
- **静态段撤回与解锁投递**：分组任一成员落入 `disabled ∪ deferred`，或工具定义的 `guidance.section` 指向被折叠工具的共享段（支持多个工具共享同一段名 `Map<string, Set<string>>`），即以空文本撤回对应 `tool:*`（含 `tool:schedule`）与 MCP 服务器段 `mcp:<server>:tools` 静态段；原文指南在施加 `deny` 之前直接从工具定义捕获（宿主对已拒绝的工具返回空 `guidance`，不能在撤段后再取）。在支持历史系统提示更新（`systemPromptUpdate === 'in-history'`）的路由上，解锁后将对应段加入 `releasedSections` 由下一次 `system-prompt/assemble` 放行并走历史消息追加；在 `leading-only` 或未知路由下不恢复原段，改为同会话首次解锁随 `tool_result.guidance` 一次性带回，掩码施加失败时回滚并不标记已投递（`src/core/loader-tool.js`、`src/runtime/agent-governor.js`）。

### 2.4 子代理分级与会话恢复

- **子代理范围**：`governance` 支持 `fork-only`（默认，覆盖主会话与 `isSeeded === true` 的分叉子代理）与 `all`（覆盖全部子代理）[src/core/config.js#L22-L23] [src/core/policy.js#L57-L76]；旧配置 `"skip"` 读盘时自动迁移回落至 `fork-only` 并输出告警 [src/core/config.js#L100-L106]。
- **恢复与分支重放**：`restoreLoaded()` 在 native 视图下把 `session.requestHeader().tools` 中全部非 `tg_load_tools` 的已声明工具记入 `state.pinned`（钉住，保持暴露但不计入已装载，且随后将事件重放/兜底还原进 `state.loaded` 的工具从 `state.pinned` 剔除，确保恢复后目录与静态段同首轮一致）；已装载集合 `state.loaded` 优先经 `ctx.sessionData.register(LOADED_STATE_DEFINITION)` 注册的状态通过 `session.readonlyView().getState(key)` 读取（DSH 0.4+），旧宿主回退 `session.readonlyView().evaluateState(LOADED_STATE_DEFINITION)`，再依次回退 `await session.readEvents()` → `snapshotEvents()` → `events()`（统一覆盖 `tool/call` 与 `tool/ptc-dispatch` 双通道，兼容部分成功、过滤失败调用，`src/core/sessions.js`、`src/index.js`、`src/runtime/agent-governor.js`）；仅全部事件通道不可读时回退本地状态文件 `tool-governance-state.json`，该文件只记录真实解锁。
- **钉住与已装载的分工（D1 在线会话冻结契约）**：`deny` 同时排除 `loaded ∪ pinned`（即使运行中途将某已暴露工具在策略里收紧为 `deferred`、`disabled` 或切为 `preset-only`，也不对已提交会话撤除可见工具，避免触发 `tool-removal` 缓存基线重建；同时 `deferredForCatalogOf()` 与 `staticDeny` 亦排除 `pinned`，避免中途改写目录、撤回可见工具的 `tool:*` 指南或在已提交直通会话误挂 `tg_load_tools`；策略收紧仅对新建或尚未提交的会话生效）。首次进入真实模型步（`step/start`）或系统提示装配（`system-prompt/assemble`）时，`commitSessionVisibility()` 将当前可见工具（排除 `loaded` 与 `tg_load_tools`）冻结进 `state.pinned`。请求头命中不再冒充解锁，旧会话既不会被误记为已装载，也不会在会话中途被折叠。实现记录见 `docs/exec-plans/completed/2026-12-06-panel-loaded-semantics.md` 与 `docs/handoffs/2026-12-30-v3.4.0-audit-remediation.md`。

### 2.5 Web UI 设置面板与初始化向导

- **冷启动与初始化向导**：`tool-governance.json` 不存在时跳过启动期扫描与预热，设置页默认展示可跳过的 3 步向导（环境盘点 → 按 Preset 保守推荐 → 确认生效），经原子写盘接口单次落盘。向导是带 `role="dialog"` / `aria-modal` / `aria-labelledby` 的模态面，Escape 与「取消并返回」同路径退出（初始化进行中不响应）。
- **常规面板布局**：顶层为「策略配置 / 数据统计」互斥 Tab；策略配置顶部采用单行紧凑配置栏（Preset 下拉 + 治理开关 + 治理方式 + 子代理范围）；二级导航行左侧为「工具列表 / 精简描述 / 按需目录」，右侧内联两行草稿实时统计简报；存在未保存改动时底部浮现悬浮保存条，支持一键放弃改动。
- **仅自带工具视图（v2.5.6）**：「仅自带工具」子视图与「按需披露」共用同一套指标条、工具栏与按簇分组列表——预设自带工具置顶为只读分组（0 个时隐藏），全局工具行内提供「保留 / 屏蔽」二态开关与整簇批量切换，顶部为紧凑「前缀保留」条（显示实时命中数，命中行锁定并标「前缀命中」），工具栏提供「清空额外保留」（不误删前缀规则）。该模式下统计页的「优化诊断建议」卡片会提示该模式没有可调的工具状态，并建议需要精细裁剪时切到「治理」模式。
- **工具列表摘要行（v2.6.0；来源项增强）**：策略配置的「工具列表」与「仅自带工具」子视图中，每个工具名下方渲染一行摘要，来源优先级为「已保存目录覆盖（`/state` 的 `summaries.entries`，去空白后非空）→ 出厂摘要（`row.summary`）→ 原描述空白归一后截断至 90 码点」。摘要行单行省略、最大宽度不超过单元格；悬停或键盘聚焦时由 `body` 级浮窗显示完整摘要，在原描述与摘要不同时追加原描述（截断至 240 码点），并在末尾追加工具来源（「来源：…」）；覆盖摘要以「自定义摘要：」前缀标注，浮窗最大宽 320px、以 `pre-line` 保留换行。工具来源由 `src/core/tool-sources.js` 按「MCP 命名直解析（`MCP: <server>（<层级>）`）→ 进程内 mtime 缓存的已加载插件入口静态扫描（`<plugin>（<层级>）`）→ 运行时作用域层级回退（全局 / 预设自带 / Agent 自有层 / 预设自管 / 上游自管 / 已卸载）」三级生成并随 `/state` 行级 `source` 字段下发。搜索同时匹配工具名、簇名、覆盖后摘要、出厂摘要与原描述回退。摘要行作为可聚焦提示触发器（`tabIndex=0`）加入 Tab 序列并提供 `focus-visible` 焦点环，不属于「静态指标文本」；`/state` 的完整快照返回 `summaries.entries`，未初始化轻量快照不返回该字段（此时列表为空，无需覆盖）。
- **状态列语义**：状态列只渲染配置事实徽标 ——「豁免」（注册在 agent 自有层，不受本插件治理）、「预设自管」（由第三方预设自管，实际常驻）、「自管」（上游自管，由宿主按技能/状态放行，不受按需折叠治理）与「保护」（同类加载器由插件保护常驻，避免折叠后自锁死），其中「豁免」「预设自管」「保护」与对应工具名均挂载悬停/聚焦浮窗说明完整原因。面板是 Preset 级配置面，不提供会话维度信息，因此不显示任何运行态徽标；判断单个会话是否已解锁须以该会话的请求头 / 上下文为准。失效配置（注册表中已不存在的名字）由顶部「清理失效（N）」按钮与计数体现，行级不再标注。
- **界面语言（v2.4.0）**：以中文源码为键、经宿主 `locale` 服务注册中英双语字典；`apply()` 用能力探测读取 `ctx.get('locale')` 而非写入 `inject`，宿主无该服务时面板照常挂载并显示中文。所有标签表必须在渲染时求值——在模块加载期求值会冻结成中文（v2.4.0 曾因此让英文界面的下拉、徽标与预设名停在中文）。
- **窄屏适配（v2.4.0）**：面板根建立 `container-type: inline-size`，按**面板宽度**而非视口宽度分 560px / 440px 两档；窄屏不隐藏关键数字，440px 档整行堆叠且表头收成单行可换行标签带。
- **键盘与无障碍（v2.4.0）**：页签支持 ←/→/Home/End 的 roving tabindex，两层 tablist 均带 `id` / `aria-controls` / `tabIndex` 与对应 `role="tabpanel"`；消息条按语气输出 `role="alert"` / `role="status"`；「更多」菜单打开即聚焦首项、Escape 关闭并归还焦点。估算口径等说明浮窗仅在鼠标悬停或可聚焦控件的 `focus-visible` 时显示；静态指标文本不额外加入 Tab 序列，读屏以可见标签文字为主要信息，`title` 与 `data-tg-tip` 不重复输出同一说明。带 `data-tg-tip` 的说明由挂载到 `body` 的 `position:fixed` 浮层呈现，不因所在滚动/裁剪容器而截断；浮层始终限制在视口内，空间不足时翻转方向；提示可见期间触发元素的 `data-tg-tip` 文案变化会同步更新；触发元素被移除后，在下一次布局或指针事件时隐藏，滚动/缩放不会把零尺寸提示留在视口角落。
- **统计口径（v2.4.0；估算 tokens 统一口径与精简子视图收敛）**：全站工具列表、精简描述、按需目录、数据统计与向导的体积与节省展示统一以估算 tokens 为主口径（`estimateTokens()` 按 ASCII 0.3 / 非 ASCII 0.6 tok/char 对实际序列化定义与文案估算；可见数字省略 `~` 与 `tok` 单位，估算说明与对应字符数通过即时悬浮浮窗 `[data-tg-tip]` 或原生 `title` 呈现，同一元素不得同时具备两者，存在 `data-tg-tip` 时由它接管提示，编辑硬上限校验继续使用字符数）；精简描述子视图仅展示当前策略草稿中选为「精简」的工具（未选时提供空状态跳转，允许暴露字数变短但估算 tokens 反增的负优化）。配置页与统计页共用唯一聚合函数 `presetStats()` 并给出同一组节省值——被屏蔽的上游自管工具计为本层取得的节省，两页不得各自维护第二套聚合；`netSaving` 只按工具定义计，`withCatalogSaving` 再扣除按需披露静态目录文本的估算 tokens，无目录且草稿不需要目录（直通、仅自带工具或无常驻按需工具）时只显示「净节省」一个数。两页统一显示「净节省 X% · 含目录 Y%」，对比表用单列「节省」并以 `X% / Y%` 呈现，策略页治理模式补「· 目录开销」项；目录值始终取已保存的目录文本，`catalogStale` 在草稿的按需集合与已保存集合不一致，或存在未保存的按需目录摘要/簇导语编辑（`draft.catalogDirty`，包含跨主标签切换仍保留的摘要草稿）时为真，数字旁显示「待保存」徽标并提示保存后更新（策略页、单预设页、对比表与顶部最高指标均同）；初始化向导顶部汇总条同样按已保存目录值估算，并在摘要未保存时追加「（待保存）」（含按当前保存策略预填的重进向导）；摘要脏标记仅在当前草稿模式为治理时参与展示与跨预设聚合，切到直通或仅自带工具后不残留，草稿保留在内存中，切回治理解锁时再次显示。已保存目录为空而草稿新增按需工具时「含目录」显示 `—` 并保留「待保存」，避免并列两个相同百分数；混合目录/无目录预设的顶部指标统一以存在任一目录预设判定为「最高含目录节省」，全部无目录时才显示「最高净节省」。估算 Token 预算构成条各分段之和恒等于其分母，目录开销不计入比例条而计入「含目录」数。`preset-only` 下屏蔽集合只由 `presetOnlyBlocked()` 派生一次（`presetOnlyProjection()` 逐行带 `blocked`），计数与统计页徽标共用这份投影；保留的上游自管行进「内置自管」条带，不得只加体积不加项数。工具使用率 = 调用过该工具的采样会话数 ÷ 采样窗口内可见或调用过该工具的会话数；调用本身证明该会话可用该工具，因此使用率不超过 100%，簇内均值与 Top 10 同用此口径并经防御性夹紧；旧数据或异常频率表中的非数值会话计数按 0 处理，不输出 `NaN%`。

- **估算 Token 口径边界（2026-12-15 核实）**：`estimateTokens()` 采用的 0.3 / 0.6 tok/char 近似 DeepSeek 官方[《Token 用量计算》](https://api-docs.deepseek.com/zh-cn/quick_start/token_usage/)的按字符平均换算（英文字符约 0.3、中文字符约 0.6；当前实现按 ASCII / 非 ASCII 区分）；官方同时说明不同模型分词不同，实际用量以模型返回的 `usage` 为准。该估算仅用于界面预算、节省率与相对比较，不作为精确计费或上下文硬上限依据；工具定义按 `name`、`description`、`parameters` 的序列化 JSON 估算，未计入每个工具的特殊 token 与外层包装，JSON 标点、英文键名与短词可能使实际值高于估算；旧数据缺 `tokens` 时界面按字符数 × 0.33 回退，中文可能进一步低估。

**规格结论**：所有 UI 交互均在草稿态实时计算指标，仅在用户显式点击保存或完成向导后通过鉴权 API 原子落盘。

## 3. 验收条件与功能映射

以下 12 项验收条件（A01–A12）覆盖端到端主链路、容错边界与 UI 规范，并与归档功能清单 `docs/exec-plans/completed/feature_list.json` 一一对应。

| 验收编号 | 验收维度 | 判定标准 | 对应功能项 |
| --- | --- | --- | --- |
| A01 | 冷启动与零干预 | 无 `tool-governance.json` 时不扫描、不裁剪、不注册 `tg_load_tools`；`/state` 返回未初始化轻量快照 | F01 |
| A02 | native 四态裁剪 | `governance` 下常驻工具保留、精简工具保留参数并替换顶层描述、按需工具移出请求头并进静态目录、禁用工具永久 `deny` 且拒绝解锁 | F02 |
| A03 | PTC 双模式一致 | PTC 预设下 `tools:sdk` 与程序绑定按 `deny` 差集裁剪，装载后下一步可正常调用 | F03 |
| A04 | `preset-only` 白名单隔离 | 仅保留预设自带工具与 `keep` / `keepPrefixes` 白名单，不注入 `tg_load_tools`；PTC 预设禁止选择该模式，手写配置运行期降级为不裁剪并告警 | F04 |
| A05 | 装载器契约与回滚 | 支持部分成功、相似名建议、全成功 `available: []`、整簇豁免 20 项上限及 `restrict` 失败回滚 | F05 |
| A06 | 缓存保护与静态段回执 | 会话内只增不减、摘要冻结；受遮蔽 `tool:*` 静态段撤回且不恢复，首次解锁随 `guidance` 投递一次 | F06 |
| A07 | 分簇目录与联合起草 | 内置簇与自动簇统一支持留空与覆盖表生效（单工具按需簇省略导语）；`POST /summaries/draft` 按簇分组与三挡长度起草，支持前端导语草稿透传与同簇只读兄弟参考，空正文自动降推理重试 | F07 |
| A08 | 子代理分级治理 | `fork-only` 覆盖分叉子代理并放行独立子代理，`all` 覆盖全部子代理；旧 `"skip"` 自动迁移并告警 | F08 |
| A09 | 会话恢复与分支重放 | native 读请求头、PTC 双通道重放还原已装载集合；DSH 0.4+ 优先读 `sessionData` 折叠状态，旧宿主回退事件读取；全部不可读时安全回退状态文件 | F09 |
| A10 | 配置事务与损坏降级 | 写前生成 `.bak` 并原子重命名；JSON 损坏零干预不覆写；运行期不可读、损坏或 `schemaVersion` 过新时保留已采纳的旧掩码不 fail-open | F10 |
| A11 | Web 面板与初始化向导 | 3 步向导、单行配置栏、上游自管二元、豁免禁用态、按簇摘要编辑、统计视图与深浅主题 token 均无异常 | F11 |
| A12 | 权限校验与可复现安装 | `/api/plugins/tool-governance/*` 无凭据返回 `401`、带凭据返回 `200`；`link:` 安装与卸载均干净可复现 | F12 |

**规格结论**：A01–A12 均已具备对应自动化回归测试（`npm test` 446 条全绿），作为后续增量迭代的最小回归门禁。

**范围说明**：第三方自管预设兼容（`claude-code`、`liangshen` 等）不属于 A01–A12 的 v1.0.0 验收范围；其规格与兼容验证状态见 `docs/product-specs/agent-preset-compatibility.md`。

**缺陷修复登记**：
- A09 原「native 读请求头即记为已装载」会把仅出现在请求头里的工具误记为已装载，并连带点亮面板「已加载」徽标；现已拆分为 `pinned`（保持暴露）与 `loaded`（真实解锁），面板不再显示运行态徽标。实现记录与验收口径见 `docs/exec-plans/completed/2026-12-06-panel-loaded-semantics.md`。
- Preset 级 `upstream` 原对同 Preset 下所有活动 Agent（含子代理）的 `state.upstream` 取并集，导致开启 `subagents: "all"` 时带 `toolFilter` 的子代理会把主会话可见工具（如 `browser_*`）在设为 `deferred` 保存后误标为「自管」，且 Agent 级门控在 `resident` 态下漏报；现已改为在 `state.upstreamHidden` 独立记录观测结果，并经 `presetUpstreamSet()` 仅对受治理主 Agent 取交集。
- 热重载卸载多 Agent 僵尸重挂载与 `tg_load_tools` 虚假成功修复（2026-12-15）：原 `src/index.js` 将 Agent 清理 `ctx.effect` 注册在 `ctx.on('tools/change', onToolsChange)` 之后且缺少 `pluginDisposed` 守卫，Cordis LIFO 逆序销毁多 Agent（如主会话 + 受治理子代理）时触发 `onToolsChange` 把已卸载 Agent 异步重挂载到活着的 `agent.ctx`，导致新旧两套实例掩码/加载器互锁、`tg_load_tools` 返回 `loaded` 后调用报 `UNKNOWN_TOOL`。现已调整卸载 effect 顺序、补齐全路径 `pluginDisposed` / `attachingAgents` 守卫、在 `tg_load_tools` 补齐解锁后可见性实测校验与 `alreadyLoaded` 诚实拒绝，并在宿主提供 `tools.names()` 时以 `scopeKnown` 优先判定延迟工具存活。
- 全面独立审计与独立 Review 闭环修复（2026-12-30，v3.4.0 本地就绪）：累计修复 35 项审计发现 + 6 项独立只读 Review 发现——落地 D1 在线会话冻结契约（`pinned` 同时排除出 `deny`/`deferredForCatalogOf`/`staticDeny`、`commitSessionVisibility()` 跳过 `loaded`、`restoreLoaded()` 钉住全部非装载器请求头工具并剔除 `loaded`、`loaderCommittedInSession` 冻结装载器），将 `src/index.js` 拆分为 `src/core/fs-store.js` 与 6 个 `src/runtime/*` 模块，补齐 `agent/created` Promise 返回、初始化/保存后磁盘损坏 fail-closed、纯值 `warm.scopeMeta`、按桶写锁与损坏配置 `409`（含 `clean-stale`）、`413`/`429` 与断连中止、RFC 8878 zstd 帧截断检测、面板 StrictMode `alive` 复位/部分保存保留策略草稿/非嵌套键盘行，以及假 React 测试运行时修复（446/446 全绿，详见 `docs/handoffs/2026-12-30-v3.4.0-audit-remediation.md`）。

## 4. 排障指引

| 症状 | 机制诱因 | 排查步骤 |
| --- | --- | --- |
| 策略保存后提示成功但运行中会话目录未变 | 会话内目录摘要在 `attachAgent` 时冻结，避免改写系统提示前缀（`src/runtime/agent-governor.js`） | 新建会话验证最新目录；确认无需求更改当前会话的冻结语义 |
| 损坏策略文件导致治理未生效 | `readPolicy()` 在解析失败时降级为空策略且保留原文件（`src/core/config.js`）；初始化或保存成功后的运行期损坏会保持最近一次有效策略不变 | 检查 `/state` 的 `warnings` 与 `config.readable`，修复 JSON 语法后重新保存或从 `.bak` 还原 |
| 面板在深色主题下出现白底白字 | 客户端样式引用了宿主未定义的 CSS 变量 | 运行 `npm test` 验证 `tests/client.test.mjs` 中的宿主主题变量防回归正则断言 |
| 面板状态列看不到某个工具是否已解锁 | 状态列只渲染「豁免」「预设自管」「自管」「保护」配置事实徽标，不显示运行态（`src/client.js`） | 以本会话请求头 / 上下文为准；面板是 Preset 级配置面，不提供会话维度 |
| 把工具从常驻改为按需或禁用后，进行中的已提交会话下一轮仍携带该工具 | D1 在线会话冻结契约：首次 `step/start` 或 `system-prompt/assemble` 时将已可见工具冻结进 `state.pinned`，`governanceSets()` 将 `pinned ∪ loaded` 排除出 `deny`，防止会话中途 `tool-removal` 重置缓存基线（`src/core/policy.js`、`src/runtime/agent-governor.js`） | 属预期保护行为；未提交的新空白会话或新建会话会立即应用收紧后的策略 |
| 配置为「按需」或「屏蔽」的工具仍可见、可直接调用 | 工具由第三方预设注册在 Agent 自有层，`restrict()` 只裁剪继承层（`dsh-tools`） | 面板确认该行是否为「豁免」或「预设自管」；属平台预期，改用直通或等待上游支持 |
| Claude Code 会话中 `bash` 描述变成短中文，后续工具描述退回原生 | 旧版治理 `slim` 先于预设注册同名副本，预设注册循环在 `bash` 处抛错中断 | 升级至 v2.3.0+（已落地能力表让权与调度式后置，详见 `docs/product-specs/agent-preset-compatibility.md`） |
| `tg_load_tools` 报告 `loaded` / `alreadyLoaded` 后调用仍报 `UNKNOWN_TOOL`（或现新版返回 `reason: 'failed'`） | 旧版多 Agent 热重载因 Cordis LIFO 卸载顺序残留僵尸实例致新旧掩码互锁；或存在外部 `restrict({ deny })` / 上游隐藏 | 升级后重启一次 `dsh web` 载入新卸载逻辑；若新版直接返回 `reason: 'failed'`，排查外部插件限制或该工具是否已上游隐藏/卸载 |

## 附录：测试覆盖索引

| 测试文件 | 覆盖范围 |
| --- | --- |
| `tests/fs-store.test.mjs` | 共享配置存储：profile 路径遍历防护、完整原子写入、有界/常规文件读取与 `removeConfigFile` 错误传播 |
| `tests/config.test.mjs` | 策略 Schema 归一化、合法性校验、legacy `"skip"` 迁移、原子写入与损坏降级 |
| `tests/policy.test.mjs` | 四态集合运算、D1 冻结保护、`preset-only` 差集、目录渲染、部分成功展开、相似名建议、静态段撤回与子代理判定 |
| `tests/clusters.test.mjs` | 内置簇归类、名称与空默认导语约束 |
| `tests/summaries.test.mjs` | 码点长度/截断、三挡提示词、摘要与簇导语持久化及损坏降级 |
| `tests/slim.test.mjs` | 精简常驻描述规范化、原文 SHA-256 指纹、上限校验、持久化与起草提示词 |
| `tests/draft.test.mjs` | 起草模型路线、长度挡位与生成语言持久化及回落语义 |
| `tests/aux-model.test.mjs` | DSH 辅助模型插槽：官方 `bindSlot` 优先、并发锁、service 能力回退、服务替换与释放、冲突/失败/中止降级 |
| `tests/aux-slot.test.mjs` | 起草任务独立设置行：启动声明任务、实时偏好读取、缺失服务降级与配置回退 |
| `tests/preset-capabilities.test.mjs` | 第三方预设能力表加载、作用域模块边界匹配、禁用行/循环引用防护与 `slim: deny-all` |
| `tests/tool-sources.test.mjs` | MCP 服务名解析、已加载插件入口与多行 barrel 静态扫描、mtime 缓存与来源优先级 |
| `tests/loader-tool.test.mjs` | `tg_load_tools` 执行回滚、`verifyVisible` 校验与降级、`record`/`collectGuidance` 异常隔离与批次上限 |
| `tests/scan.test.mjs` | `estimateTokens`、工具定义体积序列化、抛错 getter 容错与频次聚合 |
| `tests/sessions.test.mjs` | zstd 帧解码、RFC 8878 帧截断识别、事件解析、native/PTC 双通道装载重放与历史频次扫描 |
| `tests/plugin.test.mjs` | Host 插件完整生命周期、`agent/created` Promise、D1 冻结、写盘并发锁、`409`/`413`/`429`、断连中止、共享 `guidance.section`、鉴权 HTTP API 与大簇豁免 |
| `tests/client.test.mjs` | 客户端模块注册、StrictMode 双挂载、向导、悬浮保存条、非嵌套键盘行、单行配置栏、四态/上游/豁免渲染、工具列表摘要行与浮窗、按簇摘要编辑、统计视图与深色 token 守护 |
| `tests/measure-usage.test.mjs` | 真实会话工具体积、PTC 精简校验、损坏/截断日志拒绝与 CLI 参数解析 |
| `tests/check-doc-counts.test.mjs` | 文档测试条数与客户端字典计数检查（防双重计数、3–4 位数校验与历史豁免） |
| `tests/release-notes.test.mjs` | CHANGELOG 截取（含代码块围栏跳过）、Full Changelog 链接、参数解析与 git log 回退 |
