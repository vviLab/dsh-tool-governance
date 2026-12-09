# Handoff · 2026-12-08 · 真机未验证项全量复测、UI 细节修复与文档卫生收尾

<!-- 当后续新 Handoff 接棒时，在紧邻标题下方替换为：> 当前状态：已由 `docs/handoffs/YYYY-MM-DD-<新主题>.md` 接棒 -->

> 当前状态：已补齐 `scripts/measure-usage.mjs` 两处观测缺陷修复（按 `agentPreset` 过滤 `configuredCount`、支持 `--preset`/`--baseline` 与按 `sourceHash` 历史反查 `savedDescChars`）并经第四轮独立只读 Review（0 高 / 0 中，5 项低优建议顺手全清）；自动化测试 **350/350 通过**，`npm run check:counts` 无差异；本轮升版发布 `v2.4.1` 并推送 `main` 触发自动 Release。

## 1. 本轮实际完成

- **基线 commit**：`2dea97d`（`origin/main`，`v2.4.0` 已发布）。本地新增 5 个 commit（`main` 领先 `origin/main` 5 个提交）：
  - `f1d9d77` `fix(client): 修复异步 locale 绑定、窄屏顶栏折行、模式徽标换行与向导 Esc 隔离`
  - `22d86ee` `docs: 记录真机复测闭环与缓存断点调研并同步 347 条测试计数`
  - `e54bb48` `chore(docs): 精简 AGENTS 历史交接指针并清理三份过程评审原型稿`
  - `65824bb` `style(client): 提升浅色三级文字对比度至 AA 并补齐单行徽标与表列紧凑内边距`
  - `02291cd` `docs: 补充真机复测与微调交接记录并同步文档指针与计数校验`
- **真机未验证项全量复测闭环**：
  - 完成第三方自管预设 A02 真实 DSH 会话端到端复测（`claude-code` 与 `liangshen`）。
  - 完成设置页浅色主题、英文界面、560px/440px 容器查询窄屏、O2 `preset-only` + `claude-code` 统计口径、初始化向导 3 步流程实机复核，并在复核中发现且闭环修复英文界面未生效（高）及 3 项 UI 瑕疵。
- **可选体验与无障碍微调**：
  - 新增面板作用域 `--dsh-tg-label-tertiary`（浅色 `#57606a`，白底 6.39:1 / 次级底 5.91:1，暗色保留宿主 token），使浅色 11px 三级文字达 WCAG AA 4.5:1。
  - 补齐 `.dsh-tg-badge` / `.dsh-tg-badge.warn` 单行徽标样式（`white-space:nowrap`），收紧 `.dsh-tg-table th/td` 横向内边距至 `6px 7px`。
- **文档与目录卫生**：
  - 合入缓存断点与原生 `deferLoading` 调研报告（`docs/product-specs/deferred-tool-loading-investigation.md`）并同步 `README.md`、`docs/design.md`、`AGENTS.md`。
  - 清理 `docs/spec.md` 与 `docs/product-specs/agent-preset-compatibility.md` 中已过时的「等待落地」排障措辞。
  - 精简 `AGENTS.md` 至 ≤100 行且仅保留 1 条最新交接指针；移除 `docs/ui-demo/` 下 3 份过程评审稿，仅留最终定稿原型。
- **英文界面全视图排版微调与 `deferLoading` 源码实测勘误（当前工作树，待提交）**：
  - 针对真实 `556px/564px` 面板宽度下英文版 6 大区域共 18 处变形逐项修复：顶栏 `(i)` 与 `Subagent scope` 单行不折行、指标条 `.dsh-tg-metric-item` 防粘连断词、工具列表分段列 `206px/204px` + 堆叠断点 `440px → 480px` + `"无样本" → "N/A"`、底部路径 `.dsh-tg-details-title` 改 `block` 正常省略、精简与按需目录列宽及 `summaryTierPlan` 服务端中文挡位 `Map` 本地化、统计总表 `.dsh-tg-compare-table`（`th.num` 折行 + `word-break:keep-all`）实现 `562px/564px` 零横向溢出、单预设下拉 `.is-stats`、向导盘点表 `96px×2`。
  - 二次核对 DSH `0.2.3-alpha.4` 源码并重算本机 10 场 `deepseek-official / deepseek-flash` 真实会话（17/17 次解锁当步缓存命中率 `92.2%–99.8%`，0 `tool-removal`），勘误 `deferred-tool-loading-investigation.md` / `design.md` / `AGENTS.md` 并关闭「原生 `deferLoading` 双轨改造」待确认项。
