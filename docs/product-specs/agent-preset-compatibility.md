# dsh-tool-governance 第三方自管预设兼容规格（Claude Code 类）

> **一句话定位**：定义与会在 Agent 作用域自行注册或改写工具定义的第三方预设（以 Claude Code 为实例）共存时的判定、让权与告警规则，覆盖 `slim` 抢注、`deferred` / `disabled` 失效与提示词自管三类问题。
>
> **版本与证据口径**：已实现（2026-12-08），基于 `0412080` 完成 P0–P2 全部兼容方案与 5 项增强落地。本仓库源码行号核对自 `src/index.js`、`src/core/policy.js`、`src/core/preset-capabilities.js`、`src/data/preset-capabilities.json` 与 `src/client.js`；DSH 语义核对自 `@deepseek-ai/dsh` 内置包 `dsh-tools/lib/index.js` 与 `dsh-agent-preset-registry/src/index.ts`；第三方预设行为核对自本机 `~/.dsh/profiles/web/node_modules/dsh-claude-preset`，以及实测会话 `session-daf3a236-3e0b-42ef-85b1-7d290e72ac32`、`session-ad6e1925-70b3-47e1-9e96-3bd79377ddee`。文中验收状态中 A01、A03–A10 已通过本仓库自动化测试（`npm test` 309/309），A02 已通过模拟集成测试并待本机真实 Claude Code 会话复测。
>
> **状态**：已实现并完成本机真实会话复测（A01–A10 全通过）。本仓库自动化测试全绿，真实 DSH `claude-code`（`session-52ce4887`）与 `liangshen`（`session-a4a03caa`）会话端到端复测均已通过。

## 1. 目标与边界

兼容的目标是让第三方预设保留自己的工具定义，同时让治理插件对其余工具继续生效；兼容不包含接管或替换预设已注册的工具。

### 1.1 问题定义

第三方预设在 Agent 作用域重注册同名工具时，现有治理插件会出现三类静默半生效现象。

- **`slim` 抢注中断预设注册循环**：治理插件先注册精简副本，Claude Code 预设随后注册同名工具时抛错，注册循环在该名字处整体中断，后续工具退回原生描述。实测会话 `session-daf3a236` 中 `bash` 为治理精简描述，`ask_user_question`、`subagent`、`subagent_fork`、`todo_write` 未应用预设原文。
- **`deferred` / `disabled` 对 Agent 自有层无效**：预设注册在 `agent.ctx` 的工具天然豁免于 `restrict()`，配置为折叠或屏蔽后仍可见可调用，而目录可能仍将其列为「未解锁」。实测会话 `session-ad6e1925` 中 `subagent_fork` 在配置里为 `deferred`，请求头仍携带且可直接调用。
- **提示词自管预设丢弃治理目录**：梁神模式（`liangshen`）的极简系统提示会过滤掉 `tool-governance:catalog` 段，导致被折叠工具既不可见也无从发现；其自带加载器 `tool_activate` 被治理折叠后形成死锁。

### 1.2 适用范围

