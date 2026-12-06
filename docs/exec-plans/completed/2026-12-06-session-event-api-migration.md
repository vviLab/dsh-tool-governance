# 方案 · 会话事件读取迁离 deprecated API（`evaluateState` 增量投影优先）

> 状态：**已完成并归档（2026-12-07）**：自动化回归 259 条全绿，F01–F05 全部通过；F05 步骤 3 已在隔离 DSH_HOME 的真实 `dsh headless` 宿主上补验，恢复主通道确认走 `evaluateState`（见 §6）。决策点已于 2026-12-06 与用户确认（见 §4），对应验收清单见 [feature_list-v1.0.2.json](feature_list-v1.0.2.json)，验收交接见 [2026-12-07-v1.0.2-acceptance.md](../../handoffs/2026-12-07-v1.0.2-acceptance.md)。
>
> 触发：复核 v1.0.1 长期遗留项时，核查本机 `@deepseek-ai/dsh` 源码发现上游已落地 `ReadonlySessionData.evaluateState(definition)` 与 `Session.readEvents()` 两条非 deprecated 读取通道，原 [docs/design.md](../../design.md#L85-L86) 中「无替代异步接口」的判断已过时，可彻底消除对已弃用同步 `snapshotEvents()` 的强依赖。
>
> 本文 §1 的行号对应**迁移前**源码（基线提交 `26aa228`）。

## 1. 背景与上游源码证据

### 1.1 现状调用点

- 本插件仅在 [src/index.js#L821-L844](../../../src/index.js#L821-L844) 的 `sessionEvents(session)` 一处读取历史事件流，仅由 `attachAgent()` 中的 `restoreLoaded(state)`（[src/index.js#L941-L1005](../../../src/index.js#L941-L1005)）在 Agent 附着时调用一次。
- `attachAgent()` 本身是 `async` 函数，且宿主在首轮请求声明工具前会 `await` `agent/created` 事件（[src/index.js#L1383-L1391](../../../src/index.js#L1383-L1391)）。
- 当前 `sessionEvents()` 仅探测 `session.snapshotEvents()` 与自定义 `session.events()`；一旦上游移除已弃用的 `snapshotEvents()`，事件重放将整体退化至状态文件兜底，导致 PTC 子代理与未落盘分叉会话的解锁恢复失效。

### 1.2 本机 DSH 上游接口核查（2026-12-06）

核查 `@deepseek-ai/dsh` 内置的 `@deepseek-ai/dsh-session` 与 `@deepseek-ai/dsh-session-data` 源码，确认以下接口契约：

| 接口 | 来源 | 状态与特性 |
| --- | --- | --- |
| `Session.snapshotEvents()` / `ownEvents()` / `eventAt()` | `dsh-session/src/session.ts` | 均标注 `@deprecated`（禁止新增调用，计划逐步移除同步全量物化） |
| `Session.readonlyView().evaluateState(definition)` | `dsh-session-data/src/data.ts`、`data-array.ts` | 同步增量状态折叠；宿主以 `definition` **对象引用**为键缓存 `{ state, seq }`，后续调用仅应用新增事件；标注为过渡期主读法（*interim main read*） |
| `Session.readEvents(fromSeq?, toSeqExclusive?)` | `dsh-session/src/session.ts` | 官方异步读事件接口，返回 `Promise<readonly SessionEvent[]>`，语义与 `snapshotEvents()` 等价 |
| `Session.toolHistory()` | `dsh-session/src/session.ts` | 面向 LLM 请求层的工具注册表投影，不含 `tg_load_tools` 的调用参数与回执，不适用于解锁重放 |

`SessionStateDefinition` 精确签名：

```ts
export interface SessionStateDefinition<K extends string, S> {
  readonly key: K
  readonly init: (header: SessionHeader, inheritedEventCount: SessionLogOffset) => S
  readonly apply: (state: S, event: SessionEvent) => S
}
```

## 2. 目标与非目标

- **目标**
  1. 将 `tg_load_tools` 历史解锁重放改造为模块级单例 `SessionStateDefinition`（增量纯函数折叠），优先经 `session.readonlyView().evaluateState(definition)` 读取，实现零全量拷贝与宿主级增量缓存。
  2. 将 `session.readEvents()` 纳入次选异步回退通道，确保即便上游后续演进或调整 `evaluateState()`，插件仍不回退到 deprecated API。
  3. 保留 `snapshotEvents()` → `events()` → `tool-governance-state.json` 兼容回退链，确保旧版 DSH 与自定义 Session 零回归。
  4. 同步更新 `docs/design.md`、`docs/spec.md`、`README.md` 与 `AGENTS.md`，清除已过时的「无替代异步接口」限制说明。
- **非目标**
  1. 不改动 `loaded` / `pinned` 拆分语义、`governanceSets()` 的 `deny` 计算、配置 Schema、状态文件格式及 `/state` HTTP 契约。
  2. 不改动 Web 设置面板 UI 与提示词注入逻辑。
  3. 不在本次强绑定上游尚未定型的「按 key 注册的 projection registry」。

## 3. 方案

### 3.1 P1 · 单例增量状态折叠器（`src/core/sessions.js`）

- 新增导出单例 `LOADED_STATE_DEFINITION`（`key: 'tool-governance:loaded'`）与辅助解包函数 `materializeLoadedFold(foldState, expand)`：
  - **为什么必须单例且与 `presetId` 解耦**：宿主按 `definition` 对象引用缓存折叠结果（`this.folds.set(definition, { state, seq })`）。若每次按 `presetId` 动态构造闭包对象，会破坏缓存命中并在宿主侧堆积重复条目。
  - **状态结构**（纯数据、只读约定）：
    ```js
    {
      loaded: Set<string>,          // 从结果正文 loaded / alreadyLoaded 直接提取的明确工具名
      unexpandedArgs: unknown[],    // 成功调用但缺少结果正文时保留的原始 arguments，留待外部 expand
      pendingCalls: Map<string, unknown>, // 尚未配对 tool/result 的 native tg_load_tools 调用
    }
    ```
  - **单遍转移规则 `apply(state, event)`**：
    - 非对象或与 `tg_load_tools` 无关的事件（99.9%+）：直接 `return state`（零分配）。
    - `event.type === 'tool/call'` 且 `data.name === 'tg_load_tools'` 且 `typeof data.callId === 'string'`：浅拷贝 `pendingCalls`，登记 `callId -> data.arguments`。
    - `event.type === 'tool/result'` 且 `data.message.source.callId` 命中 `pendingCalls`：浅拷贝移除该 `callId`；若 `data.message.isError !== true`，尝试用 `resultBody(data.message)` 提取正文——有正文则把 `loaded` / `alreadyLoaded` 并入新 `loaded` 集合，无正文则把 `arguments` 追加到新 `unexpandedArgs`。
    - `event.type === 'tool/ptc-dispatch'` 且 `data.name === 'tg_load_tools'` 且 `data.isError === false`：沿用 `data.content !== undefined ? data : data.result` 解析正文，有正文则并入 `loaded`，无正文则把 `data.arguments` 追加到 `unexpandedArgs`。
  - **只读保护**：宿主 `evaluateState()` 返回内部持有的状态引用且未冻结；`materializeLoadedFold()` 必须构造全新的 `Set<string>` 返回，绝不原地修改 `foldState.loaded`。
  - **既有 `replayLoads(events, expand)` 保留**：继续供数组回退通道（`readEvents` / `snapshotEvents` / `events`）与既有单测复用；可按需共用同一套结果解析逻辑避免双份实现漂移。

### 3.2 P2 · 异步能力探测与五级回退链（`src/index.js`）

- `restoreLoaded(state)` 改为 `async` 函数，在 `attachAgent()` 中 `await restoreLoaded(state)`，随后立即检查 `if (state.disposed) return;` 防止异步读取期间 Agent 已销毁的竞态。
- 读取通道按以下优先级依次探测（任何单步抛错或返回非法值均捕获并降级至下一级，严格遵循「未探测不硬调」禁区）：
  1. **`evaluateState`（首选）**：`typeof session?.readonlyView === 'function'` 且 `typeof view?.evaluateState === 'function'` → 同步调用 `view.evaluateState(LOADED_STATE_DEFINITION)`，通过 `materializeLoadedFold()` 产出 `loaded`，记 `state.eventSource = 'evaluateState'`。
  2. **`readEvents`（次选）**：`typeof session?.readEvents === 'function'` → `await session.readEvents()`，若返回数组则交 `replayLoads()`，记 `state.eventSource = 'readEvents'`。
  3. **`snapshotEvents`（旧版兼容）**：`typeof session?.snapshotEvents === 'function'` → 同步调用，交 `replayLoads()`，记 `state.eventSource = 'snapshotEvents'`。
  4. **`events`（自定义 Session 兼容）**：`typeof session?.events === 'function'` → 同步调用，交 `replayLoads()`，记 `state.eventSource = 'events'`。
  5. **状态文件兜底**：以上 4 级均不可用时，若未命中 `restoredByHeader` 则读取 `tool-governance-state.json`，记 `state.eventSource = 'store'`（否则 `'none'`）。
- **`state.restored` 保持向后兼容**：仍维持既有取值（`header+events` / `events` / `header` / `store` / `none`），新增内部诊断字段 `state.eventSource`（不外泄到 `/state` 响应）。
- **分支回退语义不变**：只要前 4 级中任意一级成功返回（即使 `loaded` 为空集），即视为事件日志可读，不再回退读取状态文件。

### 3.3 P3 · 测试与文档同步

- **单元测试（`tests/sessions.test.mjs`）**：
  - 覆盖 `LOADED_STATE_DEFINITION` 的 `init` / `apply`：native `tool/call` + `tool/result`（全成功、部分成功、失败 `isError: true`、无正文回退 `expand`）、`tool/ptc-dispatch`（`content` 与旧版 `result`）、无关事件原引用返回（零分配）、增量二次折叠（追加新事件不丢失既有结果）、`materializeLoadedFold` 不污染原 `foldState.loaded`。
- **集成测试（`tests/plugin.test.mjs`）**：
  - 仅暴露 `readonlyView().evaluateState()`（不暴露 `readEvents` / `snapshotEvents`）的宿主：native 与 PTC 双通道恢复正确，且 `state.eventSource === 'evaluateState'`。
  - `evaluateState()` 缺失或抛错时，自动降级至 `await session.readEvents()` 正常恢复。
  - `readEvents()` 异步等待期间 Agent 被 `dispose` 时安全中止，不挂载残留掩码。
  - 仅暴露 `snapshotEvents()` 的旧宿主与全部事件接口缺失的状态文件兜底用例保持全绿。
- **文档同步**：
  - `docs/design.md` §5.2：更新事件读取顺序为 `evaluateState` → `readEvents` → `snapshotEvents` → `events` → 状态文件，移除「无替代异步接口」过时描述并核对行号引用。
  - `docs/spec.md`、`README.md`（已知限制）：同步移除已解决的 `snapshotEvents()` 强依赖风险描述，保留其余真实边界。

## 4. 决策记录（2026-12-06 已确认）

| 编号 | 决策 | 结论 | 理由 |
| --- | --- | --- | --- |
| Q1 | 首选替代通道 | **`session.readonlyView().evaluateState(definition)` 增量投影优先** | 零全量事件数组拷贝、宿主增量缓存、同步无额外异步调度开销 |
| Q2 | 是否保留 `session.readEvents()` 作为次选回退 | **保留**（第二优先级） | `evaluateState()` 在上游文档标注为 *interim*，保留官方异步 `readEvents()` 可防止上游过渡期 API 调整导致退化 |
| Q3 | `state.restored` 与 `/state` 契约是否变更 | **不变**；内部新增 `state.eventSource` 供诊断 | 保持既有日志、测试与对外 HTTP 契约兼容 |
| Q4 | v1.0.1 未提交收尾文档处理 | **先单独提交**（`26aa228`），再落盘本轮计划 | 保持历史提交边界清晰，不与本轮改动混杂 |
| Q5 | 目标版本 | 规划归口 `v1.0.2` 验收清单（是否打 tag 发布待实现验收后确认） | 沿用项目 `feature_list-v<x.y.z>.json` 归档约定 |

## 5. 风险与回退

- **风险 1（乱序事件边界）**：单遍折叠假设规范日志中 `tool/call` 先于对应 `tool/result`。缓解：DSH 日志契约保证 `tool/call` 在执行前提交、`tool/result` 在执行后提交；若未来出现异常日志，`pendingCalls` 仅忽略孤立 `tool/result` 而不会抛错。
- **风险 2（`restoreLoaded` 改为 `async` 引入竞态）**：当命中 `readEvents()` 异步路径时，等待期间 Agent 可能已被销毁。缓解：`await restoreLoaded(state)` 后立即检查 `if (state.disposed) return;`，并用专门的异步销毁用例覆盖。
- **风险 3（宿主 `readonlyView()` 在某些测试/定制环境中抛错）**：缓解：外层 `try / catch` 完整包裹，失败无声降级到下一级探测。
- **回退**：改动集中在 `src/core/sessions.js` 与 `src/index.js` 两处恢复入口，不触及持久化格式与外部接口，可随时按提交整包回退。

## 6. 实机验收记录（2026-12-07）

- **宿主**：隔离 `DSH_HOME` 下的真实 `dsh headless`（`@deepseek-ai/dsh` 内置 `dsh-base` + `dsh-headless`），插件以 `link:` 指向当前工作树的临时副本；副本仅增加由 `TG_VERIFY_RESTORE=1` 门控的恢复通道诊断行，`diff` 确认其余与仓库源码一致。
- **解锁**：新建会话 `session-84294a58-1f4f-438f-97bd-9159027f4ab6`，模型调用 `tg_load_tools({"names":["web_search"]})`，回执 `loaded:["web_search"]`；会话日志 `request/header` 由 seq=12 的 23 个工具增至 seq=24 的 24 个工具（含 `web_search`），并写入 `tool-governance-state.json`。
- **恢复**：移走 `tool-governance-state.json` 后以 `--session-id` 重启同一会话，stderr 输出 `[verify] restore source=evaluateState loaded=web_search`；新 `request/header`（seq=36）仍为 24 个工具且含 `web_search` 与 `tg_load_tools`；恢复后状态文件未重建，排除状态文件兜底。
- **结论**：F05 步骤 3 通过；主通道为 `evaluateState`，会话恢复无回归。当前运行中的 Web 宿主仍是旧进程，需重启后才会加载本版代码。