- **策略/精简/按需目录视觉对齐、控件统一与美学精修（当前工作树，待提交）**：
  - **顶栏对齐与下拉框统一**：补齐 `.dsh-tg-ghost-select` 纵向内边距（`padding: 3px 6px; line-height: 18px`）与带边框下拉框样式，与下方 `.dsh-tg-toolbar .dsh-tg-select` 视觉统一；`.dsh-tg-scope-inline-left > span`、`dsh-tg-status-chip`、`.dsh-tg-scope-static` 统一中线对齐，`.dsh-tg-vsep` 加 `margin: 0 3px` 并移除 `按需披露` 与 `含全部子代理` 间微弱 `·` 圆点。
  - **垂直间距统一与软上限提示可关闭**：为 `#dsh-tg-panel-config` 新增 `.dsh-tg-tabpanel`（`gap: 10px`），统一 `.dsh-tg-subnav` / `.dsh-tg-pane` 垂直间距为 `10px`；为 `[data-resident-soft-cap]` 新增按预设隔离的 `dismissedSoftCapByPreset` 状态与 `.dsh-tg-alert-close` 关闭按钮，并在 `tests/client.test.mjs` 补充点击关闭回归断言。
  - **配置条风格统一与起草模型溢出修复**：新增 `.dsh-tg-model-select`（`max-width: 240px; overflow: hidden; text-overflow: ellipsis`）修复长模型名把原生 `▼` 挤出边框的问题；「按需目录」与「精简描述」统一改为两行 `.dsh-tg-config-row` 结构（首行核心参数、次行左侧 `起草模型` + 右侧操作链接）及 `24px / 11px` 紧凑控件高度。
  - **美学降噪**：`.dsh-tg-tool-head` 改为无外框/无默认阴影的吸顶表头；`styles.alert` 改为 `3px` 左侧语义色条 + `8%` 浅底 + `32%` 柔和边框 + 主文字色；工具列表行与分组头分段选中态改用低饱和品牌浅底；精简/按需目录行内次级按钮（`重起草`、`编辑`）改为常态无框悬停显底；指标卡首行提至 `12.5px` 且净节省百分比以成功绿（`--dsh-tg-tone-ok`）轻强调。
  - **已核验边界（`<select>` 原生箭头）**：本机 DSH WebView / Chromium 中即使对 `[data-tg-scope] select` 声明 `appearance: none !important` 仍会绘制原生 `▼`，叠加自定义 SVG 会形成双箭头，已安全回退保留单原生箭头。
- **关键改动范围**：`src/client.js`、`tests/client.test.mjs`、`AGENTS.md`、`CONTRIBUTING.md`、`README.md`、`docs/design.md`、`docs/spec.md`、`docs/product-specs/agent-preset-compatibility.md`、`docs/product-specs/deferred-tool-loading-investigation.md`、`docs/handoffs/2026-12-08-ui-review-fixes.md`、`scripts/check-doc-counts.mjs`、本文件。

## 2. 已确认决定与文档指针

- **暂不升版发布与推送**：本轮全部 4 个本地代码/文档提交留在本地 `main`，待后续确认后再决定是否升版 `v2.4.1` 并推送 → 发布流程见 [CONTRIBUTING.md](../../CONTRIBUTING.md)。
- **可选 `locale` 服务采用 `ctx.inject(['locale'], ...)` 异步挂载 + 订阅热切换 + 无条件销毁复位**：保持 `inject: ['slots']` 不阻塞无 locale 宿主，同时解决真机异步加载竞态 → 见 [src/client.js](../../src/client.js) 与 [tests/client.test.mjs](../../tests/client.test.mjs)。
- **`docs/ui-demo/` 仅保留最终定稿交互原型**：移除 3 份多方案评审过程稿，保留 `unified-three-views-final-demo.html` 与 `settings-panel-demo.html` → 见 [AGENTS.md](../../AGENTS.md)。
- **A02 第三方自管预设真实会话验收状态更新为「已通过」** → 见 [docs/product-specs/agent-preset-compatibility.md](../product-specs/agent-preset-compatibility.md)。
- **Prompt Cache 断点根因与原生 `deferLoading` 可行性结论** → 见 [docs/product-specs/deferred-tool-loading-investigation.md](../product-specs/deferred-tool-loading-investigation.md)。

