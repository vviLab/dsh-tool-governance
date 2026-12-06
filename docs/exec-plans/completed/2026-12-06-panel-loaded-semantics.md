# 方案 · 面板「已加载」语义错位与恢复启发式误判修正

> 状态：**已完成并归档（2026-12-06）**：自动化回归 248 条全绿，真实会话验收（钉住路径、面板与 `/state`、端到端）已补完（见 §8.3–§8.4）。决策点已于同日与用户确认（见 §4）。
>
> 触发：2026-12-06 用户在会话 `session-ab939fc5-8af4-411b-8d4f-e3d2c2b49ada` 中反馈「设置面板多数按需工具显示已加载，但会话上下文里并没有这些工具」。
>
> §1 的行号对应**修正前**源码；修正后的位置见 §8。

## 1. 问题与证据

两条相互独立的缺陷叠加，共同造成「面板说已加载、上下文里没有」。

### D1 面板徽标是跨会话聚合，却标成「当前会话」

- 面板行的 `loaded` 来自 [src/index.js#L1842](../../../src/index.js#L1842)：`loaded: active.some(item => item.loaded.has(toolName))`；`active` 是 [src/index.js#L1767](../../../src/index.js#L1767) 的 `agentsOfPreset(presetId)`，即**宿主内存中该 Preset 的全部存活 Agent**（所有仍打开的会话、标签页与子代理）。面板本身没有会话维度。
- 列头提示写的是「已加载：当前会话已解锁」[src/client.js#L1616](../../../src/client.js#L1616)，与实现语义不符。

### D2 恢复启发式把「当时是常驻」误判成「已解锁」

- `restoreLoaded()` 在 native 视图下把「上一轮请求头 ∩ **当前**配置的 `deferred` 集合」直接记入 `state.loaded` [src/index.js#L956-L969](../../../src/index.js#L956-L969)。请求头只能证明「该工具出现在那一轮请求里」，无法区分「发请求时它本来就是常驻」与「它经 `tg_load_tools` 解锁」。
- 后果一：把工具从 `resident` 改成 `deferred` 之后，所有仍存活或被恢复、且最后一次请求头里还带着该工具的会话都会被记为已装载，**尽管它们从未调用过 `tg_load_tools`**。
- 后果二：`loaded` 的工具被排除出 `deny`，但仍留在 `deferred` 目录里 [src/core/policy.js#L97-L98](../../../src/core/policy.js#L97-L98)，于是出现「目录说它是按需工具、实际它仍在请求里」的反向不一致。

### 本次实测（2026-12-06，只读核验）

| 核验对象 | 结果 |
| --- | --- |
| `session-ab939fc5-…` 会话日志（zstd 解码） | 3 条 `request/header`，最后一次 29 个工具；`tg_load_tools` 仅调用 1 次；事件重放与 `tool-governance-state.json` 落盘条目均只有 `job_kill, job_list, job_output`。**该会话自身不贡献** `sidebar_open / visualize / async_parse_pdf / read_pdf / decompress / search_context / schedule_*` 的「已加载」 |
| 截图时刻生效配置 `tool-governance.json.bak`（`updatedAt 2026-12-06T02:00:44Z`） | standard 的 `deferred` 含 `decompress, search_context, sidebar_open, visualize, read_pdf, async_parse_pdf, schedule_*` 等 32 项（现行 `tool-governance.json` 已于 11:42 把 `decompress / search_context` 改回常驻） |
| `session-e29c3c6e-…`（09:57） | 最后一次请求头含 `sidebar_open, visualize, async_parse_pdf, read_pdf, decompress, search_context, maid_audit, enter_worktree`，**`tg_load_tools` 调用 0 次**；「请求头 ∩ 当时 deferred」正好等于截图中的「已加载」集合 |
| `schedule_*` 来源 | 未能直接证实：当日会话请求头均不含 `schedule_*`，但大量旧会话（如 12-04 的 `session-73fc317e`、`session-3a96eca1`）请求头含之；只要其中某个 Agent 仍在宿主内存存活，即按同一规则贡献徽标 |
| 状态接口 | `GET /api/plugins/tool-governance/state` 在无凭据的隔离浏览器中返回 `401`（符合 A12），因此未读取运行时存活列表 |

## 2. 目标与非目标

- **目标**
  1. 面板状态列只呈现**与配置决策相关、且不依赖会话维度**的信息。
  2. `state.loaded` 只承载**真实解锁证据**；请求头命中不再冒充解锁。
  3. 保持既有安全边界：会话内工具集只增不减、不破坏 Prompt Cache 前缀、不在会话中途卸载已装载工具。
- **非目标**
  1. 不改变 `deny` 的既有计算语义（`disabled ∪ (deferred \ 已暴露)`）。
  2. 不改配置 schema、状态文件格式与 HTTP 鉴权。
  3. 不为面板增加会话维度（面板保持 Preset 级配置面），也不新增任何运行态提示。

## 3. 方案

### 3.1 术语

| 名称 | 含义 | 来源 |
| --- | --- | --- |
| `loaded` | 该 Agent **经 `tg_load_tools` 真实解锁**的工具 | 事件重放（`tool/call` + `tool/ptc-dispatch`）、状态文件兜底 |
| `pinned` | 该 Agent 上一轮请求头里已存在、但当前配置为 `deferred` 的工具；**会话内钉住、保持暴露到会话结束** | `session.requestHeader().tools` ∩ 当前 `deferred` |
| `exposed` | `loaded ∪ pinned`，即当前不会被本层 `deny` 折叠的工具（仅插件内部使用） | 派生 |

### 3.2 P1 · 恢复语义拆分（`src/index.js`）

- `restoreLoaded()` 不再把请求头命中写入 `state.loaded`，改为写入新增的 `state.pinned`（仅 native 视图；PTC 视图请求头只含 `run_code`，本就不适用）。
- `state.loaded` 只由 `replayLoads()`（事件可读时）与状态文件兜底（事件不可读时）填充。
- `state.restored` 保持既有取值（`header+events` / `header` / `events` / `store` / `none`），另增 `state.pinnedRestored` 供排障日志使用。
- **行为不变**：钉住（`pinned`）的工具仍被排除出 `deny`，下一轮请求继续携带 —— 这与「会话中途不卸载已装载工具」的既有禁区一致，也避免前缀缓存抖动。

### 3.3 P2 · `deny` 计算（`src/core/policy.js`）

- `governanceSets()` 新增可选入参 `pinned`（缺省空集，保持向后兼容），与 `loaded` 一样排除出 `deny`；`deferred` 目录仍包含这些名字（现状不变）。
- P1 与 P2 **必须同批实现**，否则钉住工具会在下一轮被折叠，破坏前缀缓存并可能让模型突然失去正在使用的工具。

### 3.4 P3 · 面板呈现（`src/client.js`）

- **状态列只保留两枚徽标**：
  - 「豁免」（`item.exempt`）：注册在 agent 自有层，不受本插件治理。
  - 「自管」（`item.upstream`）：上游自管，由宿主按技能/状态放行，不受本插件按需折叠治理。
- **移除「已加载」徽标**（`current === 'deferred' && item.loaded` 分支）与**「已失效」徽标**（`item.stale` 分支）。
- **不新增任何运行态提示**：面板不显示会话维度信息，也不显示「仍有 N 个会话暴露」之类的聚合数字。
- 失效配置仍由顶部「清理失效（N）」按钮与计数体现（`staleCount`，[src/client.js#L1608-L1610](../../../src/client.js#L1608-L1610)），行级不再标注。
- 两处列头 title 同步修正：工具列改为「右侧标签标注豁免 / 自管」；状态列改为「豁免：agent 自有层，不受本插件治理；自管：上游自管，由宿主按技能/状态放行」。
- `/state` 行**不新增字段**；`loaded` 字段保留原样以兼容可能存在的外部消费者（面板不再使用它）。

### 3.5 P4 · 文档与测试

- 文档：`docs/spec.md`（§2.4 / §2.5 / A09 注记 / §4 排障）、`docs/design.md`（§5.2 / §6 排障）、`README.md`（已知限制）——本次已先行登记已知缺陷与本方案指针，实现后需再同步一次。
- 测试：`tests/plugin.test.mjs`、`tests/policy.test.mjs`、`tests/client.test.mjs`（见 `feature_list-v1.0.1.json`）。

## 4. 决策记录（2026-12-06 已确认）

| 编号 | 决策 | 结论 | 理由 |
| --- | --- | --- | --- |
| Q1 | 面板是否保留运行态提示 | **不保留**：移除「已加载」，也不新增聚合暴露提示 | 面板是 Preset 级配置面，会话级运行态放上去既不成立也无用；判断单个会话是否已解锁以该会话上下文为准 |
| Q2 | 请求头里已存在、但配置已改为 `deferred` 的工具，下一轮继续暴露还是立即折叠 | **继续暴露（钉住）** | 立即折叠会在会话中途改变工具集，违反「会话中途不卸载已装载工具」禁区并破坏 Prompt Cache 前缀 |
| Q3 | `/state` 是否新增 `exposedAgents` / `pinned` 字段 | **不新增**：`pinned` 仅作插件内部状态；`loaded` 字段保留原样兼容 | 面板不再消费运行态字段，最小化对外契约变动 |
| Q4 | 状态列是否保留「已失效」徽标 | **移除**，状态列严格只留「豁免」「自管」 | 用户明确要求；失效配置由顶部「清理失效（N）」按钮与计数体现 |
| Q5 | 是否按会话展开（列出是哪些会话） | **本轮不做** | 需要面板引入会话维度，超出本轮范围；如需要，另开专题 |

## 5. 风险与回退

- **风险 1**：把请求头命中移出 `loaded` 后若忘记同步 `deny` 计算，会导致这些工具在下一轮被折叠，破坏前缀缓存并可能让模型突然失去正在使用的工具。缓解：P1 与 P2 同批实现，并由「钉住工具下一轮仍在请求头」的用例兜底。
- **风险 2**：移除「已失效」徽标后，行级失效线索消失，只剩顶部按钮与计数。缓解：按钮与计数保留；`docs/design.md` §6 与 `docs/spec.md` §4 排障行说明该行为。
- **风险 3**：面板不再有任何运行态提示，「我改了配置为什么还扣着上下文」在界面上没有答案。缓解：排障文档明确「旧会话钉住的工具需新建会话或重启宿主才生效」；插件内部 `state.pinned` 可通过日志排查。
- **风险 4**：客户端徽标改版涉及渲染测试与深色主题 token。缓解：沿用既有 `styles.badge(TOKEN.ok)` / `TOKEN.warn` 与 `tests/client.test.mjs` 的 token 守护断言。
- **回退**：改动集中在 `restoreLoaded()`、`governanceSets()` 与客户端状态列三处，可按文件粒度回退；配置与状态文件格式不变，`/state` 契约不变，无需数据迁移。

## 6. 验收标准

1. 一个从未调用 `tg_load_tools`、但请求头含 `deferred` 工具的会话：`state.loaded` 不含该工具、`state.pinned` 含该工具；该会话下一轮请求**仍包含**该工具（行为不变）。
2. 真实解锁的会话：`loaded` 仍被正确恢复（native 事件重放 / PTC 双通道 / 状态文件兜底三条路径各自可用），已解锁工具不进 `deny`。
3. 面板状态列只渲染「豁免」「自管」两枚徽标；不再出现「已加载」「已失效」；两处列头 title 与实际一致；深浅主题配色正常。
4. 顶部「清理失效（N）」按钮与计数行为不变。
5. `npm test` 全绿，且新增用例覆盖上述 1–4。

## 7. 涉及文件

| 文件 | 改动 |
| --- | --- |
| `src/index.js` | `restoreLoaded()` 拆分 `loaded` / `pinned`；`state` 新增 `pinned` 与 `pinnedRestored`；`/state` 行字段不变 |
| `src/core/policy.js` | `governanceSets()` 接受可选 `pinned` 并同样排除出 `deny` |
| `src/client.js` | 状态列徽标改为「豁免」「自管」两枚，移除「已加载」「已失效」；工具列与状态列 title 同步修正 |
| `tests/plugin.test.mjs` / `tests/policy.test.mjs` / `tests/client.test.mjs` | 新增用例（见 `feature_list-v1.0.1.json`） |
| `docs/spec.md` / `docs/design.md` / `README.md` | 语义订正与已知限制登记（本次已做缺陷登记，实现后需再同步一次） |

## 8. 实现记录（2026-12-06）

### 8.1 改动落点（修正后行号）

| 文件 | 改动 | 位置 |
| --- | --- | --- |
| `src/core/policy.js` | `governanceSets()` 新增可选 `pinned` 入参；`deny` 判定改为 `!loaded.has(name) && pinned?.has(name) !== true` | [src/core/policy.js#L72-L75](../../../src/core/policy.js#L72-L75)（JSDoc）、[src/core/policy.js#L78](../../../src/core/policy.js#L78)（签名）、[src/core/policy.js#L101](../../../src/core/policy.js#L101)（判定） |
| `src/index.js` | `state` 新增 `pinned` / `pinnedRestored`；`restoreLoaded()` 把请求头命中写入 `state.pinned` 而非 `state.loaded`；`governanceSets` 调用传入 `pinned: state.pinned` | [src/index.js#L964-L976](../../../src/index.js#L964-L976)、[src/index.js#L1172](../../../src/index.js#L1172)、[src/index.js#L1336-L1339](../../../src/index.js#L1336-L1339)、[src/index.js#L1368](../../../src/index.js#L1368) |
| `src/client.js` | 状态列只渲染「豁免」「自管」两枚徽标（移除「已加载」「已失效」）；工具列与状态列 title 同步改写；行数不变 | [src/client.js#L1613](../../../src/client.js#L1613)、[src/client.js#L1616](../../../src/client.js#L1616)、[src/client.js#L1654-L1662](../../../src/client.js#L1654-L1662) |
| `tests/policy.test.mjs` | 新增 3 条：`pinned` 排除出 `deny` 且留在目录、无 `pinned` 入参行为不变、`pinned` 不复活 `disabled` | — |
| `tests/plugin.test.mjs` | 新增 3 条：请求头命中不计入 `loaded`（但保持暴露）、真实解锁仍恢复 `loaded`、状态文件不记录仅请求头出现的工具 | — |
| `tests/client.test.mjs` | 更新 upstream 行徽标断言（原「徽标列为空」改为「自管」）；新增 1 条状态列只渲染两枚徽标且列头 title 一致 | — |
| `docs/spec.md` / `docs/design.md` / `README.md` | 语义订正、缺陷改为「已修复登记」、排障行改写；两份文档中指向 `src/index.js` 与 `src/core/policy.js` 的行号引用按插入量整体平移（91 处引用全部在文件范围内，HTTP 路由类引用逐条核对命中对应 handler） | — |

### 8.2 已执行的验证

- `npm test`：248 条全绿（改动前 241 条），退出码 0。
- `node --check src/index.js src/core/policy.js src/client.js`：语法通过。
- `grep` 复核：`src/client.js` 已无 `item.loaded` / 「已加载」引用；`/state` 行构造未改动（`git diff` 证实），`pinned` 未出现在任何对外响应字段中。
- 文档行号引用：91 处全部在文件范围内；路由类引用（`/state`、`/summaries`、`/draft-tier`、`/draft-route`、`/summaries/draft`、`/initialize`、`/rescan`、`clean-stale`）逐条核对命中对应 handler。

### 8.3 重启后的实机验证（宿主 2026-12-06 20:33 重启）

插件以 `link:` 方式安装，宿主不会热重载已加载的 ESM。宿主已重启，以下为实机核验结果。

**已完成（无需登录凭据）**

- 新代码已生效：`src/index.js`（19:48:26）、`src/core/policy.js`（19:43:23）、`src/client.js`（19:50:36）的 mtime 均早于重启（会话 `session.lock` 20:32:39，重启后首个 `request/header` 20:33:07）。
- 真实解锁恢复：本会话重启后 `request/header`（seq=1237）含 43 个工具，与重启前最后一次（seq=887）集合一致并含 11 个 `browser_*`；`tg_load_tools({clusters:["auto:browser"]})` 回执 `loaded: []` / `alreadyLoaded: [11 个 browser_*]` → 这 11 个按 `loaded` 恢复，不是仅靠钉住。
- 无误记：本会话 43 个工具与 standard 的 `deferred` 集合求交只有 `browser_*`（真实解锁过），其余 deferred 工具全部正确折叠；另一存活会话 `session-3d3c435f…` 最后一次 header（28 工具）与 deferred 无交集。
- 状态文件未被无谓重写：上述 `alreadyLoaded` 回执后 `tool-governance-state.json` mtime 仍为 17:21:50（`record()` 仅在有真实 targets 时落盘）。

**补验完成（2026-12-06 21:30–21:50，经远程连接工具在同一宿主上执行）**

1. **钉住（pinned-only）在真实请求中的暴露**：恢复 `session-e29c3c6e-2da1-4c54-be0e-235d51e27fc6` 并发消息后，新 `request/header`（seq=31）仍含 7 个仍存在于宿主注册表的钉住工具（`async_parse_pdf` `enter_worktree` `exit_worktree` `maid_audit` `maid_opt_out` `read_pdf` `visualize`）；`sidebar_open` 已不在宿主注册表（`tool-removal` 事件、按需目录不含它、面板 `清理失效（1）` 三处一致），故不可暴露，属预期而非回归。`tool-governance-state.json` 未新增该会话条目。
2. **面板与 `/state`**：带登录态 `GET /api/plugins/tool-governance/state` 返回 200，行字段与 `src/index.js` 行构造一致（无 `exposedAgents` / `pinned`，`loaded` 保留）；面板在深色与浅色两套主题下截图核对：状态列只出现「自管」（18 枚）与「豁免」（`web_fetch`），「已加载」「已失效」各 0 处。
3. **端到端**：新建会话 `session-fbcc280c-26c5-4787-8c1d-16751d918c5b` 首轮 28 个工具 → `tg_load_tools({clusters:["visual"]})` → 下一轮 29 个工具（含 `visualize`）；顶部「清理失效（1）」与 stale 行一致，未点击以避免改写实时策略。

### 8.4 验收结论（2026-12-06）

F01–F06 全部通过，证据见 `docs/exec-plans/completed/feature_list-v1.0.1.json`。本里程碑归档，`docs/exec-plans/active/` 不再保留该计划。
