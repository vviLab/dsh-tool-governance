# Handoff · 2026-12-15 · 簇导语留空/单工具簇省略、重起草上下文联动与精简描述防硬截断

<!-- 当后续新 Handoff 接棒时，在紧邻标题下方替换为：> 当前状态：已由 `docs/handoffs/YYYY-MM-DD-<新主题>.md` 接棒 -->

> 当前状态：已由 `docs/handoffs/2026-12-15-token-metrics-and-slim-view-scope.md` 接棒。基于 `v2.5.3`（未升版、未发版）完成按需目录簇导语机制收口与精简常驻描述起草防硬截断 4 项改进，同步更新核心模块、后端接口、前端设置页、回归测试及系统文档，并已提交本地 `main` 分支。自动化测试 **365/365 通过**，`npm run check:counts` 零差异，`check-agent-text.py` 通过。

## 1. 本轮实际完成

- **内置簇导语允许留空（方案 B，`src/core/clusters.js`、`src/client.js`）**：
  - 移除 `BASE_CLUSTERS` 11 个内置簇的硬编码 `hint` / `hintEn`，`clusterHintOf()` 统一返回 `''`；内置簇与 `mcp:*` / `auto:*` 簇一视同仁默认为空，清空保存即彻底留空。
  - 前端按需目录子视图取消「内置导语」徽章与「恢复默认」文案，统一为「已有导语 / 无导语」「已填 / 未填」与「清空」按钮；「恢复出厂」保留出厂工具摘要并清空全部簇导语草稿。
- **单工具按需簇四处省略簇导语（`src/core/policy.js`、`src/core/summaries.js`、`src/index.js`、`src/client.js`）**：
  - 统一按「当前预设按需目录内该簇工具数 = 1」判定单工具簇：
    1. **目录注入**：`catalogText()` 对 `cluster.tools.length <= 1` 的任意簇不拼接导语。
    2. **起草上下文注入**：`draftSummaries()` 对按需工具数 `< 2` 的簇不向模型注入 `clusterHint`。
    3. **AI 起草生成**：批量起草不标记 `draftClusterHint: true`，且即使模型返回该簇导语也过滤丢弃。
    4. **设置页 UI**：隐藏单工具按需簇的簇导语整行与状态徽章，且保存/恢复出厂时不删除磁盘上可能残留的旧导语（待该簇按需工具 ≥ 2 时再恢复展示）。
- **按需目录「重起草」上下文联动补齐（`src/index.js`、`src/client.js`、`src/core/summaries.js`）**：
  - `POST /summaries/draft` 新增可选参数 `clusterHints`（透传前端未保存导语草稿，优先于磁盘 `summaryState.clusters`）、`clusterToolCounts`（以预设级按需工具数判定多工具簇）与 `siblingTools`（单行「重起草」附带同簇其他按需工具的名称与当前摘要作只读对比参考，但只回填当前工具摘要）。
- **精简描述 AI 起草防静默硬截断（`src/core/slim.js`、`src/index.js`、`src/client.js`）**：
  - 保持默认上限 `DEFAULT_SLIM_MAX_LENGTH = 400` 不变。
  - `slimDraftPrompt()` 增加约 85% 安全余量目标（`slimDraftTargetLength()`），新增 `slimShrinkPrompt()`。
  - `draftSlimDescriptions()` 移除 `truncateCodePoints(..., cap)` 静默硬切，对首轮超限条目自动做 1 次定向压缩重试；若重试后仍超上限则原样回填并在响应中附带 `overLimit`，前端给出超限数量提示并沿用现有红字标红与禁用保存拦截。
- **系统文档同步**：
  - 同步更新 `AGENTS.md`、`docs/spec.md`、`docs/design.md`、`CONTRIBUTING.md` 与上一份交接文档指针。

## 2. 实测验证结果

- `npm test`：**365/365 通过**（0 失败，退出码 `0`；更新受影响断言并新增 3 条覆盖用例于 `tests/clusters.test.mjs`、`tests/policy.test.mjs`、`tests/slim.test.mjs`、`tests/plugin.test.mjs`、`tests/client.test.mjs`）。
- `npm run check:counts`：`tests=365 dict=515+22=537 mismatches=0`（退出码 `0`）。
- `python3 .tools/check-agent-text.py`：`RESULT: PASS`（退出码 `0`）。

## 3. 远期可选事项

1. 待后续合并更多改动或验证真机面板交互后，再决定是否升版发布（如 `v2.5.4`）。
2. DSH `0.3.x` 实验性 SQLite 会话日志读取支持（当前频次扫描与测量脚本仅读 JSONL）。
3. 常驻工具参数级描述精简（独立规格）。

## 4. 下一步（新会话从这里开始）

1. 先读：[AGENTS.md](../../AGENTS.md)、本文件（`docs/handoffs/2026-12-15-cluster-hints-and-slim-draft-fixes.md`）。
2. 第一步动作：本轮 4 项改进已提交本地 `main`（未推送、未发版）；可在真机 DSH 设置页实测精简起草超限重试与按需目录单工具簇隐藏表现，确认后按需安排后续提交或发版。