## 3. 实测验证结果

- **自动化与计数校验**：
  - `npm test` → **350/350 通过**（退出码 0，较 `v2.4.0` 基线 343 条新增 7 条回归用例：4 条客户端 UI/locale/向导用例 + 3 条 `measure-usage` 预设过滤、`sourceHash` 反查与参数解析用例）。
  - `npm run check:counts` → `tests=350 dict=501+13=514 mismatches=0`（退出码 0）。
  - 实跑 `node scripts/measure-usage.mjs --latest` → `slim resident configured=10 active=10 stale=0 savedDescChars=2638`（退出码 0）。
- **A02 真实 DSH 会话复测（本机 DSH `0.2.3-alpha.4`，`web` profile）**：
  - `claude-code`（`session-52ce4887-c0f4-4691-96b8-5ad41da25f1a`，`native`，40 工具，目录 2,261 字符）：macOS 注册的 10 个自管工具全部保持预设英文原文且未入按需目录；非自管工具（`plugin_manager`、`browser_navigate`）正常精简，`maid_audit`/`visualize` 正常折叠。
  - `liangshen`（`session-a4a03caa-7139-4139-99b3-65b52865cf38`，`ptc`）：保持直通零干预，设置页正常展示 `tool_activate` 冲突告警。
- **真实浏览器 UI 复验（`http://127.0.0.1:3080/`，零控制台报错）**：
  - 英文界面免刷新实时切换（侧栏 `工具治理` ↔ `Tool Governance` 与四视图全量生效，字符单位 `k` 量级准确）；随后针对英文版 6 大区域 18 处排版变形完成两轮实机复验，统计总表英文与中文均实测 `562px / 564px` 零横向溢出，摘要挡位显示 `Compact / Standard / Detailed`，所有行控件与徽标无重叠/无硬截断。
  - 浅色主题 `--dsh-tg-label-tertiary: #57606a` 生效，440×800 视口顶栏自动折行无重叠；向导打开后首按 `Esc` 仅关闭向导、不关闭外层设置弹窗；`claude-code` 草稿切 `preset-only` 后配置页与统计页口径一致（O2）。
  - 策略页视觉精修实机复核（`1280×835`，中文深色）：顶栏各元素 `centerY` 统一 `187.80px` 且带边框下拉框与下方一致；`#dsh-tg-panel-config` 连续 5 处纵向间距全部实测 `10px`；软上限提示条点击 `×` 立即移除且保持 `10px` 间距；「精简描述」与「按需目录」配置条同宽同位（`556px`，`起草模型` 下拉框 `235.37×24px` 箭头完整落入框内）；无框表头、左侧 `3px` 色条柔和告警、低饱和列表分段选中态、无框行内操作按钮与指标卡绿色 `68%` 均截图复核通过，无双箭头残留。
  - 复验后已撤销所有临时草稿，恢复用户原主题（玻璃）与原语言（中文）。
- **独立只读 Review（三轮，均由零历史只读子代理执行）**：
  - 第一轮（4 项 UI 修复）：定位 2 中（向导关闭后同步归焦早于挂载、无 `subscribe` 卸载未复位）+ 2 低（`null` 防御、单测补强），全部修复闭环。
  - 第二轮（浅色三级文字 + 徽标 + 文档卫生）：结论「通过」（0 高 / 0 中 / 2 低）。
  - 第三轮（英文版全视图布局微调）：定位 3 中（中文模式徽标补 `word-break:keep-all`、窄列徽标溢出省略与 `title`、堆叠断点由 `440px` 提至 `480px`）+ 1 低（`summaryTierPlan` 改用 `Map` 与自定义挡位回归用例），全部修复闭环。

## 4. 未验证项、已知限制与卡点

- **系统读屏软件（VoiceOver / NVDA）人工走查**：未运行系统级读屏音频工具，属可选人工体验验证。
- **本轮新交接文档变更（工作树）**：遵循交接规范「本轮不提交、不推送」，本交接文件与配套系统文档同步停留在本地工作树待确认提交。

