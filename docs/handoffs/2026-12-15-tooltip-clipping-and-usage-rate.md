# Handoff · 2026-12-15 · 悬浮提示裁切、使用率超 100% 修复与估算 Token 口径核实

> 当前状态：已由 `docs/handoffs/2026-12-15-hmr-zombie-teardown-and-loader-verify.md` 接棒

> 历史摘要：基于 `v2.5.3`（本地未提交、未升版、未发版）完成三项反馈修复——Tokens 等提示不再被裁剪、使用率表头/单元格补齐自定义提示、使用率不再超过 100%。自动化测试 **373/373 通过**，`npm run check:counts` 零差异，Chrome 冒烟 9/9 通过；首轮独立 Review 的 1 个中风险与其余已确认低风险项已修复；修复后针对性复核通过，无高/中严重度；同时完成估算 Token 口径核实（未改公式，见第 2 节），剩余低风险见第 4 节。

## 1. 本轮实际完成

- **悬浮提示改为挂载 `body` 的 fixed 浮层（`src/client.js`）**：移除会因窄容器/滚动容器裁切的 `[data-tg-tip]::after` 伪元素与 `overflow: visible` 覆盖；新增单一浮层、`pointerover`/`pointerout`/`focusin`/`focusout` 事件委托、视口夹紧与上下翻转、`aria-describedby` 关联。浮层用宿主 `--dsw-alias-*` 变量，离开面板 `[data-tg-scope]` 后样式不丢失。
- **提示生命周期**：提示可见期间用 `MutationObserver` 跟踪触发元素的 `data-tg-tip`，文案变化即更新；触发元素从 DOM 移除或状态刷新后，在下一次滚动/缩放/指针事件时通过 `isConnected` 守卫隐藏，不再把零尺寸 rect 留在视口左上角；清理时断开 observer、移除监听与浮层。
- **使用率提示补齐（`src/client.js`）**：工具列表与统计页（单预设分析）的「使用率」表头、行内数字均接入 `data-tg-tip`，不再依赖不稳定的浏览器原生 `title`；`h` 包装继续保证同一元素不同时输出 `title` 与 `data-tg-tip`。
- **使用率统计口径（`src/core/sessions.js`、`src/core/scan.js`、`src/index.js`）**：`scanHistory()` 对每个工具统计「采样窗口内可见或调用过该工具的会话数」，分母取并集，因此调用过但未出现在请求头中的工具（PTC 内层 dispatch、延迟加载等）不再超过 100%。`sessionCount()` 把非数值/负数频率计数按 0 处理；聚类均值与预设行防御性夹紧。
- **测试**：`tests/client.test.mjs` 新增浮层生命周期假 DOM 测试、统计页使用率提示测试与根 `data-tg-scope` 断言；`tests/measure-usage.test.mjs` 增加 NaN 频率断言；`tests/sessions.test.mjs` 增加已调用但未在请求头列出工具的回归测试。`loadClient()` 测试夹具支持注入 `window` 属性。
- **文档同步**：`README.md` 新增“估算 Token 只用于相对比较”的已知限制；`docs/spec.md` 补充浮层裁切/实时文案/移除行为、非数值计数与估算 Token 口径边界；`docs/product-specs/v2.0-sparse-model-performance.md` 补充 `sessionCount()` 与并集口径；`AGENTS.md`、`CONTRIBUTING.md` 测试数更新为 373，并在最新进展记录估算口径边界。
- 关键改动范围：`src/client.js`、`src/core/sessions.js`、`src/core/scan.js`、`src/index.js`、`tests/client.test.mjs`、`tests/sessions.test.mjs`、`tests/measure-usage.test.mjs`、`README.md`、`docs/spec.md`、`docs/product-specs/v2.0-sparse-model-performance.md`、`AGENTS.md`、`CONTRIBUTING.md`。
- 基线 commit：`dc00751`。工作树同时包含上一轮未提交的 `v2.5.3` 估算 tokens / UI 收口改动（`README.md`、旧 handoff、`src/client.js` 的对应部分等）；本轮与上一轮均未提交、未发版。

## 2. 已确认决定与文档指针

