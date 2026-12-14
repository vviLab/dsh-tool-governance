# Handoff · 2026-12-15 · 全站估算 Tokens 统计口径统一、列宽与即时浮窗收口、精简子视图范围收敛

<!-- 当后续新 Handoff 接棒时，在紧邻标题下方替换为：> 当前状态：已由 `docs/handoffs/YYYY-MM-DD-<新主题>.md` 接棒 -->

> 当前状态：已由 `docs/handoffs/2026-12-15-tooltip-clipping-and-usage-rate.md` 接棒。

## 1. 本轮实际完成

- **核心层与后端统一估算 tokens（`src/core/scan.js`、`src/index.js`）**：
  - `src/core/scan.js` 新增 `estimateTokens()`（字符串按 ASCII `0.3` / 非 ASCII `0.6` tok/char 估算，纯数字回退 `× 0.33`）与 `definitionTokens()`；`describeTools()` 按真实序列化 JSON 定义产出 `tokens`，同时保留 `chars`。
  - `/state` 接口向后兼容保留全部 `*Chars` 字段，新增 `tokens`、`descriptionTokens`、`slimTokens`、`slimSavedTokens`（保留有符号差值以识别负优化）、`catalog.tokens`、`metrics.*Tokens` 与 `scan.totalTokens`。
- **全站展示口径统一为估算 tokens（无 `~` / `tok` 单位，`src/client.js`）**：
  - `draftMetrics()` 与 `presetStats()` 同步输出全套 `*Tokens` 字段，并以估算 tokens 作为 `netSaving` / `trueSaving` 与预算构成条的统一分母，确保配置页与统计页同草稿节省率一致且预算条各分段之和恒等于 `budgetTokens`。
  - 顶部栏、草稿指标条、工具列表、精简描述、按需目录预览、数据统计（预设对比表、KPI 卡片、预算构成条、优化诊断、簇分布、Top 10）、初始化向导与策略卡片的可见数字一律去掉 `~`、`约` 与 `tok` 单位；字符数退居副标、悬浮提示与编辑硬上限校验（`maxLength` / 摘要挡位上限）。
  - 精简描述子视图按估算 tokens 计算精简度与节省百分比；英文改写中文导致字数变短但估算 tokens 反增时，行内标橙色显示 `增X%` 并在展开区提示未省 token。
- **表头列宽重分配与即时悬浮说明（`src/client.js`）**：
  - 工具列表表头简化为 `Tokens`，列宽调整为 `minmax(0,1fr) 56px 46px 70px 206px`（560px 窄档 `minmax(0,1fr) 52px 42px 62px 204px`），解决 `Tokens` 截断问题。
  - 精简描述表头简化为 `Tokens / 节省`，列宽调整为 `minmax(100px,136px) minmax(0,1fr) 100px 58px 96px`（560px 窄档 `minmax(96px,128px) minmax(0,1fr) 96px 56px 88px`），并对 `.dsh-tg-slim-row > .dsh-tg-num` 启用 `white-space: nowrap` 防止跨行，同时满足 `F4` 预览列 ≥ 150px 守卫。
  - 新增纯 CSS `[data-tg-tip]` 即时悬浮浮窗（80ms 弹出、深浅主题自适应、受 `@media (hover:hover)` 保护，不污染 DOM 与列宽），覆盖全站主要 tokens 展示位；`h` 包装统一保证同一元素只在 `title` 与 `data-tg-tip` 中保留一个提示源，存在 `data-tg-tip` 时丢弃原生 `title`，修复表头同时弹出浏览器原生与自定义悬浮提示的问题。
- **精简描述子视图按方案 A 收敛（`src/client.js`）**：
  - 列表数据源从全部可遮蔽工具（`slimEligibleRows`）收敛为当前策略草稿中选为「精简」的工具（`slimSelectedRows`），Tab 计数 `精简描述（N）` 与筛选下拉（`待补齐` / `已就绪` / `原文已变更` / `全部`）全部同步。
  - 普通点击「精简描述」Tab 默认停留在 `全部`；从「待补文案 →」或底部提醒跳转时仍自动聚焦 `待补齐`。
  - 未选择任何精简工具时显示空状态引导与「前往工具列表 →」一键跳转按钮；已改回常驻/按需工具的磁盘旧文案静默保留。
- **测试与系统文档同步**：
  - 更新 `tests/client.test.mjs` 受影响断言与夹具，新增 3 条回归用例（精简描述跨语言估算 tokens 与负优化警示、`scan.js` 真实序列化文本估算、精简子视图空状态跳转与 `[data-tg-tip]` 即时浮窗）；补充断言确保表头等位置的 `data-tg-tip` 不再与原生 `title` 同时出现。
  - 同步更新 `AGENTS.md`、`docs/spec.md`、`CONTRIBUTING.md`、`README.md` 与上一份交接文档接棒指针。
- **独立只读评审处理（L1 模板 5B）**：
  - 确认成立并修复（中）：统计页「真实净节省」卡内层 label 仍带 `title`，而父级带同文案 `data-tg-tip`，子元素 hover 时仍复制同一症状；已删除内层 `title`，并增加“带 `data-tg-tip` 的节点不得包含带 `title` 的后代”回归断言。
  - 确认成立并登记取舍（中）：移除静态非聚焦节点的 `title` 后，估算口径说明只对鼠标悬停或可聚焦控件的键盘 `focus-visible` 可见，读屏时主要依赖可见标签文字；已在 `docs/spec.md`「键盘与无障碍」登记，不额外给静态指标加 Tab 序列。
  - 确认成立并加固（低）：`h` 的判断收紧为仅非空字符串的 `data-tg-tip` 才接管并剥离 `title`，避免未来空提示产生空框或静默丢失原生提示。
  - 确认成立并补测（低）：统计页新增后代检查，覆盖同节点与父子节点两种重复来源。
  - 保留现状（低）：表头行仍混用原生 `title` 与 `data-tg-tip` 的外观差异，属合法原生提示范围，不影响本次修复目标。

## 2. 实测验证结果

- `npm test`：**368/368 通过**（0 失败，退出码 `0`）。
- `npm run check:counts`：`tests=368 dict=579+25=604 mismatches=0`（退出码 `0`）。
- `python3 .tools/check-agent-text.py`：`RESULT: PASS`（退出码 `0`）。

## 3. 远期可选事项

1. 待真机 DSH 设置页复核列宽、即时浮窗与精简子视图空状态表现后，提交本地改动并视需要升版发布（如 `v2.5.4`）。
2. 若 DSH 宿主后续暴露真实 tokenizer 接口，可做能力探测优先调用并在不可用时回退 `estimateTokens()`。
3. DSH `0.3.x` 实验性 SQLite 会话日志读取支持与常驻工具参数级描述精简（独立规格）。

## 4. 下一步（新会话从这里开始）

1. 先读：[AGENTS.md](../../AGENTS.md)、本文件（`docs/handoffs/2026-12-15-token-metrics-and-slim-view-scope.md`）。
2. 第一步动作：本轮改动尚在工作区未提交；可在真机 DSH 设置页复核「工具列表」「精简描述」「数据统计」的列宽、即时悬浮提示与精简子视图筛选表现，确认无误后按需提交或安排发版。