## 5. 待确认问题

- **何时升版发布 `v2.4.1` 并推送 `main`**：当前 `f1d9d77` 修复了真实宿主中英文界面未生效的高优缺陷，后续如需对外发布，按 [CONTRIBUTING.md](../../CONTRIBUTING.md) 走升版清单（`package.json`、`CHANGELOG.md`、`README.md`、`docs/install-and-rollback.md`、`AGENTS.md`）并推送触发自动 Release。
- **精简范围扩展（2026-12-09 分析结论，用户已认可方向，待出 L2 规格增补后立项）**：依据本机 `standard` 预设最近会话实测（23 个常驻工具：顶层 `description` 4,310 字符 ≈ 1.5k token；参数 Schema 15,288 字符 ≈ 4.6k token，其中参数级 `description` 8,722 字符；按需目录 40 个工具 3,667 字符、以中文为主 ≈ 1.7k token；token 按 DeepSeek 官方「英文 0.3 / 中文 0.6 token 每字符」估算）：
  1. **AI 生成语言选项**：为精简文案、按需目录摘要与工具簇提示增加统一的「AI 生成语言」设置（跟随原文〔默认〕/ English / 中文）。现状：`slimDraftPrompt()`（`src/core/slim.js`）未约束输出语言，英文原文常被改写为中文，同等码点的 token 约翻倍；`catalogText()`（`src/core/policy.js`）固定模板写死中文，须一并纳入语言选项以免中英混排。已存条目需重新起草才会切换语言，`sourceHash` 不受影响；面板宜在字符数旁并列估算 token。
  2. **参数级描述纳入精简范围**：推翻 v2.1 规格「不修改参数 JSON Schema」非目标（须先更新 [v2.1-slim-resident-tools.md](../product-specs/v2.1-slim-resident-tools.md)）。边界：仅覆写参数 `description` 文本，`type` / `enum` / `required` / 默认值不动；以整份参数 Schema 哈希防陈旧并失配回退原版；安全与审批类参数（如 `acceptRisk`、`approvedBuilds`、`sandbox_permissions`、`justification`）默认锁定不可精简；按工具 opt-in，并在 `measure-usage` 增加参数报错计数做精简前后 A/B 实测。
  - **前置修复（已核实的观测缺陷，已于 `v2.4.1` 修复闭环）**：`scripts/measure-usage.mjs` 已补齐 `agentPreset` 自动识别、`--preset` / `--baseline` 参数与按 `sourceHash` 历史会话反查原始描述，实跑 `--latest` 输出 `configured=10 active=10 stale=0 savedDescChars=2638`。
- **关于原生 `deferLoading` 双轨机制（已核验关闭，无需立项）**：经 DSH `0.2.3-alpha.4` 源码二次核对与 10 场 `deepseek-official / deepseek-flash` 真实会话实测（17/17 次解锁当步缓存命中率 92.2%–99.8%，0 `tool-removal`），本插件现有 `restrict({ deny })` 冷启动折叠 + 单调解锁在 `toolUpdate: "addition-only"` 路由下已由宿主自动转译为 `defer_loading` + `tool_addition`，无缓存击穿，无需另建双轨改造 → 见 [docs/product-specs/deferred-tool-loading-investigation.md](../product-specs/deferred-tool-loading-investigation.md)。

## 6. 下一步（新会话从这里开始）

1. 先读：`AGENTS.md`、本文件；若推进 `v2.4.1` 发布则加读 `CONTRIBUTING.md`。
2. 第一步动作：确认工作树内 `deferLoading` 勘误、英文 UI 微调与本轮视觉对齐/美学精修改动是否提交到本地 `main`，随后按用户决策决定是否升版发布 `v2.4.1` 并推送。
3. 精简范围扩展：先读 [v2.1-slim-resident-tools.md](../product-specs/v2.1-slim-resident-tools.md) 与 `10-Projects/60-ai-dev-workflow/prompts/01-product-spec.md`，起草「AI 生成语言选项 + 参数级描述精简」L2 规格增补并交用户审批；动工顺序建议：修 `measure-usage` 观测缺陷 → 语言选项 → 参数级描述精简（A/B 实测通过后再默认开放）。
