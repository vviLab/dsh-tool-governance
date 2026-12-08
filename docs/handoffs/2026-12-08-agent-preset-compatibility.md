# Handoff · 2026-12-08 · 第三方自管预设兼容修复实现与文档更新

> 当前状态：基于基线 `0412080` 完成第三方自管预设（`claude-code`、`liangshen` 等）兼容修复全部实现、独立只读 Review 12 项问题闭环、309/309 自动化测试与文档体系同步；变更留在工作树（未提交、未升版、未推送）。

## 1. 本轮实际完成

- **基线 commit**：`0412080`（`fix:` 已本地提交、未推送）。
- **关键改动范围**：
  - **新增源码与测试**：`src/data/preset-capabilities.json`、`src/core/preset-capabilities.js`、`tests/preset-capabilities.test.mjs`。
  - **核心与客户端改造**：`src/core/policy.js`、`src/index.js`、`src/client.js`、`tests/plugin.test.mjs`、`tests/client.test.mjs`。
  - **文档与交付记录**：`docs/product-specs/agent-preset-compatibility.md`、`docs/design.md`、`docs/spec.md`、`README.md`、`CONTRIBUTING.md`、`AGENTS.md`、本文件。
- **核心交付摘要**：
  - **预设能力表与冷态门禁**：加载 `src/data/preset-capabilities.json`（含 `claude-code` 11 个自管工具与 `liangshen` 提示词自管声明），`seedPresetCapability()` 在首次掩码前预置 `ownLayer`，异步 `validatePresetSlimGate()` 在冷态按需 `ensureWarm()` 并拦截自管工具、`denySlimAll` 与冲突加载器启用 `slim`。
  - **`slim` 调度式后置与安全放弃**：`attachAgent()` 与 `onPresetSelected()` 改为 `scheduleSlimShadows()`（50 ms 静默窗口 / 250 ms 上限、`step/start` 按 `agent.id` 过滤与首次 `system-prompt/assemble` 兜底），注册前再次核验动态 `ownLayer` 并跳过自管及冲突加载器。
  - **动态 `ownLayer` 检测与缓存保护**：`ensureWarm()` 仅在 `scopedReliable` 时合并写入纯预设 `scopeDefs`，`seedWarmFromAgent()` 对自身 `shadowedNames` 解包 `unwrapOrigin` 防止精简文案反写缓存；`detectDynamicOwnLayer()` 基于 `presetManaged` 每次全量重算，结合 `tools.names(agent).restrictable` 与 `scopeDefs` 描述/`execute` 比对捕获同名覆写，并在预设异步卸载后通过 `tools/change` 自动清除旧豁免。
  - **提示词与加载器防死锁**：`CONFLICT_LOADERS`（`tool_activate`、`load_tools`）在 `governanceSets`、`applySlimShadowsOnce`、`validatePresetSlimGate` 与 `/state` 中保护常驻；`system-prompt/assemble` 后回读 `tool-governance:catalog` 段并暴露 `catalogReachable`（切离治理或无按需工具时清除告警）。
  - **设置页诚实标注与向导推荐**：`src/client.js` 状态列保持 72 px 固定列宽渲染「预设自管」/「保护」徽章，在工具名单元内联提示「预设自管，实际常驻」/「自有层，实际常驻」/「防死锁保护，实际常驻」；向导 `recommendedPolicy()` 对 `recommendPassthrough: true` 默认推荐 `passthrough`。
- **独立只读 Review 闭环**：零历史只读 `research` Subagent 审查全部 `src/` 与新增文件，定位 2 高、6 中、4 低共 12 项问题，已全部在代码、回归测试与文档中修复闭环。

## 2. 已确认决定与文档指针

- 兼容目标为保留第三方预设自管工具定义并豁免让权、不修改 DSH 上游包源码 → 见 `docs/product-specs/agent-preset-compatibility.md`
- 能力表仅对 `claude-code` 的 `managedTools` 禁 `slim`（`deny-managed`），继承层其余工具仍可治理 → 见 `docs/product-specs/agent-preset-compatibility.md`（§3.1）
- `slim` 后置调度采用 50 ms 静默窗口 + `step/start` / `system-prompt/assemble` 兜底，失败即安全跳过 → 见 `docs/product-specs/agent-preset-compatibility.md`（§3.2）与 `docs/design.md`（§6.2）
- 动态自有层采用 `restrictable`（新增工具）+ `scopeDefs` 描述/`execute` 比对（同名覆写）→ 见 `docs/design.md`（§6.2）
- 同类加载器（`tool_activate`、`load_tools`）强制常驻防死锁，向导对提示词自管或冲突预设默认推荐直通 → 见 `docs/product-specs/agent-preset-compatibility.md`（§3.4）
- 面向用户的已知限制与技术规格同步 → 见 `README.md` 与 `docs/spec.md`（§2.1）

## 3. 实测验证结果

- **全量自动化测试**：执行 `npm --prefix 10-Projects/70-dsh-tool-governance test`，共 **309/309 通过**（0 失败、0 跳过、0 取消，退出码 0）。
- **预设版本一致性实测**：`tests/preset-capabilities.test.mjs` 动态比对本机 `~/.dsh/profiles/web/node_modules/dsh-claude-preset/tool-descriptions.js` 的 `TOOL_DESCRIPTION_BUILDERS` 与 `src/data/preset-capabilities.json` 的 `claude-code.managedTools`，11 项键名完全一致通过。
- **文档写作规范扫描**：对 `docs/product-specs/agent-preset-compatibility.md`、`docs/design.md`、`docs/spec.md` 执行 W1–W7 禁用句式与第二人称正则检索，命中数为 0，退出码 0。

## 4. 未验证项、已知限制与卡点

- **真实 DSH 守护进程端到端复测未执行**：本轮未重启真实 DSH 服务并新建 `claude-code` / `liangshen` 会话做活体验证，因此 [docs/product-specs/agent-preset-compatibility.md](../product-specs/agent-preset-compatibility.md) 第 4 节中 A02 标记为「模拟通过（待真实会话复测）」。
- **平台硬约束**：DSH `restrict()` 仅裁剪继承层，不会隐藏预设注册在 `agent.ctx` 的自有层工具；真正屏蔽或折叠自管工具依赖上游能力。
- **工作树未提交**：所有改动仍处于工作树中（`M` 9 个、`??` 5 个），尚未提交与推送。

## 5. 待确认问题

- 是否先在本机重启 DSH 并目检 `claude-code`、`liangshen` 真实会话与 Web 设置页，再执行 `git commit`？
- 本轮兼容性改动是作为独立 commit 合入（与 `0412080` 一并决定是否升版 `v2.2.1`），还是先单独提交 `fix:` / `docs:` 拆分？

## 6. 下一步（新会话从这里开始）

1. **先读**：`AGENTS.md`、`docs/product-specs/agent-preset-compatibility.md`、本文件。
2. **第一步动作**：
   - 在本机确认插件通过 `link:` 挂载到目标 profile（或执行 `npm test` 确认基线 309/309），重启 DSH 后新建 `claude-code` 会话核查 A02：`bash` / `read` / `todo_write` 保持 Claude Code 原文描述、日志无 `slim shadow registration failed` 告警、设置页展示「预设自管」徽章与「预设自管，实际常驻」内联提示；
   - 同步在 `liangshen` 会话确认 `recommendPassthrough` 与目录不可达告警正常后，按确认方案提交（并决定是否升版发布）。