- 在 `agent.ctx.tools.register()` 注册同名工具或改写工具描述的第三方预设，Claude Code 为当前实例 [dsh-claude-preset/index.js#L179-L195]。
- 会过滤或替换系统提示段的预设，梁神模式为当前实例。
- 未配置治理策略的普通预设保持现有直通与零干预行为，不受本规格影响。

### 1.3 非目标与红线

- 不修改 DSH 上游包源码，不改变 `restrict()` 的平台语义。
- 不删除、替换或反向注销预设已注册的工具定义。
- 不承诺隐藏 Agent 自有层工具；该能力受平台限制，短期只能如实标注。
- 不向 `src/` 引入独立 `node_modules` 依赖。
- 不改变 `standard`、`ptc`、`minimal`、`cordis` 等声明式预设的现有治理结果。

## 2. 平台事实与冲突成因

冲突源于 DSH 工具作用域的三条硬约束，而非配置错误或插件缺陷。

### 2.1 同作用域重名注册直接抛错

`ToolsService` 对同一作用域内的重名注册直接抛错，错误文本为 `tool "<name>" is already registered in this scope` [dsh-tools/lib/index.js#L388]。Claude Code 预设的注册循环没有逐项 `try/catch`，任一名字注册失败即终止后续循环 [dsh-claude-preset/index.js#L179-L195]。治理插件的 `slim` 同样在 `agent.ctx.tools.register()` 注册同名副本 [src/index.js#L1630-L1668]，双方谁先注册决定后果：

- 治理先注册：预设循环中断，预设描述只应用一部分，且 `bash` 等工具的提示段可能已被预设清空后又被治理覆盖；
- 预设先注册：治理的 `register` 抛错并被自身 `try/catch` 捕获，预设描述完整，治理仅损失精简优化。

### 2.2 `restrict()` 仅裁剪继承层

`restrict()` 的契约明确「the scope's own registrations and inclusions stay visible」[dsh-tools/lib/index.js#L562-L585]；`names(scope).restrictable` 也只包含继承层候选 [dsh-tools/lib/index.js#L616-L625]。因此对预设自有层工具配置 `deferred` 或 `disabled` 不会产生任何隐藏效果，且平台没有按名注销或替换他人注册的 API。治理只能把这些工具标为豁免，不能真正折叠或屏蔽。

### 2.3 预设工具清单不可提前枚举

`PresetDefinition` 只声明 `id`、`name`、`description`、`order` 与 `plugins` [dsh-agent-preset/src/index.ts#L17-L25]，没有工具清单字段。`agentPresets.inspectCompositions(ctx)` 能拿到预设加入的模块名，但拿不到模块将注册哪些工具 [dsh-agent-preset-registry/src/index.ts#L186-L201]。因此「预判谁会抢注册」只有两条路径：

- 维护已知预设的能力表（模块名或预设 id 到自管工具名的映射）；
- 等预设注册结束后，从 Agent 视图与预设作用域视图的差集动态识别。

两条路径需要同时使用：能力表保证首次注册前不抢注，动态识别兜底未知预设与预设升级。

### 2.4 冲突对照

| 冲突 | 触发条件 | 直接后果 | 证据 |
| --- | --- | --- | --- |
| `slim` 抢注 | 治理先于预设注册同名副本 | 预设循环中断，后续工具描述退回原生 | [src/index.js#L1630-L1668]、[dsh-claude-preset/index.js#L179-L195] |
| `deferred` / `disabled` 失效 | 工具由预设注册在 `agent.ctx` | 配置不生效，目录与实况可能矛盾 | [dsh-tools/lib/index.js#L562-L585]、[src/index.js#L1456-L1490] |
| 提示词段被过滤 | 预设替换或过滤 `systemPrompt` 段 | 治理目录不可见，按需加载失去入口 | 实测会话 `session-ad6e1925`；[src/index.js#L1777-L1786] |
| 同类加载器冲突 | 预设自带 `tool_activate` 等加载器 | 双重披露或加载器被折叠后无法自解 | 现有 `conflictsOf()` 告警 [src/index.js#L2453-L2462] |

## 3. 兼容策略

兼容按「预判让权、时序避让、如实标注、失败降级」四层已全面落地实施。

### 3.1 预设能力探测与自管名单（已实现）

在 `attachAgent()` 取得 `presetId` 后，调用 `agentPresets.inspectCompositions(agent.ctx)` 读取该 Agent 实际加入的预设模块，并与能力表匹配。能力表建议落盘为 `src/data/preset-capabilities.json`，同时承载自管工具名单（如 `claude-code`）与提示词自管声明（如 `liangshen`），结构如下：

```json
{
  "schemaVersion": 1,
  "presets": {
    "claude-code": {
      "modules": ["dsh-claude-preset"],
      "managedTools": ["read", "write", "edit", "bash", "pwsh", "todo_write", "ask_user_question", "subagent", "subagent_fork", "web_fetch", "web_search"],
      "slim": "deny-managed",
      "reason": "该预设会在 agent.ctx 重注册同名工具说明，治理不会对其精简或折叠"
    },
    "liangshen": {
      "modules": [],
      "managedTools": [],
      "promptSelfManaged": true,
      "recommendPassthrough": true,
      "reason": "该预设自管系统提示段与工具加载器，建议保持直通"
    }
  }
}
```

- **仅对自管名单禁 `slim`**：`claude-code` 的 `"slim": "deny-managed"` 仅禁止对 `managedTools` 注册精简副本，其余继承层工具仍可正常精简、折叠或屏蔽。
- **冷态门禁同步**：在尚未创建活跃 Agent 的冷态下，`validatePresetSlimGate` 与 `/state` 同样直接消费能力表，拦截对自管工具保存 `slim` 并展示豁免状态。

命中后，在首次计算掩码与 `slim` 之前把 `managedTools` 种入 `state.ownLayer`，并跳过该预设自管名单的 `slim` 注册。能力表需配套两项防护：

- **版本一致性测试**：读取已装 `dsh-claude-preset/tool-descriptions.js` 的构建器键集合，与能力表比对；不一致时测试失败并提示更新。
- **动态兜底**：能力表未命中的预设不阻断运行，交给注册后的动态自有层检测识别并豁免。

### 3.2 `slim` 后置与安全放弃（已实现）

`applySlimShadowsOnce()` 已从 `attachAgent()` 与 `onPresetSelected()` 的同步执行改为 `scheduleSlimShadows()` 调度式后置 [src/index.js#L1759-L1796]、[src/index.js#L2015]、[src/index.js#L2080]：

1. `attachAgent()` 与 `onPresetSelected()` 只计算掩码与目录，不立即注册 `slim`。
2. 监听 `tools/change`，在连续一个短窗口（初始值 50 ms，总上限 250 ms）无新注册后，统一应用 `slim`；同时在 `step/start` 与首次 `system-prompt/assemble` 装配前挂载确定性兜底触发点。
3. 注册前逐项复核：若该名字已出现在 `state.ownLayer`、`state.presetManaged`、能力表 `managedTools`，或 `tools.names(agent.ctx).restrictable` 不包含该名字，或经 `unwrapOrigin` 与描述比对确认 `agent.ctx` 定义已不同于 `scopeDefs` / 全局定义，跳过该项。
4. 窗口未等到或复核失败时整批跳过 `slim`，保留原始描述；`slim` 是体积优化，不是正确性依赖。
5. `slim` 仍保持「会话内一次性冻结」，不在会话中途增删，保护 Prompt Cache 前缀 [src/index.js#L1624-L1629]；校验与指纹 `sourceHash` 优先取全局/继承层原文，避免多预设互污。

该策略的最坏结果是本次会话没有精简，而不是预设描述被截断。

### 3.3 自管豁免、动态判定与面板诚实（已实现）

当前源码已实现：

- 能力表预置与动态 `ownLayer` 计算：`seedPresetCapability()` 在首次掩码前种入能力表名单 [src/index.js#L1339-L1345]，`detectDynamicOwnLayer()` 在每次掩码重算时基于 `presetManaged` 重新构建 `ownLayer`，结合 `tools.names(agent).restrictable` 捕获新增自有层工具，并以纯预设作用域 `scopeDefs`（在 `ensureWarm` 仅当 `scopedReliable` 时合并写入）与 `agentDef` 的描述文本及 `execute` 引用比对捕获同名覆写 [src/index.js#L1353-L1403]；
- 预设切换清理：`onPresetSelected()` 切换预设时清空 `ownLayer`、`presetManaged`、`catalogMissingWarning` 与未触发的 `slimTimer`，并避开在 `canPresets` 可用时把旧自有层描述误写入新预设缓存；异步卸载完成后由 `tools/change` 自动从 `ownLayer` 剔除旧工具 [src/index.js#L2059-L2089]；
- 掩码与目录一致性：`ownLayer` 从 `deny`、`deferred`、`disabled` 中剔除，`catalogFor()` 与 `tg_load_tools` 均二次排除 `ownLayer` 与 `presetManaged` [src/index.js#L1406-L1411]、[src/index.js#L2155-L2161]；
- `/state` 与面板诚实：`/state` 暴露 `presetManaged`、`recommendPassthrough`、`catalogReachable`、`exemptReason` 与 `configuredState`；面板在状态列展示「预设自管」徽章，并在工具名单元内联提示「预设自管，实际常驻」（固定 72px 状态列不发生裁切）[src/client.js#L1774-L1777]、[src/client.js#L1811-L1827]。

### 3.4 提示词自管与同类加载器保护（已实现）

对会过滤系统提示段或自带加载器的预设，已落地三项防护：

- 在 `system-prompt/assemble` 后回读 `tool-governance:catalog` 段，缺失或为空时写入 `catalogMissingWarning` 并在 `/state` 暴露 `catalogReachable: false`；切换回直通或无按需工具时自动清除 [src/index.js#L1978-L2013]；
- `CONFLICT_LOADERS`（`tool_activate`、`load_tools`）在 `governanceSets`、`applySlimShadowsOnce` 与 `validatePresetSlimGate` 中受保护保持常驻，面板锁定为「保护」并内联提示「防死锁保护，实际常驻」[src/core/policy.js#L9-L11]、[src/core/policy.js#L94]；
- 对命中能力表 `recommendPassthrough` 或存在冲突加载器的预设，`/state` 返回 `recommendPassthrough: true`，初始化向导默认推荐 `passthrough` [src/client.js#L423-L433]。

### 3.5 兼容矩阵

| 预设类型 | 代表 | 治理行为 | 说明 |
| --- | --- | --- | --- |
| 声明式预设 | `standard`、`ptc`、`minimal`、`cordis` | 完整治理 | 现有行为不变 |
| 工具自管预设 | `claude-code` | 自管工具豁免；其余工具可精简、折叠、屏蔽 | `slim` 不应用于自管名单；`deferred` / `disabled` 对自管工具仅标注 |
| 提示词自管预设 | `liangshen` | 推荐直通；治理时告警 | 目录段可能被过滤，加载器可能冲突 |
| 未知自管预设 | 其他第三方 | 注册后动态识别，安全跳过 `slim` | 能力表未覆盖时以动态检测兜底 |

## 4. 验收条件

本节用 10 条验收条件界定兼容行为与回归门禁；A01–A10 均已通过自动化测试与本机真实会话复测（`claude-code` 会话 `session-52ce4887-c0f4-4691-96b8-5ad41da25f1a`、`liangshen` 会话 `session-a4a03caa-7139-4139-99b3-65b52865cf38`）。

| 编号 | 验收维度 | 判定标准 | 状态 |
| --- | --- | --- | --- |
| A01 | 合成预设先后顺序 | 合成预设先注册或后注册同名工具两种顺序下，治理均不抛错、预设描述完整、`ownLayer` 在两次 `tools/change` 内识别 | 已通过（集成） |
| A02 | Claude Code 真实会话 | 新建 `claude-code` 会话，`bash`、`read`、`todo_write` 描述均为预设原文；治理日志无 `slim` 注册失败告警 | 已通过（真实会话 `session-52ce4887` 实测） |
| A03 | `slim` 让权 | 对自管名单中的工具配置 `slim` 时，不注册同名副本；面板显示「豁免」或「预设自管」 | 已通过（单测/集成） |
| A04 | 折叠诚实 | 对自管工具配置 `deferred` / `disabled`，实际仍常驻；目录不将其列为「未解锁」；面板提示「预设自管，实际常驻」 | 已通过（单测/集成） |
| A05 | 目录与实况一致 | 目录中不出现「未解锁但可直接调用」的工具；`tg_load_tools` 不返回自管工具 | 已通过（集成） |
| A06 | 未知自管预设 | 能力表未命中的预设注册同名工具时，动态检测识别并跳过 `slim`，不崩、不中断预设循环 | 已通过（集成） |
| A07 | 提示词自管告警 | `liangshen` 治理模式下目录段被过滤时，`/state` 与面板出现明确告警；不承诺按需加载可用 | 已通过（集成） |
| A08 | 回归测试 | 现有 299 条测试全绿；新增不少于 6 条兼容用例覆盖 A01–A06（当前共 309 条全绿） | 已通过（309/309） |
| A09 | 状态接口 | `/state` 暴露 `presetManaged`、`exempt`、`exemptReason`，且不影响既有字段 | 已通过（集成） |
| A10 | 缓存前缀 | `slim` 仅在 attach 初期一次性应用，会话中不增删；目录段内容仍按会话冻结 | 已通过（集成） |

## 5. 排障指引

| 症状 | 机制诱因 | 排查步骤 |
| --- | --- | --- |
| Claude Code 会话中 `bash` 描述变成短中文，后续工具描述退回原生 | 旧版治理 `slim` 先于预设注册，预设循环在 `bash` 处抛错中断 [src/index.js#L1630-L1668]、[dsh-claude-preset/index.js#L179-L195] | 升级至 v2.3.0+（已落地 3.2 调度式后置与能力表让权）；核对 `npm test` 与 `/state` 无 `slim` 失败告警 |
| 配置为「按需」或「屏蔽」的工具仍可见可调用 | 工具由预设注册在 Agent 自有层，`restrict()` 不裁剪自有层 [dsh-tools/lib/index.js#L562-L585] | 面板确认该行是否为「豁免」；属平台预期，改用直通或等待上游支持 |
| 目录写「未解锁」，但工具可直接调用 | 目录生成时 `ownLayer` 尚未识别或未排除该名字 | 升级至 v2.3.0+（已落地 3.3 动态 `ownLayer` 识别与目录排除）；刷新设置页查看 `/state` 的 `presetManaged` 并新建会话复测 |
| 梁神模式下工具被折叠但目录段缺失 | 预设极简提示过滤了 `tool-governance:catalog` 段 | 将预设改为「直通」；或在面板确认告警后不再依赖按需加载 |
| 面板对自管工具仍可选择「精简」 | 能力表或动态检测未命中 | 检查 `inspectCompositions()` 返回的模块名与能力表 `modules` 是否一致；补充能力表并重跑测试 |

## 6. 实施顺序与风险

实施按 P0–P2 分批推进，主要风险集中在能力表漂移与注册时序窗口。

### 6.1 分批实施

| 批次 | 内容 | 依赖 |
| --- | --- | --- |
| P0 | 能力表、首次注册前预置 `ownLayer`、`slim` 让权、面板/`/state` 标注 | 无 |
| P1 | `slim` 调度式后置、动态自有层复核、目录排除与回读告警 | P0 |
| P2 | 提示词自管预设检测、梁神直通推荐、同类加载器联动 | P1 |

### 6.2 风险与假设

- **能力表漂移**：`dsh-claude-preset` 升级可能增删自管工具；以版本一致性测试与动态兜底缓解。
- **时序窗口**：`slim` 后置依赖注册静默窗口；窗口过短会退化为不精简，过长可能赶在首个请求之后。以 `step/start` 兜底，失败即跳过。
- **平台限制**：真正隐藏自管工具需要上游 `restrict()` 覆盖自有层或预设提供工具过滤配置；本规格不承诺该能力。
- **工时估算**（【推断】）：人类尺度约 2–3 人日（含编码、测试与会话实测，不含独立 Review）；代理尺度约 3–5 小时单代理串行实际耗时（含测试与一次干净会话验证，不含人工评审）。假设 `inspectCompositions()` 模块名稳定、`tools.registered()` 可用于身份比较。

## 附录

### A. 证据索引

| 证据 | 位置 |
| --- | --- |
| 同作用域重名注册抛错 | `dsh-tools/lib/index.js#L388` |
| `restrict()` 自有层豁免 | `dsh-tools/lib/index.js#L562-L585` |
| 预设组合只暴露模块名 | `dsh-agent-preset-registry/src/index.ts#L186-L201` |
| Claude Code 重注册循环 | `dsh-claude-preset/index.js#L179-L195` |
| Claude Code 工具构建器清单 | `dsh-claude-preset/tool-descriptions.js#L250-L262` |
| 治理能力表与动态 `ownLayer` 检测 | `src/data/preset-capabilities.json`、`src/core/preset-capabilities.js`、`src/runtime/agent-governor.js`（`warm.scopeMeta` 纯值元数据与 `detectDynamicOwnLayer()`） |
| 治理 `slim` 调度式后置与安全跳过 | `src/runtime/agent-governor.js`（`scheduleSlimShadows()`、`applySlimShadowsOnce()`、`onPresetSelected()`） |
| 治理冷态门禁与同类加载器保护 | `src/runtime/http-api.js`（`validatePresetSlimGate()`）、`src/core/policy.js`（`CONFLICT_LOADERS`、`governanceSets()`） |
| 面板自管徽章、内联提示与直通推荐 | `src/client.js` |
| 实测会话 | `session-daf3a236-3e0b-42ef-85b1-7d290e72ac32`、`session-ad6e1925-70b3-47e1-9e96-3bd79377ddee` |

### B. 术语

- **自管工具**：由预设或 Agent 自身在非继承层注册、治理插件的 `restrict()` 无法隐藏的工具。
- **抢注**：治理插件先于预设注册同名工具，导致预设注册循环抛错并中断。
- **声明式预设**：只通过 `plugins` 组合声明能力、不在 Agent 层重注册工具描述的预设。

### C. 修订记录

- 初版（2026-12-08）：建立第三方自管预设兼容的设计基线，尚无已落地实现，按 W8 豁免历史纠偏留痕。
- `设计稿中 P0–P2 均未落地、slim 在 attachAgent 同步注册且 ownLayer 无法识别同名覆写 → 已落地 src/data/preset-capabilities.json、src/core/preset-capabilities.js、scheduleSlimShadows 后置、scopeDefs 与描述/执行引用动态同名检测、CONFLICT_LOADERS 防死锁保护、catalogReachable 回读与面板提示，309/309 自动化测试与独立只读 Review 闭环通过 → 依据：src/index.js#L1323-L1403、src/index.js#L1759-L1855、src/core/policy.js#L94、src/client.js#L1774-L1827 及 tests/preset-capabilities.test.mjs`
- `v3.4.0 架构拆解与跨租约引用加固（2026-12-30） → Host 运行时迁入 src/runtime/agent-governor.js 与 src/runtime/http-api.js；warm.scopeDefs 改为纯值 warm.scopeMeta 避免跨已销毁 lease 持有活 ToolDefinition 或比对 execute 引用；preset-capabilities.js 补齐 rows[].moduleName、禁用行过滤、循环引用防护与 scoped 包边界匹配 → 依据：src/runtime/agent-governor.js、src/runtime/http-api.js、src/core/preset-capabilities.js 及 docs/handoffs/2026-12-30-v3.4.0-audit-remediation.md`