- 浮层使用 `body` 级 fixed 层、视口夹紧/翻转，静态指标文本不强行加入 Tab 序列；`title` 与 `data-tg-tip` 互斥 → 见 `docs/spec.md`。
- 使用率 = 调用过该工具的采样会话数 ÷ 采样窗口内可见或调用过该工具的会话数；旧数据非数值字段按 0 处理 → 见 `docs/spec.md`、`docs/product-specs/v2.0-sparse-model-performance.md`。
- 独立 Review 的修复策略：中风险生命周期测试必须补；低风险中的触发器移除、动态文案、NaN% 一并修复；滚动条宽度的 `100vw` 边缘未改动（当前未复现文字裁切）；静态指标键盘不可聚焦为既有设计，不扩大 Tab 序列。
- **估算 Token 口径（用户追加询问）**：已核对 DeepSeek 官方[《Token 用量计算》](https://api-docs.deepseek.com/zh-cn/quick_start/token_usage/)（2026-12-15）：文档给出的 1 个英文字符 ≈ 0.3 token、1 个中文字符 ≈ 0.6 token 是平均换算，并明确不同模型分词不同、实际以模型返回的 `usage` 为准。当前 `estimateTokens()` 以 ASCII 0.3 / 非 ASCII 0.6 对实际序列化定义与文案估算；评估结论是作为量级与相对比较合理，不能作为精确 token 或跨模型预算依据，JSON 标点、英文键名、短词与特殊 token 未计入、可能低估；本轮未修改公式，已在 `README.md` 与 `docs/spec.md` 标注边界，是否进一步修改设置页 tooltip 待确认。

## 3. 实测验证结果

- `npm test`：**373/373 通过**，0 失败，退出码 0。
- `npm run check:counts`：`tests=373 dict=580+25=605 mismatches=0`。
- Chrome 冒烟（加载真实 `src/client.js` 的 `.tmp/tool-governance-tooltip/floating-check.html`）：9/9 PASS，浮层在裁剪容器外、视口内、文案完整、pointerout 隐藏、dispose 移除。
- `python3 .tools/check-naming.py --type auto .../docs/handoffs/2026-12-15-tooltip-clipping-and-usage-rate.md`：PASS。
- `python3 .tools/check-agent-text.py`：PASS（退出码 0）。
- 本轮文档更新后复跑（2026-12-15）：`npm test` 373/373、`npm run check:counts` `tests=373 dict=580+25=605 mismatches=0`、`python3 .tools/check-agent-text.py` PASS、`git diff --check` 退出码 0；`AGENTS.md` 仍为 91 行（<100）。

## 4. 未验证项、已知限制与卡点

- 未在真实 DSH 设置页重新加载并手动悬停验证；当前验证是组件级渲染测试 + Chrome 加载真实 `src/client.js` 的冒烟页，未覆盖宿主 React/真实滚动容器的全部组合。
- 浮层定位按 `window.innerWidth/innerHeight` 计算，未单独处理经典滚动条占用宽度；现有场景未复现文字裁切。
- 估算 tokens 仍为 DeepSeek 官方按字符平均换算的近似口径（ASCII 0.3 / 非 ASCII 0.6），未接入宿主 tokenizer 或真实 usage 校准；工具定义序列化 JSON 的标点/英文键名/短词与特殊 token 可能使实际值偏高，不能作为精确计费或上下文硬上限。
- 修复后只读复核（`reviewer-fix`）：无高/中严重度、无新增阻塞；复核为静态，未运行测试或浏览器。剩余低风险：① 触发元素被移除且无后续事件时，浮层只在下一布局/指针事件隐藏，`docs/spec.md` 已按此措辞（不再声称“随即隐藏”）；② 视口宽度包含经典滚动条占用；③ 预设行异常频率未单独做 REST 级断言（与聚类共用 `sessionCount()`）。
- 无用户指定的提交/发布授权；本轮不提交、不推送、不发版。

## 5. 待确认问题

- 是否要把设置页里估算 tokens 的 tooltip 也补上「按 DeepSeek 平均换算，实际以当前模型 usage 为准」，或后续接入更精确的 tokenizer/usage？
- 是否需要把浮层宽度从 `viewport` 宽改为 `documentElement.clientWidth`，以覆盖带经典滚动条并出现贴边裁切的场景？
- 是否接受当前工作树与上一轮 `v2.5.3` 改动一并保留、暂不提交？

## 6. 下一步（新会话从这里开始）

1. 先读：`AGENTS.md`、`README.md`、`docs/spec.md`、`docs/product-specs/v2.0-sparse-model-performance.md`、本文件。
2. 针对性复核已通过；剩余仅非阻塞低风险。如获用户授权提交/发版，先复跑 `npm test`、`npm run check:counts` 与 `python3 .tools/check-agent-text.py`，再按 `CONTRIBUTING.md` 的发布流程处理；本轮未提交、未推送、未发版。
