# Handoff · 2026-12-15 · 策略页与统计页节省口径统一为「净节省 / 含目录」双数

> 历史状态：已由 `docs/handoffs/2026-12-16-catalog-stale-gaps.md` 接棒（2026-12-16 补齐两处目录口径缺口并发布 `v2.5.5`）。当时基于工作树（含上一轮未提交的热重载与估算 tokens 修复；本轮未提交、未升版、未发版）完成节省口径统一。策略页与统计页从此共用 `presetStats()` 一组口径，界面同时给出「净节省」与「含目录」两个数。

## 1. 本轮实际完成

- **根因**：策略页调 `draftMetrics().netSaving`（只算工具定义），统计页调 `presetStats().trueSaving`（再扣按需目录 tokens），同一预设因此出现 70% 与 60% 两个「节省」。
- **聚合层收口（`src/client.js`）**：删除 `draftMetrics` 与 `trueSaving`；`presetStats()` 输出 `netSaving`（工具定义口径）与 `withCatalogSaving`（再扣按需目录估算 tokens），新增 `catalogStale`（草稿按需集合与已保存集合不一致时为真）。策略页的 `savedMetrics` / `liveMetrics` 改用 `presetStats()`。
- **策略页展示**：主指标行显示「· 净节省 X%」，有目录时并列「· 含目录 Y%」，草稿变更期间该数旁显示「待保存」徽标并悬浮说明保存后更新；次行在治理模式且目录非零时加「· 目录开销」项；目录为 0 时只显示一个数。
- **统计页展示**：全部预设对比表保留单列「节省」，单元格在有目录时显示 `X% / Y%`、无目录时只显示 `X%`；「全部预设对比」顶部指标改用「最高含目录节省」（无目录时「最高净节省」）；单预设指标条同时显示「· 净节省」与「· 含目录」，目录说明文案改指向「含目录」；初始化向导文案同步为「净节省」并在有目录时追加「含目录」，汇总节省扣除目录成本。
- **文案与词典**：`src/client.js` 的 `DICTIONARY_EN` 新增对应词条，旧词条保留无害。
- **回归测试（`tests/client.test.mjs`）**：重写 `draftMetrics` 相关断言为 `presetStats`；新增 `catalogStale` 匹配/不匹配、三模式 `withCatalogSaving` 等断言；更新策略页与统计页文案断言；新增渲染级用例覆盖单预设与对比页的「待保存」徽标、混合目录/无目录顶部指标标签、空目录 stale 的 `—` + 「待保存」、全部直通时回落到「最高净节省」（测试总数保持 384 条）。
- **独立只读 Review 闭环**：首轮 0 高 / 2 中 / 3 低；已修 2 中（混合预设顶部标签按是否存在任一目录预设判断；对比表与顶部指标补「待保存」徽标）与 1 低（stale 且已保存目录为空时「含目录」显示 `—` 而非重复百分数），并补渲染级测试；第二轮复审确认 0 高 / 0 中 / 3 低；其中顶部最高指标空目录 stale 未显示 `—` 已修并补断言，测试缺口已补，剩余 1 低（簇导语变更不触发 `catalogStale`）与 1 低（向导顶部汇总条为独立估算、不扣目录成本）为明确范围限制已写入 `docs/spec.md`，历史文档引用不计。
- **文档同步**：`AGENTS.md`（进展 ⑩、禁区、最新交接指针）、`docs/spec.md`（版本证据段与统计口径条款）、`README.md`（节省双数说明）、`CONTRIBUTING.md`（测试数 384）、本交接。
- 本轮直接修改：`src/client.js`、`tests/client.test.mjs`、`AGENTS.md`、`docs/spec.md`、`README.md`、`CONTRIBUTING.md`、`docs/handoffs/2026-12-15-unified-saving-metric.md`。工作树同时保留上一轮未提交改动。

## 2. 已确认决定与文档指针

- 两页统一显示「净节省 X% · 含目录 Y%」，不设主指标之外的第三个「真实净节省」叫法 → 见 `docs/spec.md` 统计口径。
- 只保留 `presetStats` 一个聚合器，删除 `draftMetrics` 与 `trueSaving` → 见 `AGENTS.md` 禁区。
- 草稿按需集合变化时继续用已保存目录值，`catalogStale` 标记并在界面显示「待保存」；不新增草稿目录预览接口 → 见 `src/client.js` `catalogMatchesDraft()`。
- 全部预设对比表用单列「节省」斜线双数，不加列；策略页治理模式补「· 目录开销」项；目录为 0 时只显示一个数 → 见 `src/client.js` 统计与指标渲染。
- 前端统一口径，后端 `/state.metrics` 保持不动（本轮不碰）→ 见 `src/index.js` 未修改。
- `catalogStale` 仅比较按需工具集合，不含簇导语等目录文本变更；这是本轮已确认范围，不是遗漏 → 见 `docs/spec.md` 统计口径。

## 3. 实测验证结果

- `npm test`：384 条全绿（含新增的 stale 徽标与混合预设标签渲染用例）。
- `npm run check:counts`：通过（`tests=384 dict=601+25=626 mismatches=0`，以实际输出为准）。
- `python3 .tools/check-agent-text.py`：通过。
- 独立只读 Review：首轮 0 高 / 2 中 / 3 低，2 中与 1 低已修复并补测试；剩余 1 低为范围限制已写入 spec。

## 4. 未完成项与风险提示

- 未升版、未提交、未发布；`package.json` 版本仍为 `2.5.4`。
- 向导顶部汇总条仍按已保存目录计算估算百分比，不随草稿 stale 改标；这是与逐项卡片「含目录 —（待保存）」不同的独立估算口径，本轮未改。
- 未在真实浏览器中逐屏核对徽标窄屏折行与对比表宽度，仅有渲染树断言与源码断言。
