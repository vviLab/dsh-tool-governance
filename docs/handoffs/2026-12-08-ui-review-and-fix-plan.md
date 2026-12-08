# Handoff · 2026-12-08 · 设置页 UI 独立审核与修复计划定稿

> 当前状态：本轮为**只读审核 + 计划定稿**，未改动 `src/`、未提交、未升版、未推送。后续修复从「下一步」一节接棒。

## 1. 本轮实际完成

- **基线 commit**：`6fc47d8`（`v2.3.0`），审核开始与结束时工作树均干净（`git status --short` 无输出）。
- **本轮产出（新增文件，均未 `git add`）**：
  - `docs/exec-plans/active/2026-12-08-ui-review-fix-plan.md`：修复计划，含 31 项问题总表（ID / 严重度 / 证据等级 / 批次）、批次 A–G 明细、决策记录 Q1–Q8、验收与回归要求、延后项、未验证项。
  - 本文件。
- **同步修改**：`AGENTS.md`（最新进展补记本轮审核与计划、唯一一条「最新交接指针」替换为本文件、新增修复计划路由行）；`docs/handoffs/2026-12-08-ui-unification-and-search.md` 顶部追加接棒横幅。
- **未改动**：`src/`、`tests/`、`README.md`、`docs/spec.md`、`docs/design.md`、`docs/ui-demo/` 全部保持原状。
- **审核方法**：主代理通读 `src/client.js`（4540 行）关键段 + 在运行中的 DSH Web GUI（profile `web`，插件以 `link:` 安装）逐视图截图走查 + 对可疑色块做像素取色与 WCAG 对比度计算；另派两个零历史只读子代理分别做 UX 评审与主题 token / i18n / 无障碍合规评审，其结论经主代理逐条回源复核后采纳。浏览器标签页已关闭。

## 2. 已确认决定与文档指针

- 全部 8 个决策（Q1 跨预设草稿按预设分桶、Q2 三视图默认「全部」、Q3 全量抽取 534 条文案并补中英、Q4 术语以文档四态命名为准、Q5 窄屏改为按面板宽度判断、Q6 「全设为常驻」保留受保护项、Q7 升 `v2.4.0` 并按批次拆 commit、Q8 按钮用短词 + 悬停提示用全称）→ 见 [docs/exec-plans/active/2026-12-08-ui-review-fix-plan.md](../exec-plans/active/2026-12-08-ui-review-fix-plan.md) §6 与 §6.1。
- 问题清单与每项的触发条件、现状（含 `src/client.js` 行号）、修复方向、验收标准 → 见同一文档 §4 与 §5。
- 上一轮三视图 UI 统一与原型的上下文 → 见 [docs/handoffs/2026-12-08-ui-unification-and-search.md](2026-12-08-ui-unification-and-search.md)。

## 3. 实测验证结果

- **实机走查（深色主题，视口 1280×800）**：工具列表 / 精简描述 / 按需目录 / 统计四页均正常渲染；控制台仅有宿主 `dsh-market` 遥测的 CORS 报错，与本插件无关；插件自身零报错。
- **实测确认的问题**：
  - 「精简描述」页签显示「（21）」而默认筛选「可精简 ≥600字」下列表为空；空态文案引导的「全部可遮蔽」在下拉中不存在（实际为「全部（N）」）。
  - 绿色徽标渲染像素 `rgb(21,128,61)`，面板底 `rgb(35,35,36)` → 对比度 **3.13:1**；次级底 `rgb(44,44,46)` → **2.78:1**；白底 5.02:1。
- **宿主主题定义核对**（`dsh-client-ui-theme/src/styles/design-platform.css`）：`--dsw-alias-state-success-label` 与 `--dsw-static-green-700` 均**未定义**（故 `TOKEN.ok` 永远退化为硬编码 `#15803d`）；`--dsw-alias-state-warn-label` 解析为 `--dsw-static-amber-600: rgb(221,134,41)`，白底 **2.79:1**、深色底 5.62:1；浅色下 `--dsw-alias-bg-layer-1` 与 `bg-layer-2` 同值；`--dsw-alias-border-l1` 浅 `rgba(0,0,0,0.04)` / 深 `rgba(255,255,255,0.06)`。
- **静态确认**：`src/client.js` 内 `locale|i18n|useTranslation` 零命中；其余问题均按行号逐条核对源码确认。
- **未执行**：`npm test`（313 条为文档记载值，本轮未复核）。

## 4. 未验证项、已知限制与卡点

- `npm test` 未跑，现有测试是否已覆盖部分问题未知；开工前须先实跑记录基线。
- 窄屏区间未实测（视口固定 1280×800），F1–F3 属推导；Q5 的容器查询方案依赖「宿主设置页是否为独立滚动容器、宽度是否随视口变化」，**未实测前不得定断点数值**。
- 浅色主题未实机渲染，C2–C4 结论来自宿主 CSS 定义值与 WCAG 公式。
- 未用读屏软件实测，E2/E3 的播报行为属规范推导。
- 仅在本机 DSH 版本核对 token 存在性；插件声明 `engines.dsh >=0.2.3-alpha.3 <0.3.0`，其它版本未核实。
- 宿主 `ThemeRuntime.overrideTokens` 可覆盖任意 token，若用户自定义主题，C1/C2 数值需重算。
- 未审查 `docs/ui-demo/settings-panel-demo.html`、`slim-ux-proposals-demo.html` 与两份评审稿。
- **卡点（Q3 全量 i18n 落地路径未定）**：`src/client.js` 仅 `require('react')`，语言字符串送达浏览器的通道尚未确认（宿主 `ctx.locale.register` + 服务端下发，或新增只读 locale 路由）；不得为 i18n 引入独立 `node_modules` 依赖或破坏零构建加载约定。

## 5. 待确认问题

- **Q3 全量 i18n 是否单独拆到 `v2.5.0`**：它是本轮工作量最大项；已向用户提出「v2.4.0 先发状态/颜色/默认态，i18n 拆到下一版」的选项，尚未答复。
- **是否立即生成 `docs/exec-plans/active/feature_list.json`**：按 L2 流程须先人工确认清单再开工。

## 6. 下一步（新会话从这里开始）

1. 先读：`AGENTS.md`、本文件、[docs/exec-plans/active/2026-12-08-ui-review-fix-plan.md](../exec-plans/active/2026-12-08-ui-review-fix-plan.md)。
2. 第一步动作：按 `10-Projects/60-ai-dev-workflow/prompts/04-build-and-verify.md` 把计划文档 §4/§5 的 31 项拆成 `docs/exec-plans/active/feature_list.json`（每项含 `id`/`category`/`description`/`steps`/`passes`/`evidence`/`blocker`，初始 `passes` 全 `false`、`evidence`/`blocker` 空串），交用户确认后再开工。
3. 开工前置：实跑 `npm test` 记录基线；确认 §5 两个待确认问题；确认 Q3 i18n 落地路径与 Q5 面板宽度实测方案。
4. 推进顺序建议：批次 A（状态一致性 5 项）+ B（默认态）→ C（主题对比度与 token）→ E（无障碍）→ G（流程与统计）→ F（窄屏，需先实测）→ D（文案与 i18n，工作量最大）；收尾升 `v2.4.0` 并同步 `README.md`、`docs/install-and-rollback.md`、`AGENTS.md` 版本号，本地交付不推送。
5. 修完按 `10-Projects/60-ai-dev-workflow/prompts/05-review-and-walkthrough.md` 做零历史独立 Review（只审不改），直至 0 高 / 0 中。
