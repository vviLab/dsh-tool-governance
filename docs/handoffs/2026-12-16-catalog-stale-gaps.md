# Handoff · 2026-12-16 · 补齐目录待保存缺口并发布 v2.5.5

> 当前状态：基于 `v2.5.4`（commit `17e4116`）并合并工作树中上一轮未提交的节省口径统一改动，完成两处目录口径缺口修复、真实浏览器核对、独立 Review 闭环与 `v2.5.5` 升版；提交并推送 `main` 后由 Release 工作流发布。

## 1. 本轮实际完成

- **根因**：`presetStats()` 的 `catalogStale` 只比较草稿按需工具集合与已保存集合（`catalogMatchesDraft()`），未保存的按需目录摘要/簇导语编辑不会触发「待保存」；摘要编辑器 `SummaryStudio` 卸载时清理脏标记，导致切到「统计」主标签后提示丢失；初始化向导顶部汇总条按已保存目录计算，却从不标注是否待保存。首轮独立 Review 另发现两处缺口：向导 `statsOf()` 未把摘要脏状态传给 `catalogDirty`，重进向导且已保存目录集合匹配时顶部不标「待保存」；移除卸载清理后摘要脏标记在切到直通/仅自带工具并保存后仍留在预设星标与「另有 N 个预设未保存」中，却没有可用的摘要编辑入口。
- **聚合层（`src/client.js`）**：`presetStats()` 的 `catalogStale` 改为草稿按需集合不一致或 `draft.catalogDirty === true` 时为真，并更新 JSDoc（补充 `catalogDirty?: boolean`）；策略页 `liveMetrics` / `modeStats`、统计页 `statsOf()`、对比表与初始化向导 `statsOf()` 都把当前摘要草稿的脏状态以 `catalogDirty` 传入 `presetStats()`。
- **策略 / 统计页**：未保存摘要或簇导语后，策略页指标条、统计页单预设指标条、对比表与顶部最高指标统一显示「待保存」徽标；提示文案为「目录开销按已保存策略计，保存后更新」。
- **摘要编辑器**：移除 `SummaryStudio` 卸载时清空脏状态的 effect cleanup，切换「策略 / 统计」主标签后未保存草稿与「待保存」标记保留（草稿仍只存在内存中，点保存才落盘）；新增 `summaryDirtyOf()` 只在当前草稿模式为 `governance` 时让摘要脏状态参与策略页/统计页/向导的展示与跨预设聚合（下拉星标、另有 preset 计数、统计 `dirtyOf`），切到直通或 `preset-only` 后不残留，草稿仍留内存，切回治理解锁时继续显示。
- **初始化向导**：`hasStaleCatalog` 基于带 `catalogDirty` 的 `statsOf()` 判断，顶部汇总节省数字追加「（待保存）」，并复用已有估算说明键追加「目录开销按已保存策略计，保存后更新」的悬浮说明；按当前保存策略预填的重进向导同样覆盖未保存摘要。
- **回归测试（`tests/client.test.mjs`）**：新增初始化向导顶部汇总条在集合不匹配时标「待保存」、干净状态不标的用例；新增「未保存目录摘要编辑在策略页与统计页切换后持续标待保存」渲染用例；新增「重进向导且已保存目录集合匹配时，未保存摘要仍标待保存」用例；新增「摘要未保存后切直通并保存，不再残留星标/浮条/另有预设提示」用例；`presetStats` 的 `catalogDirty` 断言补齐；同步补全统计单预设视图中的半截注释（测试总数 388 条）。
- **真实浏览器核对（1280×800，DSH Web GUI，面板内容区 904px）**：在按需目录子视图给 multi-agent 簇导语追加字符后，策略页指标条出现「待保存」徽标且保持单行不折行；切到「统计」页后对比表 7 列总宽 902px 无横向溢出，标准模式行节省列显示「74% / 64% 待保存」；点「撤销」丢弃草稿后提示消失、簇导语恢复原值；用户配置文件 `/Users/ritian/.dsh/profiles/web/tool-governance.json` 未改动（mtime 仍为 2026-12-16 22:47:14 CST）。
- **文档与版本**：升版 `package.json` 为 `2.5.5`，新增 CHANGELOG `v2.5.5` 段；同步 `README.md`、`docs/install-and-rollback.md`、`AGENTS.md` 的安装版本号；更新 `AGENTS.md` 最新进展/禁区/交接指针、`CONTRIBUTING.md` 测试数、`docs/spec.md` 版本证据与统计口径条款；上一份交接标记为历史状态。

