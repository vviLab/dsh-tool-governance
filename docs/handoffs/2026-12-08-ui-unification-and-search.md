# Handoff · 2026-12-08 · 三视图 UI 统一、搜索工具与原型定稿

> 当前状态：已由 `docs/handoffs/2026-12-08-ui-review-and-fix-plan.md` 接棒

> 历史状态：在未提交的前置「第三方自管预设兼容修复」（见 [docs/handoffs/2026-12-08-agent-preset-compatibility.md](2026-12-08-agent-preset-compatibility.md)，基线 commit `0412080`）工作树之上，完成「工具列表」「精简描述」「按需目录」三视图 UI 风格统一、搜索与筛选工具补齐、簇导语独立重起草、共享起草模型选择、窄屏防折行优化及 3 套交互原型沉淀；全量自动化测试 **313/313 通过**，三轮独立只读 Review 均已闭环修复；变更留在工作树（未提交、未升版、未推送）。

## 1. 本轮实际完成

- **基线 commit**：`0412080`（工作树叠加了 2026-12-08 第三方自管预设兼容修复与本轮 UI 统一改动，均未提交）。
- **关键改动范围**：
  - **前端设置页**：`src/client.js`
  - **客户端回归测试**：`tests/client.test.mjs`
  - **交互原型（评审稿 + 最终定稿）**：
    - `docs/ui-demo/unified-views-proposals-demo.html`（三视图统一方案 A / B / C 评审稿）
    - `docs/ui-demo/header-and-configbar-proposals-demo.html`（顶栏统计简报与轻配置条方案 1 / 2 / 3 评审稿，含 580px / 680px / 820px 宽度切换）
    - `docs/ui-demo/unified-three-views-final-demo.html`（最终落地版单文件可交互原型，合并方案 A + 方案 2 + 统一单行工具栏）
  - **用户与项目文档**：`README.md`、`AGENTS.md`、本文件。
- **核心交付摘要**：
  - **三视图视觉骨架与单行搜索工具栏统一（方案 A）**：去除「按需目录」外层大卡片与「精简描述」独立厚卡片，三视图统一为 `.dsh-tg-toolbar`（`flex-wrap: nowrap`，`< 480px` 兜底折行）+ 粘性表头 + 按工具簇折叠列表 + 点击行就地展开内联编辑（忽略文本拖选、配「全部展开 / 全部收起」）。
  - **三视图独立搜索与状态筛选**：提取 `renderSearchBox`（带一键清除 `×` 与 `:focus-visible`），三视图各自独立记忆搜索词，均支持匹配「工具名 + 簇名 + 当前文案」，搜索非空时自动展开命中的折叠簇；展开编辑中的行在筛选/搜索态下保持挂载不失焦；切预设（顶部下拉与统计页跳转）统一清理搜索词与展开态。
  - **顶栏统计简报与轻配置条防拆行优化（方案 2）**：`.dsh-tg-subnav` 改为「子 Tab 行（右侧放查看统计 →）+ 独立通栏轻指标条（`.dsh-tg-subnav-metrics`）」，消除 580px 窄屏阶梯错层；轻配置条内各控件项封装为不可拆分原子组 `.dsh-tg-field-atom`（`nowrap` + `max-width: 100%`），避免「起草模型」标签与下拉框被拆成两行。
  - **AI 起草体验补齐**：
    - `按需目录` 簇导语行新增独立「重起草」按钮（`redraftClusterHint` 调用现有 `POST /summaries/draft` 并传 `includeClusterHints: true`，即便在筛选态也取全量簇工具并按批上限截断，仅回填该簇导语、清理 `clusterResets`、不覆写手写工具摘要）；
    - 提取共享 `renderDraftModelSelect`，在 `精简描述` 轻配置条同步补上「起草模型」下拉选择器，与 `按需目录` 共用 `/draft-route` 与 `draftPlan` 状态（切换路由期间自动禁用起草按钮防竞态）；
    - `按需目录` 顶部批量按钮文案统一为 `批量 AI 起草（N）`，`精简描述` 按钮与选项精简为 `保存全部（N）`、`可精简 ≥600字`、`全部（N）`。
