# dsh-tool-governance 架构与设计文档

> **一句话定位**：说明 `dsh-tool-governance` 在 DeepSeek Harness（DSH）中的分层架构、native/PTC 双模式裁剪机制、Prompt Cache 保护边界（含工具清单插入位置代价与原生 `deferLoading` 机制的可达范围）、`tg_load_tools` 协议契约、会话恢复语义与配置存储规范。
>
> **版本与证据口径**：v1.0.0（2026-12-05），同日按独立审核报告 v2.0 修正缺陷后复核；2026-12-06 增量修正恢复语义（`pinned` / `loaded` 拆分）与面板状态列（见 `docs/exec-plans/completed/2026-12-06-panel-loaded-semantics.md`），并迁移会话事件读取至 `evaluateState()` / `readEvents()`（见 `docs/exec-plans/completed/2026-12-06-session-event-api-migration.md`）；2026-12-07 新增 v2.0.0 稀疏模型性能治理与质量可观测能力（独立专题规格见 [docs/product-specs/v2.0-sparse-model-performance.md](product-specs/v2.0-sparse-model-performance.md)）、v2.1.0 精简常驻工具定义（独立专题规格见 [docs/product-specs/v2.1-slim-resident-tools.md](product-specs/v2.1-slim-resident-tools.md)）与 v2.1.1 子代理自管判定修复；同日完成 PTC 根下治理静默失效修复（接入宿主 `tools.visible()` / `tools.registered()` / `tools.names()` 并补充 PTC 提示语，见 [docs/handoffs/2026-12-07-ptc-governance-fix.md](handoffs/2026-12-07-ptc-governance-fix.md)），并修复同类加载器冲突提示按预设实际可见范围误报、统一设置页中文术语（见 [docs/handoffs/2026-12-07-ui-conflict-scope-and-terms-fix.md](handoffs/2026-12-07-ui-conflict-scope-and-terms-fix.md)）；2026-12-08 完成第三方自管预设（`claude-code`、`liangshen` 等）兼容修复落地（见 [docs/product-specs/agent-preset-compatibility.md](product-specs/agent-preset-compatibility.md)），实现能力表预置让权、`slim` 后置调度、动态同名覆写识别、同类加载器防死锁与目录段丢失检测；2026-12-09 新增 v2.5.0 AI 生成语言选项与主导语言双语目录框架（见 [docs/product-specs/v2.5-draft-language-option.md](product-specs/v2.5-draft-language-option.md)）及热卸载插件缓存清理；2026-12-10 完成目录与 `tg_load_tools` 提示词职责正交去重、退订与调用卡片双语化、零折叠空挂抑制及 `syncAgentSurfaces` 语言/提交态生命周期治理（见 [docs/handoffs/2026-12-10-loader-prompt-dedup-and-lifecycle.md](handoffs/2026-12-10-loader-prompt-dedup-and-lifecycle.md)）；2026-12-15 完成全站估算 tokens 口径统一、fixed 悬浮提示与使用率并集口径修复（见 [docs/handoffs/2026-12-15-tooltip-clipping-and-usage-rate.md](handoffs/2026-12-15-tooltip-clipping-and-usage-rate.md)），并修复多 Agent 热重载 Cordis LIFO 销毁重挂载僵尸实例、`tg_load_tools` 解锁后真实可见性校验、旧版 PTC 折叠态判定统一及 `tools.names()` 优先存活判定（见 [docs/handoffs/2026-12-15-hmr-zombie-teardown-and-loader-verify.md](handoffs/2026-12-15-hmr-zombie-teardown-and-loader-verify.md)）；2026-12-17 发布 v2.6.0，工具列表增加单行摘要与完整摘要/原描述浮窗，`/state` 返回 `summaries.entries`（见 [docs/handoffs/2026-12-17-tool-list-summaries-v2.6.md](handoffs/2026-12-17-tool-list-summaries-v2.6.md)）；2026-12-27 发布 v3.2.0，适配 DSH 0.4（支持范围放宽至 `<0.5.0`、会话解锁状态优先经 `ctx.sessionData` 注册与 `getState` 读取、AI 起草接入 `auxiliaryModel` 插槽，见 [docs/handoffs/2026-12-27-dsh04-compat-and-aux-model.md](handoffs/2026-12-27-dsh04-compat-and-aux-model.md)）；2026-12-28 发布 v3.2.1，AI 起草经 `llm.prepareCall()` 应用宿主辅助模型的 `configure()` 推理控制（见 [docs/handoffs/2026-12-28-v3.2.1-closeout.md](handoffs/2026-12-28-v3.2.1-closeout.md)）；2026-12-28 发布 v3.3.0，新增「工具治理文案起草」独立 DSH 设置行并实机验证官方 `bindSlot` 与真实模型请求（见 [docs/handoffs/2026-12-28-v3.3.0-independent-settings-row.md](handoffs/2026-12-28-v3.3.0-independent-settings-row.md)）；2026-12-28 发布 v3.3.1，修复面板保存固定起草路线时 DSH 插件页缺少「工具治理文案起草」入口的问题（设置行启动即声明任务，见 [docs/handoffs/2026-12-28-v3.3.1-saved-route-settings-page.md](handoffs/2026-12-28-v3.3.1-saved-route-settings-page.md)）；2026-12-30 发布 v3.4.0（独立审计全量修复：D1 已提交会话冻结、Host 运行时拆分为 `src/runtime/*` 与 `src/core/fs-store.js`、并发写盘锁与 `409`/`413`/`429` 保护、zstd 流式帧扫描与截断检测、Web 面板 StrictMode 与无障碍修复，见 [docs/handoffs/2026-12-30-v3.4.0-audit-remediation.md](handoffs/2026-12-30-v3.4.0-audit-remediation.md)）。所有机制均核对自本仓库 `src/` 当前源码、447 条自动化测试与真实 DSH PTC / 0.4.0-rc.2 实测结果，不含本地私有凭据数据。

## 1. 系统分层与数据流

本插件采用「核心纯函数 + Host Cordis 运行时 + 零构建 Web 客户端」三层解耦架构，不修改 DSH 上游源码且零独立 `node_modules` 依赖，面向「降低无关工具噪声以提升稀疏/轻量模型工具选择与推理表现」与「降低上下文占用并保护 Prompt Cache」双目标。

| 层级 | 关键文件 | 核心职责 |
| --- | --- | --- |
| 核心策略层 | `src/core/fs-store.js`、`src/core/config.js`、`src/core/policy.js`、`src/core/clusters.js`、`src/core/summaries.js`、`src/core/slim.js`、`src/core/preset-capabilities.js`、`src/core/draft.js`、`src/core/aux-model.js`、`src/core/loader-tool.js`、`src/core/sessions.js`、`src/core/scan.js`、`src/core/tool-sources.js` | 纯函数与共享原子存储：路径遍历防护与原子落盘、策略归一化、四态集合运算、分簇目录生成、摘要/精简/挡位与辅助模型路由、预设能力匹配、`tg_load_tools` 展开、流式 zstd 会话扫描/重放与工具来源扫描 |
| Host 运行时层 | `src/index.js`、`src/aux-slot.js`、`src/runtime/agent-governor.js`、`src/runtime/http-api.js`、`src/runtime/snapshot.js`、`src/runtime/drafting.js`、`src/runtime/file-tx.js`、`src/runtime/host-tools.js` | Cordis 插件入口（`inject = ['tools', 'agentPresets', 'agents']`）与独立起草设置行（`./aux-slot`）；按职责拆分为 Agent 治理与冻结状态机、串行加锁 HTTP API、`/state` 快照构建、并发限流与可中止 AI 起草、文件锁/备份事务与宿主工具能力探针 |
| Web 客户端层 | `src/client.js`、`locale/*.json`、`icon.svg` | 遵循 DSH `__ModuleLoader__` 约定，使用宿主注入的 `react`（`React.createElement`）渲染设置页「工具治理」面板，包含 3 步初始化向导、单行紧凑配置栏、工具列表/精简描述/按需目录三个子视图与数据统计视图，并按宿主 locale 服务输出中英双语 |

