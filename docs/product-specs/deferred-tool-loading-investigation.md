# Deferred Tool Loading 可行性与 Prompt Cache 断点调研

> **一句话定位**：记录 `dsh-tool-governance` 在「按需披露」路径上引发 Prompt Cache 前缀断裂的实测根因、DSH 原生 `deferLoading` 机制的可达边界，以及宿主与各 provider 对该机制的实现差异。
>
> **版本与证据口径**：2026-12-08 二次源码核对与实测修订。全部结论来自本机 DSH `0.2.3-alpha.4` 源码核对（`~/.nvm/versions/node/v24.14.1/lib/node_modules/@deepseek-ai/dsh/`，含 `dsh-llm`、`dsh-agent-loop`、`dsh-session-store`、`dsh-llm-deepseek`、`dsh-llm-pi-ai`、`dsh-system-prompt`、`dsh-tools`）、真实会话日志重算（含 `session-03e660f3-34a3-4fb0-a12b-d45630692d84` 与 10 场 `deepseek-official / deepseek-flash` 治理会话共 17 次 `tg_load_tools` 解锁）、`projectToolUpdates()` 本地调用实测、`amr-link.open-design.ai` 与 `api.deepseek.com` 两个端点的裸请求实测，以及一次宿主探针插件实测。不含私有凭据数据；凭据以语义占位符表示。

## 1 结论摘要

按需披露引发的缓存断裂仅发生在 `toolUpdate` 未启用路由；在已声明 `toolUpdate: "addition-only"` 的路由（`deepseek-official / deepseek-flash`）下，本插件现有 `restrict({ deny })` 冷启动折叠加单调解锁已由 DSH 自动转译为原生 `defer_loading` + `tool_addition`，实测 17/17 次解锁均未击穿缓存（92.2%–99.8% 命中率），无需在插件侧改写为双轨 `deferLoading`。