- **独立只读 Review 闭环（共 3 轮）**：
  - 第 1 轮（方案 A 全量改动）：修复 3 项 P1（`按需目录` 恢复出厂后 `未保存改动` 计数与簇导语 dirty 漏算、搜索/筛选态编辑卸载失焦、切预设状态残留）及 4 项 P2（`保存全部` 排除未改动就绪项、`仅看待补齐` 清搜索、列宽微调、无障碍与防拖选）。
  - 第 2 轮（簇导语重起草与共享模型选择增量）：修复 1 项 P1（`onPlanChange` 移出 `setPlan` updater 并采用函数式更新保留 `options`）及 `useCallback` 漏依赖、路由切换并发锁。
  - 第 3 轮（方案 2 顶栏与原子组增量）：修复 2 项 P1（移除第 3 组 `marginLeft: 'auto'` 消除 580px 孤立右对齐行、补齐窄屏溢出兜底）及无用 CSS 清理、`role="status"`、`aria-expanded`。

## 2. 已确认决定与文档指针

- 三视图统一基准采用「方案 A：以工具列表为骨架 + 单行折叠行 + 顶部轻配置条」，后端 API 与保存语义不变 → 评审稿见 [docs/ui-demo/unified-views-proposals-demo.html](../ui-demo/unified-views-proposals-demo.html)
- 顶栏统计简报与轻配置条采用「方案 2：独立通栏轻指标条 + 原子组换行」→ 评审稿见 [docs/ui-demo/header-and-configbar-proposals-demo.html](../ui-demo/header-and-configbar-proposals-demo.html)
- 三视图最终落地形态（含统一单行 `.dsh-tg-toolbar`、共享起草模型、簇导语独立重起草）→ 最终原型见 [docs/ui-demo/unified-three-views-final-demo.html](../ui-demo/unified-three-views-final-demo.html)
- 面向使用者的功能与原型入口同步 → 见 [README.md](../../README.md)

## 3. 实测验证结果

- **全量自动化测试**：执行 `npm --prefix 10-Projects/70-dsh-tool-governance test`，共 **313/313 通过**（0 失败、0 跳过、0 取消，退出码 0；较前置 309 条新增 4 条客户端单测，覆盖精简描述搜索/自动展开/共享起草模型、按需目录搜索/筛选/恢复出厂 dirty/编辑防失焦/簇导语独立重起草）。
- **真实 DSH 设置页目检（用户本机反馈闭环）**：已根据用户本机 DSH 设置页实拍截图定位并闭环修复了 3 处窄屏排版问题（起草模型拆行、统计简报阶梯折行、精简描述工具栏折行）。

## 4. 未验证项、已知限制与卡点

- **前置未验证项沿用**：[docs/handoffs/2026-12-08-agent-preset-compatibility.md](2026-12-08-agent-preset-compatibility.md) 中的 `claude-code` / `liangshen` 真实 DSH 守护进程会话复测（A02）尚未执行。
- **工作树未提交**：工作树当前同时包含「第三方自管预设兼容修复」与「三视图 UI 统一与搜索工具」两批改动，尚未 `git commit`、未升版、未推送。

## 5. 待确认问题

- 本机完成 `claude-code` / `liangshen` 真实会话复测后，工作树中的「第三方预设兼容修复」与「三视图 UI 统一与搜索」是拆分为两个独立 commit，还是合并提交？是否顺带升版发布 `v2.3.0`（或 `v2.2.1`）？
- 评审过程稿（`unified-views-proposals-demo.html`、`header-and-configbar-proposals-demo.html`）是否随仓库一并留档，还是仅保留最终版 `unified-three-views-final-demo.html`？

## 6. 下一步（新会话从这里开始）

1. **先读**：`AGENTS.md`、本文件、以及（如需复测兼容项）[docs/handoffs/2026-12-08-agent-preset-compatibility.md](2026-12-08-agent-preset-compatibility.md)。
2. **第一步动作**：
   - 运行 `npm test` 确认 313/313 基线绿灯；
   - 按用户决定执行本机 `claude-code` / `liangshen` 真实会话复测，或直接按拆分方案整理 commit（及按 `CONTRIBUTING.md` 升版发布检查项同步 `package.json`、`CHANGELOG.md`、`README.md`、`docs/install-and-rollback.md`、`AGENTS.md`）。