**设计要点**：将策略计算与宿主生命周期隔离在 `src/core/`，使全部裁剪、重放与摘要规则可在无 DSH 运行时的 Node.js 环境中完成全量单元验证；Host 层在调用 `ctx.tools.*`、`ctx.agentPresets` 与 `ctx.webServer` 前执行能力探测，避免上游 alpha 期 API 变动引发未捕获异常。

## 2. Preset 作用域与三种治理模式

插件按 Agent Preset 独立施加策略，底层支持 `passthrough`、`governance` 与 `preset-only` 三种模式，所有写盘操作均保持稀疏存储与向后兼容 [src/core/config.js#L13-L26]。

| 模式 | 适用场景 | 可见性裁剪方式 | `tg_load_tools` 与目录 | 子代理覆盖范围 |
| --- | --- | --- | --- | --- |
| `passthrough` | 默认零干预预设 | 不施加 `restrict()` | 不注册、不注入 | 不干预 |
| `governance` | 常规大工具集预设（native / PTC） | 对 `disabled ∪ (deferred \ loaded)` 施加 `restrict({ deny })` [src/core/policy.js#L77-L112] | 按需注册并注入静态分簇目录 | 可选 `fork-only`（默认）或 `all` [src/core/policy.js#L57-L76] |
| `preset-only` | 极简预设（仅保留自带工具与白名单） | 对全局工具减去 `presetOwn ∪ keep ∪ keepPrefixes` 的差集施加 `restrict({ deny })` [src/core/policy.js#L117-L137] | 不注册、不注入 | 主会话与同 Preset 全部子代理 |

- **UI 二态收口**：Web 面板顶层将三种模式收口为「关闭（`passthrough`）/ 开启（治理）」二态；开启后在配置栏选择治理方式（「按需加载」对应 `governance`，「仅自带工具」对应 `preset-only`），底层仍严格写入三值枚举。
- **能力保护与例外**：
  - `run_code` 与 `tg_load_tools` 永不进入 `deny` 集合 [src/core/config.js#L29-L32] [src/core/policy.js#L77-L112]。
  - 属于 Agent 自有层（`agent.ctx.tools.register()`）的工具天然豁免于 `restrict()`：判定为「Agent 可见、但全局视图与预设作用域均不提供」（`src/runtime/agent-governor.js`）；对其配置的 `deferred` / `disabled` 不会进入 `deny`、按需目录与禁用计数，面板按实际生效的 `resident` 展示并标注「豁免」、控件禁用。判定依赖非空的预设作用域视图，窄作用域租约下跳过检测（与修复前行为一致）。
  - 上游已自行隐藏的工具在 `deferred` / `slim` 态下自动退让，不重复施加 `deny`；仅在显式配置为 `disabled` 时进入本层 `deny` 集合（`src/core/policy.js`）。Preset 级「自管」识别通过 `presetUpstreamSet()`（`src/runtime/snapshot.js`）合并两路来源：①「无 scope 全局视图 − 完整预设作用域视图」差集；② 受治理**主会话 Agent** 观测到的 `state.upstreamHidden` **交集**。子代理不参与 Preset 级 `upstream` 聚合（子代理的 `toolFilter` 属于子代理能力边界而非 Preset 上游门控，避免 `subagents: "all"` 下子代理把主会话正常工具如 `browser_*` 污染为「自管」）；同时 `state.upstreamHidden` 独立于是否配置 `deferred`，确保未配置态与按需态判定一致。宿主暴露 `tools.names(agent)` 时，`applyAgentOnce()` 优先用 `scopeKnown`（`known`）判定延迟工具是否仍存在，并在二次扫描中跳过 `!known.has(item)` 项，使已卸载插件的工具直接归为 `stale` 而非污染 `state.upstreamHidden`（防止面板误标「自管」）。`preset-only` 模式无逐工具四态，上游自管工具与其他全局工具同属差集，一并 `deny`，面板「屏蔽」计数包含它们。
  - PTC 预设与底层注册表探查：宿主 `PtcToolRegistry.getAll()` 与 `get()` 恒只返回 `[run_code]`；插件的工具枚举与定义查询（`definitionsIn()` / `definitionOf()`）优先调用宿主绕过根注册表的 `tools.visible(scope)`、`tools.registered(name, scope)` 与 `tools.names(scope)`（旧宿主无此方法时回退 `getAll()` / `get()`），而 `tools.getAll()` 仅保留用于探测 PTC 根形态（`isPtcRoot()` / `detectAgentView()`）。在缺失 `tools.visible()` 的旧版 PTC 宿主下，统一以视图中是否包含保留工具 `run_code`（`RESERVED_TOOL`）识别折叠 PTC 视图（覆盖 `isPtcRoot()`、`detectAgentView()`、`seedWarmFromAgent()`、`ensureWarm()`、`applyAgentOnce()` 与 `readLiveVisible()`），防止 `ownLayer` 注入工具令折叠视图被误判为全量原生视图。预热缓存拆分 `cached.isPtc`（是否为 PTC 根）与 `cached.reliable`（底层工具视图是否可枚举），使新 PTC 宿主下 `governance` 的四态治理（精简常驻 / 按需披露 / 彻底屏蔽）、`ownLayer` 豁免、`upstreamHidden` 识别与 `guidance` 捕获全部生效；同时继续在面板、向导与运行期维持 PTC 预设禁用 `preset-only`（手写配置降级为不裁剪并在 `/state` 告警）。
  - PTC 运行时宿主约束与提示语：DSH 的 `PtcToolRegistry.declaredBindings(toolStep)` 按单次模型步（`toolStep`）锁死绑定快照，在 `run_code` 内调用 `tg_load_tools` 解除 `deny` 后，新绑定须至下一轮 `run_code` 方可调用；`tools:sdk` 变更时，DSH `SystemPrompt` 通过末尾追加一条新消息整段替换声明，可保全前序 Prompt Cache 前缀，但多次零散解锁会重复追加完整 SDK 声明。因此插件在 PTC 场景下的 `tg_load_tools` 描述与 `catalogText` 导语中显式提示「下一轮 `run_code` 生效」与「建议一次批量解锁」，native 场景保持原精简文案；Preset 在 native 与 PTC 之间切换时同步刷新 `state.view` 与 loader 形态。

**设计要点**：统一采用 `restrict({ deny })` 差集而非 `restrict({ allow })` 白名单，既规避向 `allow` 传入 `run_code` 或未核验工具名导致宿主抛错的风险，又能让原生工具数组（native）与程序绑定/`tools:sdk` 段（PTC）经由同一接缝生效。

## 3. Prompt Cache 保护边界与静态提示段一致性

插件保障系统提示前缀在会话内冻结，但工具解锁引发的工具清单插入位置变化不在其保障范围内。

本节措施作用于三类对象：系统提示静态段、轻量目录文本、工具集合的单调性。它们共同保证「已发出的系统提示前缀不被改写」，因此 `cache_control` 断点之前的系统提示部分不会因配置变更而失效。工具定义数组的处理不同：解锁工具时按名称顺序插入清单中部，插入点之后的前缀需重算，代价随对话长度线性增长。实测根因、端点对照与原生 `deferLoading` 机制的可达边界见 [docs/product-specs/deferred-tool-loading-investigation.md](product-specs/deferred-tool-loading-investigation.md)。

1. **会话内只增不减**：`governance` 模式下，工具经 `tg_load_tools` 解锁后加入该会话的 `loaded` 集合且会话内不提供卸载操作，避免工具集反复抖动与 `tool-removal` 记录触发的声明重建 [src/core/policy.js#L77-L112]。
2. **静态目录冻结**：`attachAgent` 时将当前生效的摘要覆盖表与簇导语表快照到 Agent 状态中，`catalogFor()` 仅读取该会话快照（`src/runtime/agent-governor.js`）；通过 `PUT /summaries` 保存新摘要不会清空运行中会话的目录缓存，仅对后续新建会话生效。
3. **静态 `tool:*` / MCP 提示段撤回与解锁投递**：
   - 当某内置工具组（如 `jobs`、`goal`、`workflow`、`schedule`、`team:policy`）的任一成员处于 `disabled ∪ deferred` 集合（且不在 `state.pinned` 中）时，`hiddenStaticSections()` 判定撤回对应静态段；对 MCP 服务器，存在活跃 `mcp__<server>__load_tools`（DSH `0.3.0` 原生 `McpToolLoader`）时保留其 `mcp:<server>:tools` 与 `mcp:<server>`，普通（eager）MCP 服务器在其全部非 loader 工具被掩码时撤回 `mcp:<server>`（`preset-only` 掩码唯一 loader 时一并撤回）（`src/core/policy.js`）。工具定义的 `guidance.section` 指向被折叠工具时该声明段一并撤回。
   - 解锁后按路由能力分流：若 `ctx.llm.resolveModelInfo().systemPromptUpdate === 'in-history'`（如 `deepseek-official / deepseek-flash`），将对应段加入 `state.releasedSections`，由下一次 `system-prompt/assemble` 放行走历史 `role: "system"` 追加（不破坏前序缓存且抗剪枝/压缩），会话恢复时对已装载工具同步放行；在 `leading-only` 或未知路由下维持不恢复原段，改为同会话首次解锁随 `tg_load_tools` 的 `tool_result.guidance` 带回原文并按段去重（`src/core/loader-tool.js`、`src/runtime/agent-governor.js`）。
   - `tool-governance:catalog` 注册显式声明 `interpolate: false`，防止折叠工具描述/摘要中的 `{{...}}` 触发 DSH `0.3.0` 变量插值抛错。
   - 原文在施加 `deny` **之前**直接从工具定义捕获（`guidanceOf()` / `captureGuidanceBeforeMask()`，`src/runtime/host-tools.js`、`src/runtime/agent-governor.js`）：宿主对已被 `restrict()` 拒绝的工具返回空 `guidance`，掩码生效后再读只能得到空串，首次解锁回执将永远为空。
   - `tools/change` 只对尚无缓存的 preset 触发预热；缓存为空且策略文件存在时才整体 `refreshAllWarm()`，避免每次工具注册（含装载器自身）都重复申请作用域租约（`src/runtime/agent-governor.js`）。

**设计要点**：将「静态目录防漂移」与「首次解锁随工具结果回传指南」组合，解决模型因旧静态段直调折叠工具触发 `UNKNOWN_TOOL` 与解锁后重改系统提示两类矛盾。在 `toolUpdate` 未声明的路由上，工具清单的插入位置代价由 DSH 的字典序排序决定 [src/../dsh-system-prompt/lib/index.js#L306-L313]，插件侧无法通过 `restrict()` 规避；而在 `toolUpdate: "addition-only"` 路由（如 `deepseek-official` 的 `deepseek-flash` [src/../dsh-llm-deepseek/lib/index.js#L24-L31]）下，首轮前 `restrict({ deny })` 折叠与会话内单调解锁不会产生 `tool-removal`，每次解锁会自动产出 `tool-addition` 并由 `projectToolUpdates()` 追加至顶层声明末尾 [src/../dsh-agent-loop/lib/index.js#L1058-L1068] [src/../dsh-llm/lib/index.js#L766-L772]。至于首轮预标 `deferLoading: true` 路径，当前 DSH 尚无不触发 `redeclared` 基线重置 [src/../dsh-session-store/lib/index.js#L540-L552] 的插件侧激活入口，详见 [docs/product-specs/deferred-tool-loading-investigation.md](product-specs/deferred-tool-loading-investigation.md)。

## 4. 分簇目录、摘要起草与 `tg_load_tools` 契约

目录按内置簇组织并支持用户覆盖与模型分批联合起草；装载器工具支持部分成功、相似名纠错与大簇豁免上限。

### 4.1 分簇与摘要三级回退

- **内置簇、全英文控制面与默认英文起草**：`src/core/clusters.js` 维护 11 个内置簇及英文目录名（内置簇与自动簇默认导语均为空，且按需目录中仅含 1 个工具的簇不注入/不生成导语）。为对齐 DSH 宿主纯英文系统提示并消除中英切换与重注册抖动，`catalogText()`、`catalogRetirementText()`、`createLoaderTool()` 与 `expandLoadRequest()` 拒绝提示统一为英文（native 分支显式约束单次批量解锁、勿同轮并行直调折叠工具）。AI 起草语言（`tool-governance-draft.json` 的 `language`）默认为 `'en'`（可选 `'en'` / `'source'` / `'zh'`），用户切换后按用户所选语言起草；`src/data/summaries.json` 出厂摘要表已切换为英文。
- **摘要三级解析**：`summaryFor()` 按「本地覆盖表（`tool-governance-summaries.json`）→ 出厂摘要表（`src/data/summaries.json`，前缀校验命中）→ 确定性边界截断规则（`summarize()`）」逐级回退 [src/core/policy.js]。设置页工具列表的摘要行由客户端 `toolListSummary()` 复用同一优先级（已保存覆盖 → 出厂摘要 `row.summary` → 原描述空白归一后截断至 90 码点），并读取 `/state` 完整快照的 `summaries.entries` 获取已保存覆盖；`toolDescriptionTip()` 生成「完整摘要 + 原描述（截断 240 码点）」浮窗正文，原描述与摘要相同时不重复。未初始化轻量快照不返回 `summaries` 字段。搜索同时匹配工具名、簇名、覆盖后摘要、出厂摘要与原描述回退。
- **按簇联合起草与三挡长度控制**：`src/core/summaries.js` 定义 `compact`（中文 14 / 英文 28）/ `standard`（中文 30 / 英文 60）/ `detailed`（中文 90 / 英文 120）三挡 `LENGTH_TIERS` 与对应的 `maxTokens`、单批上限；`POST /summaries/draft` 按簇分组组织提示词（优先使用前端透传的未保存 `clusterHints` 草稿、单工具按需簇不注入/不生成导语、单行重起草可附带同簇只读 `siblingTools` 参考），空正文自动以 `reasoningEffort: off` 重试一次。精简常驻描述起草（`POST /slim-descriptions/draft`）在提示词中留出 ~85% 安全余量，超长条目自动做 1 次定向压缩重试，且绝不静默硬截断（仍超限项原样回填由 UI 标红拦截保存）。
- **起草模型来源优先级**：`/summaries` 与摘要/精简起草接口统一调用异步 `draftPlan()`，按「面板保存的路线（`saved`）→ 插件配置（`config`）→ DSH 0.4 辅助模型（`auxiliary`）→ Profile 默认模型（`profile`）」解析；辅助模型由 `src/core/aux-model.js` 延迟接入，优先调用官方 `AuxiliaryModel.bindSlot(ctx, task, 'builtin')` 声明任务 `tool-governance-draft`（`defaultModel: 'auxiliary'`、`defaultEffort: 'lowest'`），宿主包无法解析时退回服务 `register`/`select` 能力探测，任何失败都回落到 Profile 默认；路由解析同时转发宿主 `configure()` 控制，两份起草请求的普通尝试经 `llm.prepareCall(config, signal, configure)` 应用任务推理策略，空正文 `reasoningEffort: 'off'` 重试刻意绕过 configure，旧宿主或校验失败回退 `llm.stream()`（`src/runtime/drafting.js`、`src/core/aux-model.js`）。任务在 DSH 插件页的独立设置页由 `cordis.patch.yml` 插入的 `auxiliary-model-tool-governance-draft` 行提供：该行加载本包 `./aux-slot` 子路径（`src/aux-slot.js`），向 `auxiliaryModel.registerPreference('tool-governance-draft', ...)` 实时读取行配置中的 `model` / `reasoningEffort`，并在宿主提供时关闭该行的自动生成设置页；`@deepseek-ai/schemastery` 声明为可选 peer，导入失败时模块仍加载但无设置字段，旧宿主无 `auxiliaryModel` 时行加载不报错。该行启动即调用 `auxiliaryModel.register()` 声明 `tool-governance-draft` 任务（描述符与主插件 `bindSlot`/service 回退一致），因此即使面板保存固定路线或插件配置模型而跳过辅助解析，DSH 插件页仍会列出任务与独立设置页；面板路线优先级不变，想使用任务设置页需先在面板重置路线

### 4.2 `tg_load_tools` 展开与回滚契约

- **按需挂载与入参形态**：仅在当前预设存在可加载折叠工具（或同预设会话已进入模型步/恢复历史装载）时注册 `tg_load_tools`，避免零折叠场景空挂工具槽位且不在已提交会话中途触发 `tool-removal`；接受 `names`（字符串数组，上限 `MAX_LOAD_BATCH = 20` [src/core/policy.js#L13]）与 `clusters`（簇 ID 数组，整簇展开豁免 20 项上限）；单项名称与簇标识长度上限 `MAX_NAME_LENGTH = 128`，超长项以 `reason: 'invalid'` 拒绝且不进入相似名扫描，schema `maxLength` 同步声明。
- **部分成功与纠错**：同一请求中合法项照常装载，未知或禁用项进入 `rejected`；未知名称通过 `suggestNames()` 提供至多 3 条相似候选建议 [src/core/policy.js#L366-L401]。全部合法时返回 `available: []` 节约上下文，存在拒绝项时返回剩余可装载工具清单。
- **失败回滚与解锁后可见性校验**：若 `applyAgent()` 施加新掩码失败，装载器回滚本次 `loaded` 变更且不标记 `guidance` 已投递，待恢复后重新投递（`createLoaderTool()`）。当宿主提供可校验的实时可见视图（原生视图或暴露 `tools.visible()` 的 PTC 宿主）时，`tg_load_tools` 在重新施加掩码后通过 `verifyVisible`（`readLiveVisible()`）实测目标是否真正暴露：被外部 `restrict()` 隐藏或上游撤回的目标从 `state.loaded` 回滚并二次 `applyAgent()` 升级记入 `state.upstreamHidden`，跳过状态落盘与 `guidance` 投递，以 `ok: false` / `reason: 'failed'` 拒绝，同时保留同批可见目标的部分成功；此前解锁但后续不再暴露的工具经 `expandLoadRequest()` 的 `unavailable` 集合拒绝并返回 `reason: 'failed'`，不再谎报 `alreadyLoaded`。缺少 `tools.visible()` 的旧版 PTC 宿主自动跳过 `verifyVisible`。
- **热重载卸载秩序与生命周期守卫**：`src/index.js` 将 Agent 清理 `ctx.effect`（循环调用幂等 `disposeAgentState()`，先快照清空全部 `dispose*` / `shadowDisposers` 再释放）注册在全部 `ctx.on(...)` 监听之前，并把 `pluginDisposed = true` 哨兵注册在最后——Cordis 按 LIFO 逆序销毁时先置位 `pluginDisposed` 并退订 `tools/change`，再逐个卸载 Agent，杜绝多 Agent 存活时卸载第二个 Agent 同步触发 `onToolsChange` 把第一个 Agent 异步重挂载成僵尸实例（导致新旧两套掩码/加载器互锁）。同时以 `attachingAgents` 防止并发重入、以 `state.initializing` 屏蔽初始化 `await` 期间并发事件对半初始化 Agent 误施掩码，并在异步续行、定时器与 `restrict()` / `register()` / `prompt.section()` 同步返回后统一复核 `pluginDisposed || state.disposed`。

**设计要点**：部分成功与相似名建议消除了单名拼写错误阻断整批解锁的往返开销，整簇豁免上限保证了包含超过 20 个工具的大型 MCP 簇仍可一次就绪；解锁后可见性实测与 Cordis LIFO 卸载守卫则从协议层与生命周期层双向兜底，避免虚假成功引发后续 `UNKNOWN_TOOL`。

## 5. 子代理治理、会话恢复与配置持久化

子代理按 Preset 配置精细分级，会话恢复优先从宿主事件日志重放，配置文件全部采用原子写入与写前备份。

### 5.1 子代理范围判定

- `isSubagent()` 与 `isForkedSubagent()` 通过读取 `session.header` 判定会话来源及 `isSeeded` 状态 [src/core/policy.js#L26-L55]。
- `shouldGovernAgent()` 按 `presets[id].subagents` 分流：`fork-only`（默认）覆盖主会话与 `isSeeded === true` 的分叉子代理以复用父会话前缀缓存，不限制独立派生的子代理；`all` 覆盖全部子代理 [src/core/policy.js#L57-L76]。旧配置中残留的 `"skip"` 在读盘归一化时自动回落至 `fork-only` 并发出迁移告警 [src/core/config.js#L100-L106]。

### 5.2 会话恢复与分支重放

- `restoreLoaded()` 按通道恢复已装载与已钉住工具（`src/runtime/agent-governor.js`）：
  - **native 视图（钉住而非装载）**：把 `session.requestHeader().tools` 中全部非 `tg_load_tools` 的已声明工具记入 `state.pinned`，**不记入 `state.loaded`**（随后将事件重放或状态文件还原进 `state.loaded` 的工具从 `state.pinned` 剔除）。请求头只能证明「该工具出现在上一轮请求里」，无法区分「发那一轮请求时它本来就是常驻」与「它经 `tg_load_tools` 解锁」；钉住保证掩码不会在会话恢复时因策略改为 `deferred`、`disabled` 或 `preset-only` 而触发 `tool-removal`（Prompt Cache 前缀安全），`loaded` 则保持为真实解锁记录。
  - **事件重放与增量投影（native 与 PTC 视图共用）**：优先使用通过 `ctx.sessionData.register(LOADED_STATE_DEFINITION)` 注册的模块级单例状态（DSH 0.4+），经 `session.readonlyView().getState(key)` 读取对 `tool/call`、`tool/result` 与 `tool/ptc-dispatch` 双通道解锁记录的折叠结果，避免全量拷贝事件数组；旧宿主回退 `session.readonlyView().evaluateState(LOADED_STATE_DEFINITION)`；回退事件数组通道时由 `replayLoads()` 执行等价重放，过滤失败调用并兼容部分成功结果，是唯一写入 `state.loaded` 的路径（`src/core/sessions.js`、`src/index.js`、`src/runtime/agent-governor.js`）。
  - **降级兜底**：仅当全部事件读通道不可用时，回退至本地状态文件 `tool-governance-state.json`；若任一事件通道可读但零匹配，按未装载处理，避免误把已分支回退的会话标为已装载。状态文件只由真实解锁写入（`record()` 落盘 `state.loaded`），因此不会记录仅出现在请求头里的工具。
  - **事件读取顺序**：`readLoadedFromSession()` 按能力探测链依次尝试：`readonlyView().getState(LOADED_STATE_DEFINITION.key)`（首选；DSH 0.4+ 需已注册状态）→ `readonlyView().evaluateState(LOADED_STATE_DEFINITION)`（旧宿主同步增量投影）→ `await session.readEvents()`（官方异步接口）→ `snapshotEvents()`（旧版兼容）→ `events()`（自定义 Session 兼容）→ 状态文件兜底。`ctx.sessionData.register()` 在插件启动时做能力探测注册，返回的 disposer 随插件卸载释放，同步/异步注册失败只记降级不阻断插件（`src/index.js`）。异步恢复完成后立即复核 `state.disposed` 防竞态。
- `deny` 计算同时排除 `loaded` 与 `pinned`（`governanceSets()`，`src/core/policy.js`；`preset-only` 在 `sessionCommitted` 时同样保留 `pinned ∪ loaded`），且 `deferredForCatalogOf()` 与 `staticDeny` 均排除 `pinned`。遵循 D1 在线会话冻结契约，首次进入 `step/start` 或 `system-prompt/assemble` 时，`commitSessionVisibility()`（`src/runtime/agent-governor.js`）将当前可见工具（排除 `loaded` 与 `tg_load_tools`）冻结进 `state.pinned`，且一旦 `loaderCommittedInSession === true` 即保留 `tg_load_tools` 不在会话中途卸载。因此会话存续期间把已暴露工具从常驻改为按需/禁用或将直通会话切为治理，不会在已提交会话中撤除它、改写目录、撤回其 `tool:*` 指南或空挂装载器，策略收紧仅对新建或尚未提交的会话生效。

### 5.3 配置文件 Schema 与事务保护

| 文件（位于 `~/.dsh/profiles/<profile>/`） | `schemaVersion` | 写入与容错约定 |
| --- | :---: | --- |
| `tool-governance.json` | `1` | 写前备份 `.bak`（原子复制）、临时文件 + 原子重命名；文件不存在为未初始化零干预态；运行期文件不可读、损坏或 `schemaVersion` 过新时，若已采纳过有效策略则保留旧掩码而非 fail-open（`src/core/config.js`、`src/index.js`） |
| `tool-governance-summaries.json` | `1` | 存储可选 `entries`（≤ 120 码点）与 `clusters`（≤ 80 码点）；部分更新合并、损坏降级为空表且 `PUT` 返回 `409` 不覆写原文件（`src/core/summaries.js`、`src/runtime/http-api.js`） |
| `tool-governance-slim.json` | `1` | 存储 `slim` 常驻工具精简顶层描述、可调上限 `maxLength`（默认 400，范围 80–1200）及规范化原文 SHA-256 指纹 `sourceHash`；坏文件降级为空且 `PUT` 返回 `409` 不覆写（`src/core/slim.js`、`src/runtime/http-api.js`） |
| `tool-governance-draft.json` | `1` | 持久化起草模型路线、摘要长度挡位（默认 `standard`）与生成语言（`en` / `source` / `zh`，默认 `en`）；三项互不覆盖，缺失或未知值回落默认并记告警，损坏文件写接口返回 `409`，全默认时删除文件（`src/core/draft.js`、`src/runtime/http-api.js`） |
| `tool-governance-state.json` | 无（`{ [sessionId]: string[] }`） | 仅记录主会话装载集合（跳过子代理落盘），最多保留 200 个会话；串行化原子写入并执行目录 `fsync`（`src/runtime/file-tx.js`、`src/core/fs-store.js`） |

**设计要点**：冷启动期若 `tool-governance.json` 不存在，Host 跳过自动会话扫描与 Preset 预热，`GET /state` 返回轻量未初始化快照，降低未配置用户的启动开销（`src/runtime/snapshot.js`、`src/runtime/agent-governor.js`）。

## 6. Agent 预设兼容性

兼容按「预判让权、时序避让、如实标注」处理；平台不允许治理隐藏 Agent 自有层工具，真正屏蔽依赖上游能力。

### 6.1 平台约束

- **同作用域重名注册直接抛错**：错误文本为 `tool "<name>" is already registered in this scope` [dsh-tools/lib/index.js#L388]；Claude Code 预设的注册循环没有逐项 `try/catch`，任一名字失败即中断后续工具 [dsh-claude-preset/index.js#L179-L195]。
- **`restrict()` 仅裁剪继承层**：作用域自有注册与包含项保持可见 [dsh-tools/lib/index.js#L562-L585]；平台没有按名注销或替换他人注册的 API。
- **预设工具清单不可提前枚举**：`PresetDefinition` 只声明 `plugins`；`inspectCompositions()` 只返回模块名，不返回模块将注册的工具 [dsh-agent-preset-registry/src/index.ts#L186-L201]。

### 6.2 已落地兼容实现

- **能力表与冷态门禁**：`src/data/preset-capabilities.json` 与 `src/core/preset-capabilities.js` 记录 `claude-code` 自管名单与 `liangshen` 提示词自管声明；`seedPresetCapability()` 在首次掩码前预置 `ownLayer`（`src/runtime/agent-governor.js`），`validatePresetSlimGate()` 在冷态下同样拦截对自管工具与冲突加载器启用 `slim`（`src/runtime/http-api.js`）。
- **`slim` 调度式后置**：`attachAgent()` 与 `onPresetSelected()` 改用 `scheduleSlimShadows()`，经 `tools/change` 50 ms 静默窗口（上限 250 ms）以及 `step/start`（按 `agent.id` 过滤）与首次 `system-prompt/assemble` 兜底统一注册，注册前复核动态 `ownLayer` 并跳过自管工具（`src/runtime/agent-governor.js`）。
- **动态 `ownLayer` 识别与预设切换清理**：`detectDynamicOwnLayer()` 基于 `presetManaged` 全量重算，结合 `tools.names(agent).restrictable` 与 `ensureWarm()` 保留的纯值元数据 `scopeMeta`（不持有租约期活工具闭包）比对描述文本与动态 getter 以捕获同名覆写（`src/runtime/agent-governor.js`）；`onPresetSelected()` 切离自管预设时清理旧状态并由后续 `tools/change` 自动解除豁免。
- **提示词与加载器防护**：`system-prompt/assemble` 后回读 `tool-governance:catalog` 段并暴露 `catalogReachable`（`src/runtime/agent-governor.js`、`src/runtime/snapshot.js`）；`CONFLICT_LOADERS` 在 `governanceSets` 中受保护常驻（`src/core/policy.js`）；面板展现「预设自管」「保护」徽章与「预设自管，实际常驻」内联提示，并在 `recommendPassthrough` 为真时由向导默认推荐直通（`src/client.js`）。详细规格与验收矩阵见 [docs/product-specs/agent-preset-compatibility.md](product-specs/agent-preset-compatibility.md)。

## 7. 排障指引

| 症状 | 机制诱因 | 排查步骤 |
| --- | --- | --- |
| 安装后设置页无「工具治理」入口或 `/state` 返回 404 | 插件未进入 profile 组合配置，或宿主进程未重启导致新 ESM 未加载 | 执行 `dsh --profile <profile> --dump-config` 核对 `id: tool-governance`；重启 DSH 实例后以带凭据请求检查 `/api/plugins/tool-governance/state`（无凭据应为 `401`） |
| 策略文件已存在但会话未发生裁剪 | 文件 JSON 损坏触发零干预降级、当前 Preset 为 `passthrough`，或宿主缺少 `restrict` 能力 | 检查 `/api/plugins/tool-governance/state` 返回的 `config.readable`、`warnings` 与 `capabilities` 字段；核对策略文件语法后重新保存 |
| 模型在 `governance` 模式下直接调用折叠工具报 `UNKNOWN_TOOL` | 模型绕过 `tg_load_tools` 直接调用了未解锁工具，或自定义提示词引导直调 | 确认当前会话系统提示包含 `tool-governance:catalog` 且对应 `tool:*` 静态段已撤回；检查 `src/core/policy.js#L569-L606` 的工具组映射是否覆盖该工具 |
| PTC 预设下无法切换「仅自带工具（`preset-only`）」 | 策略层对 PTC 预设主动收敛禁用 `preset-only`（通过 `cached.isPtc` 判定），防止误屏蔽工具 | 属预期保护行为；如需在 PTC 下收窄工具集，使用 `governance` 模式按需折叠、精简或禁用对应工具 |
| 旧版本（`<= v2.1.1`）或无 `tools.visible()` 的旧宿主在 PTC 根下 `governance` 静默未生效 | 宿主 `PtcToolRegistry.getAll()` 恒返回 `[run_code]`，旧实现仅调用 `getAll()` / `get()` 导致业务工具全部判入 `stale` | 升级至接入 `tools.visible()` / `tools.registered()` / `tools.names()` 的修复版本，并确认宿主 `ToolsService` 暴露底层查询方法 |
| 摘要模型起草失败并提示无 JSON 正文 | 推理模型将输出令牌预算耗尽在思考阶段，导致正文为空 | 检查 `PUT /draft-route` 所选模型是否可用，或切至较小批量挡位（`detailed` 为 12 条/批）；实现已内置空正文时 `reasoningEffort: off` 单次重试（`src/runtime/drafting.js`） |
| 面板状态列看不到某个工具是否已解锁 | 状态列只渲染配置事实（「豁免」「自管」），不显示任何运行态信息（`src/client.js`） | 以本会话的请求头 / 上下文为准；面板是 Preset 级配置面，不提供会话维度 |
| 恢复旧会话或运行中收紧策略（常驻改按需/禁用、切直通或仅自带工具）后，进行中的已提交会话下一轮仍暴露原可见工具 | D1 在线会话冻结契约：恢复时 `restoreLoaded()` 将上一轮请求头中的非装载器工具钉入 `state.pinned`（剔除已解锁进 `state.loaded` 的工具），首次 `step/start` 或 `system-prompt/assemble` 时 `commitSessionVisibility()` 将已可见工具冻结进 `state.pinned`；`deny` 排除 `pinned ∪ loaded`，且 `deferredForCatalogOf()` 与 `staticDeny` 亦排除 `pinned`，防止会话中途 `tool-removal`、目录篡改或撤回可见工具指南（`src/core/policy.js`、`src/runtime/agent-governor.js`） | 属预期保护行为；如需让收紧策略生效，请新建会话或使用尚未提交的空白会话 |
| `tg_load_tools` 报告 `loaded` / `alreadyLoaded` 后调用仍报 `UNKNOWN_TOOL`（或现新版返回 `reason: 'failed'`） | 旧版插件在多 Agent 存活时热重载触发 Cordis LIFO 卸载重挂载，残留僵尸实例与新实例掩码互锁；或存在外部插件独立 `restrict({ deny })` / 上游撤回工具 | 升级后须重启一次 `dsh web` 使新卸载逻辑载入内存；若新版 `tg_load_tools` 明确返回 `reason: 'failed'`，核查其他插件的 `restrict()` 约束或该工具是否已上游隐藏/卸载 |

## 附录：HTTP API 与核心源码索引

| 端点 / 模块 | 源码位置 | 说明 |
| --- | --- | --- |
| `GET /api/plugins/tool-governance/state` | `src/runtime/http-api.js`、`src/runtime/snapshot.js` | 返回未初始化轻量快照或完整环境扫描、策略与指标快照；完整快照附带 `summaries.entries` 与工具来源 `source` |
| `GET / PUT /api/plugins/tool-governance/summaries` | `src/runtime/http-api.js` | 串行加锁读取或部分更新工具摘要与簇导语覆盖表；损坏文件返回 `409` 拒绝覆写 |
| `GET / PUT /api/plugins/tool-governance/slim-descriptions` | `src/runtime/http-api.js` | 串行加锁读取或部分更新精简常驻顶层描述与可调上限 `maxLength`（自动写入原文 SHA-256） |
| `POST /api/plugins/tool-governance/slim-descriptions/draft` | `src/runtime/http-api.js`、`src/runtime/drafting.js` | 按批调用已配置模型路线起草精简顶层描述（并发上限 3、断连自动中止、不自动写盘） |
| `PUT /api/plugins/tool-governance/draft-tier` | `src/runtime/http-api.js` | 串行加锁持久化摘要起草长度挡位（`compact` / `standard` / `detailed`）；损坏文件返回 `409` |
| `PUT /api/plugins/tool-governance/draft-language` | `src/runtime/http-api.js` | 串行加锁持久化 AI 起草语言偏好（`en` / `source` / `zh`，与路线和挡位独立）；损坏文件返回 `409` |
| `PUT /api/plugins/tool-governance/draft-route` | `src/runtime/http-api.js` | 校验并串行加锁持久化摘要起草模型路线（支持 `reset` 回落）；损坏文件返回 `409` |
| `POST /api/plugins/tool-governance/summaries/draft` | `src/runtime/http-api.js`、`src/runtime/drafting.js` | 按簇分批调用模型联合起草工具摘要与可选簇导语（并发上限 3、断连自动中止） |
| `POST /api/plugins/tool-governance/initialize` | `src/runtime/http-api.js` | 初始化向导单次原子写盘全部预设策略并重算活动 Agent |
| `POST /api/plugins/tool-governance/rescan` | `src/runtime/http-api.js` | 强制重新扫描历史会话日志并刷新频次统计 |
| `PUT /api/plugins/tool-governance/presets/:id` | `src/runtime/http-api.js` | 串行加锁校验并保存单个 Preset 策略，触发活动 Agent 掩码重算（已提交会话受 D1 冻结保护） |
| `POST /api/plugins/tool-governance/presets/:id/clean-stale` | `src/runtime/http-api.js` | 串行加锁清理已消失 Preset 或失效工具条目（仅在作用域视图完整且策略未损坏时允许） |
| Host 插件入口与 Agent 状态机 | `src/index.js`、`src/runtime/agent-governor.js`、`src/runtime/file-tx.js`、`src/runtime/host-tools.js` | Cordis 生命周期（LIFO 卸载守卫）、`agent/created` Promise 化、D1 冻结状态机、纯值 `scopeMeta` 与原子文件事务 |
| 独立起草设置行与辅助模型插槽 | `src/aux-slot.js`、`src/core/aux-model.js` | 启动声明 `tool-governance-draft` 任务、实时偏好读取、并发初始化锁与 `dispose()` 释放 |
| 核心策略、存储与目录生成 | `src/core/fs-store.js`、`src/core/policy.js`、`src/core/sessions.js`、`src/core/tool-sources.js` | 路径遍历防护与原子存储、`governanceSets`、`presetOnlySets`、`catalogText`、`catalogRetirementText`、`expandLoadRequest`、`hiddenStaticSections`、流式 zstd 帧扫描与工具来源扫描 |
| 客户端设置页组件 | `src/client.js` | 初始化向导、单行紧凑配置栏、策略配置/精简描述/按需目录/数据统计视图；StrictMode 兼容、非嵌套键盘行与 562 条中英双语词典 |

### 修订记录

- `PTC 预设下可通过 governance 模式按需折叠对应工具或簇 → v2.1.1 在真实 PTC 根下因仅调用 tools.getAll()/get() 导致精简、按需与禁用全部静默未生效，需后续接入宿主 tools.names()/tools.registered()/tools.visible() 修复 → 依据：src/index.js#L117-L125、src/index.js#L245-L252、src/core/policy.js#L86-L89 及 docs/handoffs/2026-12-07-ptc-governance-investigation.md`
- `PTC 根下 governance 静默未生效待后续修复 → 已接入 tools.visible()/registered()/names() 拆分 cached.isPtc 与 cached.reliable，补齐 PTC 提示语与 native/PTC 切换同步，293/293 单测与真实 DSH PTC 端到端 8/8 不变量验证通过 → 依据：src/index.js、src/core/loader-tool.js、src/core/policy.js 及 docs/handoffs/2026-12-07-ptc-governance-fix.md`
- `第三方预设重注册同名工具时治理可完整接管 → 平台仅允许裁剪继承层，自管工具只能豁免并在面板标注；slim 同步抢注会中断预设注册循环，需改为后置让权 → 依据：dsh-tools/lib/index.js#L388、dsh-tools/lib/index.js#L562-L585、dsh-claude-preset/index.js#L179-L195、src/index.js#L1630-L1668 及 docs/product-specs/agent-preset-compatibility.md`
- `第三方预设兼容方案停留在设计稿且 slim 同步抢注、ownLayer 无法识别同名覆写 → 已落地能力表预置、scheduleSlimShadows 后置、scopeDefs 与描述/执行引用动态检测、CONFLICT_LOADERS 防死锁、catalogReachable 回读及面板内联提示，309/309 自动化测试与独立只读 Review 闭环通过 → 依据：src/data/preset-capabilities.json、src/core/preset-capabilities.js、src/index.js#L1323-L1403、src/index.js#L1759-L1855 及 docs/product-specs/agent-preset-compatibility.md`
- `v2.4.0 设置页 UI 审核 31 项 → 已按 A–G 七批落地：跨预设草稿分桶与未保存跳转、搜索态折叠语义、默认筛选与页签计数口径、按主题声明的文字色调、次级表面 token、焦点环与 hover 守卫、经宿主 locale 服务的中英双语、术语统一、键盘与无障碍、按面板宽度的容器查询窄屏、统计口径统一；随后经实机走查与两轮只读 Review 共补修 6 处（React #310 hooks 顺序、表头重叠、窄屏栅格倒挂、标签表加载期冻结、暗色 error 对比度、两聚合器口径不一致）。343/343 自动化测试与 `npm run check:counts` 通过 → 依据：src/client.js、src/index.js、tests/client.test.mjs 及 docs/handoffs/2026-12-08-ui-review-fixes.md`
- `v2.4.0 后真机未验证项复测与细节微调 → 完成 A02 真实会话（claude-code / liangshen）与浅色/英文/窄屏/O2/向导实机复核，修复异步 locale 绑定（改用 ctx.inject(['locale']) + locale.subscribe() + 无条件销毁复位）、统计模式与状态徽标单行、440px 顶栏折行、向导 Esc 冒泡隔离与提交后归焦，并新增浅色三级文字 token --dsh-tg-label-tertiary（#57606a，AA 达标）；两轮独立只读 Review 闭环，347/347 自动化测试与 `npm run check:counts` 通过（暂未升版推送） → 依据：src/client.js、tests/client.test.mjs 及 docs/handoffs/2026-12-08-live-verification-and-polish.md`
- `§3 标题与导语宣称「防止会话中途改写系统提示前缀导致缓存命中率骤降」，读者据此理解为全程缓存无损 → 改为明确分层：系统提示静态段与目录文本在会话内冻结可保，工具解锁按名称顺序插入清单中部会使插入点之后的前缀重算，代价随对话长度线性增长，插件侧 `restrict()` 无法规避 → 依据：[docs/product-specs/deferred-tool-loading-investigation.md](product-specs/deferred-tool-loading-investigation.md)、[src/index.js#L1673]、[src/../dsh-system-prompt/lib/index.js#L306-L313]`
- `按需加载被描述为「只增不减即可保护缓存」 → 补充 `tool-removal` 是声明基线重建的唯一触发点：任何使工具从可见集合消失的路径（含 `restrict({ deny })` 折叠）都会令 `cache` 收益归零；接入原生机制须弃用该折叠路径并保证工具集合单向增长 → 依据：[src/../dsh-llm/lib/index.js#L777-L795]、[src/../dsh-tools/lib/index.js#L571-L586]、[docs/product-specs/deferred-tool-loading-investigation.md](product-specs/deferred-tool-loading-investigation.md)`
- `上条修订及 §3 设计要点将 restrict({ deny }) 折叠与原生 deferLoading 判定为互斥 → 二次核对源码勘误：首轮前 restrict({ deny }) 折叠加单调解锁不会产生 tool-removal，在 addition-only 路由下自动触发 tool-addition；真正阻塞首轮预标 deferLoading 的是解锁阶段缺少不触发 redeclared 基线重置且能产出 tool-addition 的插件激活入口 → 依据：[src/../dsh-agent-loop/lib/index.js#L1058-L1077]、[src/../dsh-session-store/lib/index.js#L540-L552]、[src/../dsh-llm/lib/index.js#L766-L772]、[docs/product-specs/deferred-tool-loading-investigation.md](product-specs/deferred-tool-loading-investigation.md)`
- `英文界面全视图排版在 556px/564px 面板宽度下存在多处重叠与溢出 → 放宽工具列表分段列至 206px/204px 并提堆叠断点至 480px、指标条以 .dsh-tg-metric-item 隔离间距、.dsh-tg-details-title 改 block 启用省略号、summaryTierPlan 用 Map 本地化服务端挡位标签、统计总表加 .dsh-tg-compare-table（th.num 折行 + 模式徽标 keep-all）实现 562px/564px 零横向溢出、向导盘点列扩至 96px×2；实机双语复验与独立只读 Review 闭环 → 依据：src/client.js、tests/client.test.mjs 及 docs/handoffs/2026-12-08-live-verification-and-polish.md`
- `策略/精简/按需目录存在顶栏对齐偏移、垂直间距参差、起草模型箭头溢出边框、软上限提示不可关闭及线框密度偏高 → 顶栏统一为带边框下拉框并补齐纵向中线对齐与 .dsh-tg-vsep 留白（移除微弱圆点），#dsh-tg-panel-config 新增 .dsh-tg-tabpanel 统一 10px 纵向间距，[data-resident-soft-cap] 支持按预设手动关闭并补回归断言，新增 .dsh-tg-model-select 与双行 .dsh-tg-config-row 统一精简/按需目录配置条，落地无框吸顶表头、3px 左侧色条柔和告警、列表低饱和分段选中态、无框行内次级按钮与指标卡绿色净节省强调（DSH WebView 原生 <select> 不响应 appearance:none，已回退自定义 SVG 箭头防双箭头） → 依据：src/client.js、tests/client.test.mjs 及 docs/handoffs/2026-12-08-live-verification-and-polish.md`
- `多 Agent 存活时热重载卸载触发 Cordis LIFO 销毁重挂载僵尸实例（新旧掩码互锁导致 tg_load_tools 报告 loaded 后调用报 UNKNOWN_TOOL），且 tg_load_tools 解锁后未校验真实可见性、旧版 PTC 视图受 ownLayer 误判、已卸载延迟工具被写入 upstreamHidden → 调整 ctx.effect 注册顺序并补齐 pluginDisposed / attachingAgents / state.initializing 与幂等 disposeAgentState() 守卫，createLoaderTool() / expandLoadRequest() 补齐 verifyVisible（readLiveVisible()）与 unavailable 诚实拒绝，统一 RESERVED_TOOL 旧版 PTC 判定并在 applyAgentOnce() 优先采用 tools.names() 的 scopeKnown 判定存活；382/382 自动化测试与两轮独立只读 Review 闭环 → 依据：src/index.js、src/core/loader-tool.js、src/core/policy.js、tests/plugin.test.mjs、tests/policy.test.mjs 及 docs/handoffs/2026-12-15-hmr-zombie-teardown-and-loader-verify.md`
- `v2.6.0 策略页与仅自带工具视图缺少工具摘要，用户必须打开按需目录编辑才能看到一句话说明 → 新增工具列表摘要行（已保存覆盖 → 出厂摘要 → 原描述截断）、完整摘要/原描述浮窗与覆盖摘要搜索，`/state` 完整快照返回 `summaries.entries`；同步修正文档中 governance 三态/四态口径与 `tool-governance-draft.json` 默认语言 → 依据：src/client.js、src/index.js、tests/client.test.mjs 及 docs/handoffs/2026-12-17-tool-list-summaries-v2.6.md`
- `DSH 0.4.0 正式版被 engines.dsh 的 <0.4.0 门槛拒绝；0.4 移除 evaluateState 导致会话恢复只能全量 readEvents；缺少辅助模型接入与失效 workflow 摘要 → v3.2.0 放宽引擎范围至 <0.5.0、通过 ctx.sessionData 注册 LOADED_STATE_DEFINITION 并优先 getState 读取（旧事件回退保留）、新增 aux-model 插槽与异步 draftPlan（saved → config → auxiliary → profile）、删除 workflow 出厂摘要；404/404 自动化测试与 0.4.0-rc.1 实机验证通过 → 依据：package.json、src/index.js、src/core/aux-model.js、src/core/sessions.js、src/data/summaries.json、tests/plugin.test.mjs、tests/aux-model.test.mjs、tests/client.test.mjs 及 docs/handoffs/2026-12-27-dsh04-compat-and-aux-model.md`
- `v3.2.0 辅助模型接入只取路由、未应用宿主推理档位；README/安装指南的 v3.2.0 下载 URL 文件名误写为 3.1.0 → v3.2.1 在 aux-model 解析器转发 configure，draftPlan 以非枚举属性携带，摘要与精简起草普通尝试经 llm.prepareCall() 应用推理策略，空正文 off 重试绕过 configure，旧宿主回退 llm.stream()；同步修正全部下载 URL 文件名并给发布清单补充核对项；405/405 自动化测试通过 → 依据：src/index.js、src/core/aux-model.js、tests/plugin.test.mjs、tests/aux-model.test.mjs、README.md、README.en.md、docs/install-and-rollback.md、CONTRIBUTING.md 及 docs/handoffs/2026-12-28-v3.2.1-closeout.md`
- `v3.2.1 的任务仅有最低推理档位、没有独立 DSH 设置行；官方 bindSlot 路径未在真实宿主确认 → v3.3.0 新增包自有 auxiliary-model-tool-governance-draft 行（src/aux-slot.js 导出 ./aux-slot）与可选 schemastery peer，移除主插件空偏好占位以免与行偏好冲突；隔离 0.4.0-rc.1 禁用回退副本返回 draft.source=auxiliary，插件页出现 Tool governance drafting 且设置命名空间带 model/reasoningEffort 字段；真实模型请求经代理核对默认 thinking disabled，设置 high 后变为 output_config.effort=high；409/409 自动化测试通过 → 依据：src/aux-slot.js、cordis.patch.yml、package.json、tests/aux-slot.test.mjs、tests/config.test.mjs、tests/aux-model.test.mjs 及 docs/handoffs/2026-12-28-v3.3.0-independent-settings-row.md`
- `v3.3.0 的任务声明只在 draftPlan() 走辅助解析时发生，面板保存固定路线/插件配置模型会跳过该分支，重启后 DSH 插件页缺少「工具治理文案起草」入口 → v3.3.1 在 src/aux-slot.js 启动注入 auxiliaryModel 时同步 register 任务描述符（与主插件 bindSlot/回退描述符一致），并加回归测试；隔离 0.4.0-rc.1 写入保存路线并重启后，/summaries 为 saved 且 models/catalog 的 auxiliarySlots 仍含 tool-governance-draft、设置命名空间仍存在；410/410 自动化测试通过 → 依据：src/aux-slot.js、tests/aux-slot.test.mjs、docs/handoffs/2026-12-28-v3.3.1-saved-route-settings-page.md`
- `全面独立审计检出 35 项问题（12 高 / 14 中 / 9 低），含 agent/created 未返回 Promise、初始化后配置损坏 fail-open、warm.scopeDefs 跨作用域闭包泄漏、会话中途收紧策略触发 tool-removal、HTTP 写盘并发丢更新与缺 409 损坏保护、AI 起草无并发限流与断连取消、zstd 截断未报失败、面板 StrictMode 双挂载卡 loading 与嵌套键盘按钮、check-doc-counts 双重计数及假 React 运行时缺陷 → v3.4.0（2026-12-30 发布）按 6 批全量修复并经零历史只读 Review 复核补齐 6 项发现（D1 目录/静态段/直通装载器冻结与 Turn 2 防漂移、恢复全量请求头钉住、clean-stale 409、部分保存保留策略草稿、CI 版本正则转义修复与文档行号同步）：抽离 src/core/fs-store.js 与 src/runtime/*（6 个内部模块），落地 D1 在线会话冻结契约、串行文件锁、409/413/429 保护、RFC 8878 zstd 帧完整性检测、面板 StrictMode/浮动条/无障碍修复与 88 条死词典清理、CI 拆分为只读验证+主干发布并锁定 SHA、修复假 React 运行时并新增 4 个测试文件与全量回归用例；447/447 自动化测试、`npm run check:counts` 与 `npm pack --dry-run` 通过 → 依据：src/core/fs-store.js、src/runtime/*、src/index.js、src/client.js、scripts/*、.github/workflows/release.yml、tests/*.test.mjs 及 docs/handoffs/2026-12-30-v3.4.0-audit-remediation.md`