- **缓存断点根因**：在 `toolUpdate` 未声明的路由上，工具清单按字典序排列，新解锁工具插入数组中部，前序缓存前缀自此失效。把新增工具追加到数组末尾可保持命中；插入中部则整段失效 [Appendix-A#Row-2] [Appendix-A#Row-3]。
- **现状路径实测结论**：在 `deepseek-official / deepseek-flash` 下，本插件现有 `restrict({ deny })` 首轮前折叠 + 会话内单调解锁不会产生 `tool-removal`，每次解锁自动生成 `tool-addition` 并由 `projectToolUpdates()` 以 `deferLoading: true` 追加至 `tools` 末尾 [src/../dsh-agent-loop/lib/index.js#L1058-L1068] [src/../dsh-llm/lib/index.js#L766-L772] [Appendix-D#Row-1]。对本机 10 场真实 `deepseek-flash` 会话的 17 次解锁统计显示，解锁当步缓存命中率全部维持在 **92.2%–99.8%**（含单次解锁 11 个浏览器工具 96.4%、11 万 token 上下文连续 4 次解锁 99.4%–99.8%）[Appendix-D#Row-2]。
- **首轮预标 `deferLoading: true` 不可行**：预设插件虽可在 `agent/created` 补首轮标记 [Appendix-C#Row-1]，但 `dsh-agent-loop` 仅按工具名集合差分、不感知 `deferLoading` 翻转，且改写工具定义会触发 `dsh-session-store` 的 `redeclared` 基线重置 [src/../dsh-session-store/lib/index.js#L540-L552]，当前宿主无插件侧激活闭环。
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

### 3.2 变更记录生成与基线维护

工具集差分仅按工具名生成历史消息；移除记录与同名重声明均会强制重建声明基线。

`dsh-agent-loop` 在存在基线请求头（`baseline !== undefined`）且新请求头变化时，仅比较前后工具名集合（`previousNames` 与 `currentNames`），为新增名生成 `tool-addition`、为消失名生成 `tool-removal`，作为 `developer` 角色消息追加到会话；该差分不检查 `deferLoading` 等字段变化 [src/../dsh-agent-loop/lib/index.js#L1058-L1077]。

基线重置有两处独立触发点：一是 `tool-removal` 会使 `rebaseAdditionOnlyHistory()` 置 `reset = true` 并重建底层声明基线 [src/../dsh-llm/lib/index.js#L777-L795]；二是 `dsh-session-store` 在消费新 `request/header` 时检测同名工具的序列化文本是否变化（`redeclared`），一旦变化即重置 `baselineSeq` 与 `history` [src/../dsh-session-store/lib/index.js#L540-L552]。

### 3.3 声明携带标记

标记从注册入口一路透传到提示组装，中途不被丢弃。

`dsh-system-prompt` 在组装工具 schema 时保留 `deferLoading` 字段 [src/../dsh-system-prompt/lib/index.js#L650-L655]；`dsh-tools` 的注册入口接受该选项 [src/../dsh-tools/lib/index.js#L336]。

### 3.4 线路编码

直连适配器把内部字段编码为 Anthropic 兼容端点认可的报文形态。

- **能力声明**：默认模型表中 `deepseek-flash` 声明 `systemPromptUpdate: "in-history"` 与 `toolUpdate: "addition-only"` [src/../dsh-llm-deepseek/lib/index.js#L24-L31]。
- **定义标记**：发包时把 `deferLoading` 编码为 `defer_loading` [src/../dsh-llm-deepseek/lib/index.js#L1900]。
- **变更记录**：把历史新增编码为 `tool_addition` + `tool_reference` [src/../dsh-llm-deepseek/lib/index.js#L1807-L1812]。
- **beta 头**：检测到工具变更块时附加 `mid-conversation-tool-changes-2026-07-01` [src/../dsh-llm-deepseek/lib/index.js#L2373] [src/../dsh-llm-deepseek/lib/index.js#L627]。

**读图要点**：该链路的核心约束是「顶层声明不变、变更只进历史且单向增长」；`tool-removal` 与同名工具重声明（`redeclared`）都会触发基线重建，且 `tool-addition` 仅在工具名首次进入可见集时由 `dsh-agent-loop` 自动生成。

## 4 插件侧可达性

预设插件可为宿主工具补首轮 `deferLoading` 标记，但当前 DSH 未提供插件侧激活已预标工具的闭环入口；现有 `restrict` 单调解锁路径则已自然对接 `tool-addition`。

### 4.1 实测方法

探针插件在 Agent 创建时逐项重注册工具，其后核验首轮请求头是否携带标记。

以 file 方式挂载探针插件，在 `agent/created` 事件中对 `ctx.tools.getAll(agent)` 的每一项执行 `agent.ctx.tools.register({ ...tool, deferLoading: true })`。探测结果与随后的请求头如下 [Appendix-C#Row-1]：

```
[ta-probe] registered=22 afterDefer=22/22
request/header seq=12 tools=24 deferred=22
```

22 个工具获得标记并进入请求头；未被标记的 `web_fetch` 与 `web_search` 在 `agent/created` 触发时尚未注册。该探针仅验证了首轮声明携带标记，未验证会话中途的激活路径。

### 4.2 两条路径的机制边界与阻塞点

现有 `restrict` 折叠路径并非与 `toolUpdate` 互斥；真正尚未闭环的是「首轮预标 `deferLoading: true` → 中途无损激活」链路。

- **现有 `restrict({ deny })` 冷启动折叠 + 单调解锁**：本插件在首轮请求前挂载 `restrict({ deny })`（`baseline === undefined`），会话内解锁仅缩小 `deny`、不移除已可见工具 [src/index.js#L1673]。因此正常会话不会生成 `tool-removal`，每次解锁都会由 `dsh-agent-loop` 生成 `tool-addition` [src/../dsh-agent-loop/lib/index.js#L1058-L1068]。在 `toolUpdate: "addition-only"` 路由下，`toolDeclarations()` 会自动把新增工具以 `deferLoading: true` 追加到顶层 `tools` 末尾，并在历史保留 `tool-addition` [src/../dsh-llm/lib/index.js#L766-L772] [Appendix-D#Row-1]；实测 `deepseek-flash` 服务端不将 `defer_loading: true` 计入消息前的前缀哈希，解锁当步缓存命中率仍保持 92.2%–99.8%（10 场会话 17/17 次无断崖）[Appendix-D#Row-2]。仅在首轮之后新增 `deny` 或卸载工具时才会触发 `tool-removal` 基线重建。
- **首轮预标 `deferLoading: true` 路径的激活阻塞**：`projectToolUpdates()` 明确要求显式预标的 `deferLoading: true` 工具必须经由历史 `tool-addition` 才能激活 [src/../dsh-llm/lib/index.js#L802] [src/../dsh-llm/lib/index.js#L835-L849]。若插件在解锁时把工具重注册为 `deferLoading: false`，由于工具名早已存在于 `baseline.tools` 中，`dsh-agent-loop` 不会生成 `tool-addition` [src/../dsh-agent-loop/lib/index.js#L1058-L1068]，且定义文本变化会触发 `dsh-session-store` 的 `redeclared` 分支直接清空并重置 `history` [src/../dsh-session-store/lib/index.js#L540-L552]。当前 DSH 未向插件提供「保持工具声明不变、仅向会话写入 `tool-addition` 以激活已预标工具」的公开 API。

### 4.3 可达条件

| 条件 | 现状 | 说明 |
| --- | --- | --- |
| 路由声明 `toolUpdate` | 官方适配器仅 `deepseek-flash` 满足；`pi-ai` 需模型 `compat` 开启 | 未声明路由会被剥离 `deferLoading` 并按字典序全量发送 |
| 配置可写入 `compat` | 路由级不可写 | 路由级 `withhold` 字段被静默跳过 [src/../dsh-llm-pi-ai/lib/index.js#L670] |
| 现有 `restrict` 单调解锁对接 `tool-addition` | 已自然触发（无 `tool-removal`） | 仅需保证首轮之后不对已可见工具新增 `deny`；解锁当轮 `tools` 末尾追加声明 |
| 首轮预标 `deferLoading: true` 的中途激活 | **未闭环** | 缺少不触发 `redeclared` 且能产出 `tool-addition` 的插件激活入口 |

**读图要点**：本插件现有 `restrict` 单调解锁路径在 `addition-only` 路由下已实现零缓存击穿，无需另建「双轨 `deferLoading`」机制；未声明 `toolUpdate` 路由的缓存断崖属于路由/模型侧能力缺口，无法通过在插件侧改用 `register({ deferLoading: true })` 绕过。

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

`dsh-llm-pi-ai` 已按 `compat` 开关映射多协议 `toolUpdate`，但顶层声明会刻意过滤 `deferLoading: true` 并改由历史消息承载变更。

`conversationUpdates()` 按模型 `compat` 映射三种协议能力：`anthropic-messages` + `supportsMidConvoToolChanges` 映射 `in-history`、`openai-completions` + `supportsMidConvoToolAdditions` 映射 `addition-only`、`openai-responses` / `azure-openai-responses` / `openai-codex-responses` + `supportsAdditionalTools || supportsToolSearch` 映射 `addition-only` [src/../dsh-llm-pi-ai/lib/index.js#L828-L830]。发送请求时，`toolsOf()` 会刻意过滤掉 `deferLoading: true` 的工具 [src/../dsh-llm-pi-ai/lib/index.js#L1322-L1324]，改由 `appendDeveloper()` 在历史消息中承载 `tool-addition` / `tool-removal` [src/../dsh-llm-pi-ai/lib/index.js#L1349-L1355]；同时 `openai-completions` 默认 `supportsMidConvoToolAdditions` 为 `false` [src/../@earendil-works/pi-ai/dist/api/openai-completions.js#L1263]，自定义路由亦无法在路由级覆写 `compat`。

**读图要点**：`dsh-llm-pi-ai` 并非未实现 `toolUpdate`，而是采用「顶层滤除 `deferLoading`、历史承载变更」的编码路线，且受限于默认 `compat` 关闭与自定义路由无法配置。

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

### Appendix-D 现状路径实测验证（2026-12-08）

| 编号 | 项目 | 数据 |
| --- | --- | --- |
| Row-1 | `projectToolUpdates()` 本地调用对照 | 输入 `[alpha, middle, zeta]` + `tool-addition(middle)`：`addition-only` 输出 `[alpha, zeta, middle(deferLoading:true)]` 且保留 `developer` 块；`undefined` 输出 `[alpha, middle, zeta]` 且移除 `developer` 块；预标 `middle(deferLoading:true)` 无 `tool-addition` 时保持 `deferLoading:true` 未激活 |
| Row-2 | 10 场 `deepseek-official / deepseek-flash` 真实会话（17 次解锁，`tool-removal = 0`） | 17/17 次解锁当步均无缓存击穿，命中率 **92.2%–99.8%**：代表样本 `session-f07d3ddf` 解锁 4 个浏览器工具 `cacheRead 43,008 (99.5%) → 43,648 (97.1%)`、解锁 `maid_put` `119,936 (98.3%) → 123,520 (99.7%)`；`session-1cd9c70c` 单次解锁 11 个浏览器工具 `81,792 (98.4%) → 84,224 (96.4%)`；`session-49bda1c6` 连续 4 次解锁 `108,928 (99.6%) → 109,696 (99.7%) → 110,336 (99.8%) → 110,720 (99.7%) → 113,280 (99.4%)`；`session-ac19f55a` 解锁 `plugin_manager` `160,128 (93.4%) → 171,776 (99.6%)` |
| Row-3 | 对照异常样本 `session-9d4d9900` | `seq=428` 由 `deepseek-official / deepseek-flash` 切换至 `opendesign / minimax-m4`（`toolUpdate = undefined`），随后 3 次解锁命中率跌至 `0.8%`、`8.8%`、`8.5%`，印证断崖由路由是否声明 `toolUpdate` 决定 |

### 修订记录

- `README.md#L12 与 docs/design.md §3 声明「全程保护 Prompt Cache 不失效」 → 该声明在按需披露路径下不成立：解锁工具按字典序插入数组中部会使前缀失效 → 依据：[Appendix-A#Row-1]、[Appendix-A#Row-4] 及 `src/index.js#L1673` 的 `restrict({ deny })` 折叠路径`
- `前期判断「插件层面无法实现 deferLoading 标记，须修改宿主或自写适配器」 → 预设插件可在 agent/created 中重注册工具并携带 deferLoading，标记可进入请求头 → 依据：[Appendix-C#Row-1]、[src/../dsh-tools/lib/index.js#L336]、[src/../dsh-agent-loop/lib/index.js#L1058-L1072]`
- `前期判断「配置写入 supportsMidConvoToolChanges 会直接抛错」 → 路由级该字段被静默跳过、不抛错；模型级才抛错，且启动期 deferred 校验不拦截 → 依据：[src/../dsh-llm-pi-ai/lib/index.js#L670]、[src/../dsh-llm-pi-ai/lib/index.js#L674-L680]、[src/../dsh-llm-pi-ai/lib/index.js#L3401]`
- `首版 §1/§4.2 宣称「restrict({ deny }) 会触发 tool-removal 且与原生 deferLoading 互斥，须弃用 restrict 改用 register({ deferLoading: true })」 → 首轮前 restrict({ deny }) 折叠加会话内单调解锁不会产生 tool-removal，反而在 addition-only 路由下自动触发 tool-addition；真正未闭环的是首轮预标 deferLoading: true 后的解锁激活——dsh-agent-loop 仅按工具名差分不产出 tool-addition，且翻转 deferLoading 会触发 dsh-session-store 的 redeclared 重置基线 → 依据：[src/../dsh-agent-loop/lib/index.js#L1058-L1077]、[src/../dsh-session-store/lib/index.js#L540-L552]、[src/../dsh-llm/lib/index.js#L766-L772]、[src/../dsh-llm/lib/index.js#L802]`
- `首版 §5.3 将 pi-ai 描述为「工具定义转换函数不输出 defer_loading，转发时不可用」 → dsh-llm-pi-ai 的 conversationUpdates() 已映射 anthropic-messages / openai-completions / openai-responses 系列的 toolUpdate，其 toolsOf() 刻意过滤 deferLoading: true 并改由 appendDeveloper() 在历史消息承载变更；实际受限于默认 compat 关闭与路由级不可覆写 → 依据：[src/../dsh-llm-pi-ai/lib/index.js#L828-L830]、[src/../dsh-llm-pi-ai/lib/index.js#L1322-L1324]、[src/../dsh-llm-pi-ai/lib/index.js#L1349-L1355]`