## 2. 已确认决定与文档指针

- 未保存摘要/簇导语一律复用 `catalogStale` 与「待保存」徽标，不新增第二套提示状态 → 见 `src/client.js` `presetStats()` 与 `docs/spec.md` 统计口径。
- 摘要草稿跨主标签切换保留在内存中，不持久化；「撤销」或刷新页面即丢弃 → 见 `SummaryStudio`。
- 摘要脏标记仅在当前草稿模式为治理时参与展示与聚合，避免非治理保存后留无处清除的残留标记；草稿不随模式切换清空，切回治理解锁重新呈现 → 见 `summaryDirtyOf()`。
- 向导顶部汇总条沿用已保存目录估算，仅在摘要未保存时追加「（待保存）」提示，不新增草稿目录预览接口。
- 节省值继续只取 `presetStats()` 的 `netSaving` 与 `withCatalogSaving`，策略页与统计页共享同一聚合（见 `AGENTS.md` 禁区）。

## 3. 实测验证结果

- `npm test`：通过，`tests 388 / pass 388 / fail 0`（本轮共新增 4 条渲染用例 + `catalogDirty` 断言补充）。
- `npm run check:counts`：通过（`tests=388 dict=601+25=626 mismatches=0`，以实际输出为准）。
- `python3 .tools/check-agent-text.py`（工作区根）：`RESULT: PASS`。
- `node scripts/extract-release-notes.mjs --version 2.5.5 --latest v2.5.4 --repo vviLab/dsh-tool-governance`：能截取 CHANGELOG 的 `v2.5.5` 段并生成 Full Changelog 链接。
- 隔离安装实测（`DSH_HOME=/Users/ritian/Desktop/Work/.tmp/release-verify-v2.5.5/dsh-home`，本地 `npm pack` 生成的 `dsh-tool-governance-2.5.5.tgz`）：`dsh plugin --profile tgverify add <tgz>` 退出码 0、`--dump-config` 出现 `id: tool-governance`，`dsh plugin --profile tgverify remove dsh-tool-governance` 退出码 0、卸载后 `--dump-config` 中 `tool-governance` 计数为 0；临时目录已清理（npm pack 使用独立 `npm_config_cache`，未触碰 `~/.npm`）。
- 真实浏览器核对：已通过（见第 1 节）。
- 独立只读 Review：第一轮 0 高 / 2 中 / 3 低。已修复两中（向导顶部识别未保存摘要；摘要脏标记在非治理模式不参与展示与聚合）与两低（`presetStats` JSDoc 缺 `catalogDirty`；统计单预设视图半截注释），并补 2 条渲染用例。第二轮复审确认 0 高 / 0 中，第一轮问题全部修复；复审指出的 1 处低风险文档计数不一致（`docs/spec.md` 行 5 仍写 386）与 1 处 handoff 表述不准确已修正，另 1 条低风险提示（新增用例直接以 `onDirtyChange(true)` 模拟摘要未保存，真实编辑路径由既有簇导语用例覆盖）如实保留。

## 4. 未完成项与风险提示

- 摘要未保存状态的渲染用例通过直接调用 `onDirtyChange(true)` 模拟，未走真实字段编辑计算脏状态的路径；真实编辑与保存路径由既有 `SummaryStudio` 簇导语用例覆盖。
- 浏览器核对只覆盖 1280×800 窗口下的 904px 面板宽度，未覆盖 440px 窄屏断点；按需目录摘要草稿仅在内存中，刷新页面即丢失（与既有设计一致）。
