# Deferred Tool Loading 可行性与 Prompt Cache 断点调研

> **一句话定位**：记录 `dsh-tool-governance` 在「按需披露」路径上引发 Prompt Cache 前缀断裂的实测根因、DSH 原生 `deferLoading` 机制的可达边界，以及宿主与各 provider 对该机制的实现差异。
>
> **版本与证据口径**：2026-12-08 首版。全部结论来自本机 DSH `0.2.3-alpha.4` 源码核对（`~/.nvm/versions/node/v24.14.1/lib/node_modules/@deepseek-ai/dsh/`）、真实会话日志重算（`session-03e660f3-34a3-4fb0-a12b-d45630692d84`）、`amr-link.open-design.ai` 与 `api.deepseek.com` 两个端点的裸请求实测，以及一次宿主探针插件实测。不含私有凭据数据；凭据以语义占位符表示。

## 1 结论摘要

按需披露引发的缓存断裂源于工具数组的插入位置，而非工具定义体积；DSH 已提供可规避该问题的原生 `deferLoading` 机制，本插件当前未接入。

- **缓存断点根因**：工具清单按字典序排列，新解锁工具插入数组中部，前序缓存前缀自此失效。把新增工具追加到数组末尾可保持命中；插入中部则整段失效 [Appendix-A#Row-2] [Appendix-A#Row-3]。
- **机制可达性**：DSH 在 `dsh-llm`、`dsh-agent-loop`、`dsh-system-prompt`、`dsh-llm-deepseek` 四层已完整实现冻结清单与历史内工具变更，`deepseek-official` 路由的 `deepseek-flash` 模型已声明支持并实测生效 [Appendix-B#Row-1] [Appendix-B#Row-5]。
- **插件可介入点**：预设插件可在 `agent/created` 中通过 `agent.ctx.tools.register({ ...tool, deferLoading: true })` 为宿主已有工具补标记，标记会进入请求头 [Appendix-C#Row-1]。
- **主要障碍**：`restrict({ deny })` 会让工具从可见集合消失，触发 `tool-removal` 记录并使底层声明重建，缓存依然断裂；接入该机制须弃用 `restrict` 折叠路径 [src/../dsh-llm/lib/index.js#L777-L795]。
- **provider 差异**：`api.deepseek.com` 的 Anthropic 兼容端点接受 `defer_loading` 与 `tool_reference` 形态的 `tool_addition`，拒绝内联 `tool_definition` 与 `tool_removal`；`amr-link.open-design.ai` 网关对前者静默忽略 [Appendix-B#Row-2] [Appendix-B#Row-6]。

## 2 缓存断点的位置效应

缓存命中断点取决于工具数组首次出现差异的下标，与新增定义的字符体积无直接比例关系。

### 2.1 观测事实

该会话相邻两步在 4 秒内命中率由 96.7% 跌至 13.3%，期间仅发生一次工具解锁。

真实会话 `session-03e660f3` 第 1 轮第 18 步与第 19 步相隔 4 秒，命中率由 96.7% 降至 13.3% [Appendix-A#Row-1]。两步之间仅发生一次 `tg_load_tools` 调用，解锁 11 个 `browser_*` 工具。

前后两份请求头的比对结果为：既有 19 个工具定义逐字节相同、相对顺序完全保持，新增工具插入下标 6 至 16 [Appendix-A#Row-4]。该会话共发生 8 次命中率断崖，其中 4 次由工具解锁触发，合计重算 537,728 tokens，占该会话输入总量的 31.5% [Appendix-A#Row-5]。

### 2.2 端点对照实验

在 `amr-link.open-design.ai` 上以固定系统提示与消息序列做单变量对照，仅改变工具数组排列 [Appendix-A#Row-2]：

| 请求形态 | `cache_read_input_tokens` | 判定 |
| --- | ---: | --- |
| `[A, B]` 重复请求 | 1536 | 命中 |
| `[A, NEW, B]` 中部插入 | 0 | 全断 |
| `[A, B, NEW]` 末尾追加 | 1536 | 命中 |
| `[A, B, mmm_new]` 末尾追加且名字排序靠前 | 1536 | 命中 |

末行表明字典序位置不参与判定，决定因素是数组下标。恢复原数组后命中恢复为 1536，说明服务端未丢弃既有缓存条目，而是新前缀无法匹配。

**读图要点**：缓存断点由首次差异下标决定；同名工具在不同下标处的代价差异可达全部重算与零重算两个极端，与工具定义体积无关。

## 3 DSH 原生 deferred 机制的实现链

DSH 以「请求头冻结 + 历史内工具变更」规避插入位置问题，四层协作完成，任一环节缺失则整链不生效。

### 3.1 声明投影

投影层按路由能力二选一：支持则保留清单并标记，不支持则剥离标记后全量发送。

`projectToolUpdates()` 在路由支持时保留有效工具清单，并把仅有历史新增记录的工具以 `deferLoading: true` 并入声明 [src/../dsh-llm/lib/index.js#L765-L772]。路由不支持时该函数直接把 `deferLoading` 字段剥离后全量发送 [src/../dsh-llm/lib/index.js#L813-L821]。

### 3.2 变更记录生成

工具集差分被写成历史消息；其中移除记录会强制重建声明基线。

`dsh-agent-loop` 在请求头变化时比较工具名集合，为新增项生成 `tool-addition`、为消失项生成 `tool-removal`，作为 `developer` 角色消息追加到会话 [src/../dsh-agent-loop/lib/index.js#L1058-L1072]。`tool-removal` 会使 `rebaseAdditionOnlyHistory()` 置 `reset = true` 并重建底层声明基线 [src/../dsh-llm/lib/index.js#L777-L795]。

### 3.3 声明携带标记

标记从注册入口一路透传到提示组装，中途不被丢弃。

`dsh-system-prompt` 在组装工具 schema 时保留 `deferLoading` 字段 [src/../dsh-system-prompt/lib/index.js#L650-L655]；`dsh-tools` 的注册入口接受该选项 [src/../dsh-tools/lib/index.js#L336]。

### 3.4 线路编码

直连适配器把内部字段编码为 Anthropic 兼容端点认可的报文形态。

- **能力声明**：默认模型表中 `deepseek-flash` 声明 `systemPromptUpdate: "in-history"` 与 `toolUpdate: "addition-only"` [src/../dsh-llm-deepseek/lib/index.js#L24-L31]。
- **定义标记**：发包时把 `deferLoading` 编码为 `defer_loading` [src/../dsh-llm-deepseek/lib/index.js#L1900]。
- **变更记录**：把历史新增编码为 `tool_addition` + `tool_reference` [src/../dsh-llm-deepseek/lib/index.js#L1807-L1812]。
- **beta 头**：检测到工具变更块时附加 `mid-conversation-tool-changes-2026-07-01` [src/../dsh-llm-deepseek/lib/index.js#L2373] [src/../dsh-llm-deepseek/lib/index.js#L627]。

**读图要点**：该链路的核心约束是「顶层清单不变、变更只进历史」，因此 `tool-removal` 是唯一的破坏点；接入方必须保证工具集合单向增长。

## 4 插件侧可达性

预设插件具备为宿主工具补 `deferLoading` 标记的能力，但需改变现有的折叠实现方式。

### 4.1 实测方法

探针插件在 Agent 创建时逐项重注册工具，其后核验请求头是否携带标记。

以 file 方式挂载探针插件，在 `agent/created` 事件中对 `ctx.tools.getAll(agent)` 的每一项执行 `agent.ctx.tools.register({ ...tool, deferLoading: true })`。探测结果与随后的请求头如下 [Appendix-C#Row-1]：

```
[ta-probe] registered=22 afterDefer=22/22
request/header seq=12 tools=24 deferred=22
```

22 个工具获得标记并进入请求头；未被标记的 `web_fetch` 与 `web_search` 在 `agent/created` 触发时尚未注册。

### 4.2 与现有实现的冲突

现有折叠路径与延迟机制互斥：折叠产生移除记录，反而抵消延迟带来的缓存收益。

`restrict(filter)` 仅接受 `allow` 与 `deny` 两个维度，没有延迟语义 [src/../dsh-tools/lib/index.js#L571-L586]。工具从可见集合消失会被 `dsh-agent-loop` 识别为 `tool-removal`，进而触发基线重建，缓存收益归零 [src/../dsh-llm/lib/index.js#L777-L795]。

本插件当前在 `applyAgentOnce()` 中通过 `state.agent.ctx.tools.restrict({ deny: [...deny].sort() })` 实现折叠 [src/index.js#L1673]，与该机制互斥。

### 4.3 可达条件

| 条件 | 现状 | 说明 |
| --- | --- | --- |
| 路由声明 `toolUpdate` | 仅 `deepseek-official` 的 `deepseek-flash` 满足 | `opendesign` 等自定义路由的 `compat` 为空 |
| 配置可写入 `compat` | 否 | 路由级 `withhold` 字段被静默跳过 [src/../dsh-llm-pi-ai/lib/index.js#L670] |
| 折叠方式 | 需从 `restrict` 改为 `deferLoading` | 两者不可混用 |
| 工具集合单调性 | 需保证只增不减 | 任一 `tool-removal` 即重建基线 |

**读图要点**：可行路径存在，但前提是接受「仅支持的 provider 生效、其余 provider 退回现有折叠方式」的双轨实现。

## 5 Provider 支持差异

同一机制在不同 provider 上的实现程度不同，判定依据是端点实测与模型元数据。

### 5.1 官方 DeepSeek

`GET https://api.deepseek.com/models` 返回的 `api_capabilities.anthropic_messages` 声明如下 [Appendix-B#Row-5]：

| 模型 | `system_prompt_update` | `tool_update` |
| --- | --- | --- |
| `deepseek-flash` | `in-history` | `addition-only` |
| `deepseek-v4-pro` | `leading-only` | `leading-only` |

行为差异经行为实测确认：对 `deepseek-flash` 声明 `defer_loading: true` 后模型不再调用该工具；对 `deepseek-v4-pro` 作同样声明后模型仍调用 [Appendix-B#Row-3]。

报文形态的接受边界为：`tool_addition` + `tool_reference` 返回 200 且工具生效；`tool_addition` + 内联 `tool_definition` 返回 422 `unknown variant \`tool_definition\`, expected \`tool_reference\``；`tool_removal` 返回 422 `unknown variant \`tool_removal\`` [Appendix-B#Row-2]。

### 5.2 opendesign 网关

该网关接受报文但不实现语义，判定依据是输入 token 数而非 HTTP 状态码。

`amr-link.open-design.ai` 对同类报文静默忽略：声明 `defer_loading: true` 后工具仍被调用，冷启动输入 token 数与未声明时相同（2121 对 2121）；仅在历史中内联定义的未预声明工具不会生效 [Appendix-B#Row-6]。

### 5.3 pi-ai 适配器

经 pi-ai 转发的请求只有占位工具携带标记，工具定义本身不带该字段。

`dsh-llm-pi-ai` 的 Anthropic 通道仅在占位工具处发出 `defer_loading`，工具定义转换函数不输出该字段 [src/../@earendil-works/pi-ai/dist/api/anthropic-messages.js#L1400-L1436]。其默认兼容值 `supportsMidConvoToolAdditions` 为 `false` [src/../@earendil-works/pi-ai/dist/api/openai-completions.js#L1263]。

**读图要点**：该机制的生效范围由 provider 声明与端点实现共同决定；`dsh-llm-deepseek` 直连官方端点时可用，经网关转发时不可用。

## 6 排障指引

| 症状 | 机制诱因 | 排查步骤 |
| --- | --- | --- |
| 会话中解锁工具后命中率断崖下降 | 新工具按字典序插入数组中部，前缀自此失效 [Appendix-A#Row-4] | 比对相邻两次 `request/header` 的 `tools` 数组首次差异下标；下标越小损失越大 |
| 在自定义路由配置 `compat.supportsMidConvoToolChanges` 后无任何报错 | 路由级 `withhold` 字段由 `continue` 跳过，模型级字段才走 `invalid()`；启动期使用 `deferred` 校验不拦截 [src/../dsh-llm-pi-ai/lib/index.js#L670] [src/../dsh-llm-pi-ai/lib/index.js#L674-L680] [src/../dsh-llm-pi-ai/lib/index.js#L3401] | 以 `ctx.llm.resolveModelInfo(provider, model).toolUpdate` 读取实际生效值，而非检查配置文件 |
| 给工具加 `deferLoading` 后无效 | 路由的 `toolUpdate` 为 `undefined` 时该字段被剥离 [src/../dsh-llm/lib/index.js#L813-L821] | 先确认 `resolveModelInfo().toolUpdate` 有值，再确认工具集合无 `tool-removal` |
| 网关侧 `defer_loading` 无效果 | 网关未实现该语义，报文被静默丢弃 [Appendix-B#Row-6] | 以冷启动输入 token 数是否变化判定，而非以 HTTP 状态码判定 |

## 附录

### Appendix-A 会话与端点实测数据

| 编号 | 项目 | 数据 |
| --- | --- | --- |
| Row-1 | `session-03e660f3` 第 1 轮步骤 18/19 | `input 1916 / cacheRead 56960`（96.7%）→ `input 53605 / cacheRead 8192`（13.3%） |
| Row-2 | 端点插入位置对照 | 中部插入 `cacheRead=0`；末尾追加 `cacheRead=1536` |
| Row-3 | 部分前缀命中 | 5 工具第 4 位插入 → `input 1139 / cacheRead 2048`；恢复原数组 → `cacheRead 2944` |
| Row-4 | 请求头差分 | 既有 19 工具零修改、顺序保持；新增 11 工具占据下标 6–16；字符数 16,374 → 26,846 |
| Row-5 | 全会话断点 | 8 次断崖合计 1,546,112 tokens；4 次工具解锁合计 537,728（31.5% of input 1,706,487）；整体命中率 99.21% |

### Appendix-B Provider 实测

| 编号 | 项目 | 结果 |
| --- | --- | --- |
| Row-1 | `deepseek-flash` 冻结清单 | 声明 deferred 后重复请求命中 1920；中途加载后命中 2048，未击穿 |
| Row-2 | 报文形态接受度 | `tool_reference` → 200 且生效；内联 `tool_definition` → 422；`tool_removal` → 422 |
| Row-3 | 模型行为差异 | `flash` 标记 deferred 后不调用；`v4-pro` 标记后仍调用 |
| Row-4 | beta 头 | `inline-tools-2026-09-15` → 200（接受但不等价于块被解析） |
| Row-5 | `/models` 元数据 | `flash` = `in-history` / `addition-only`；`v4-pro` = `leading-only` / `leading-only` |
| Row-6 | opendesign 网关 | `defer_loading` 无效（2121 对 2121）；内联定义未预声明时不生效；`tool_removal` 200 但静默忽略 |

### Appendix-C 探针实测

| 编号 | 项目 | 结果 |
| --- | --- | --- |
| Row-1 | 预设插件补标记 | `registered=22 afterDefer=22/22`；请求头 `tools=24 deferred=22`；未覆盖 `web_fetch`、`web_search`（注册晚于事件触发） |

### 修订记录

- `README.md#L12 与 docs/design.md §3 声明「全程保护 Prompt Cache 不失效」 → 该声明在按需披露路径下不成立：解锁工具按字典序插入数组中部会使前缀失效 → 依据：[Appendix-A#Row-1]、[Appendix-A#Row-4] 及 `src/index.js#L1673` 的 `restrict({ deny })` 折叠路径`
- `前期判断「插件层面无法实现 deferLoading 标记，须修改宿主或自写适配器」 → 预设插件可在 agent/created 中重注册工具并携带 deferLoading，标记可进入请求头 → 依据：[Appendix-C#Row-1]、[src/../dsh-tools/lib/index.js#L336]、[src/../dsh-agent-loop/lib/index.js#L1058-L1072]`
- `前期判断「配置写入 supportsMidConvoToolChanges 会直接抛错」 → 路由级该字段被静默跳过、不抛错；模型级才抛错，且启动期 deferred 校验不拦截 → 依据：[src/../dsh-llm-pi-ai/lib/index.js#L670]、[src/../dsh-llm-pi-ai/lib/index.js#L674-L680]、[src/../dsh-llm-pi-ai/lib/index.js#L3401]`
