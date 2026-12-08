# Handoff · 2026-12-08 · 设置页 UI 审核 31 项修复与 v2.4.0 升版

> 当前状态：已由 `docs/handoffs/2026-12-08-live-verification-and-polish.md` 接棒

> 历史状态：A–G 全部批次已实现，随后经「实机走查」「零历史只读 Review」与「真机未验证项全量复测 + 4 项修复」闭环；自动化测试 **347/347 通过**，`npm run check:counts` 无差异；`v2.4.0` 已在 `9e20fa6` 发布，本次真机复测修复（英文界面异步 `locale` 绑定与实时切换、统计模式徽标单行、440px 顶栏折行、向导焦点与 `Esc` 隔离）及调研文档同步于本轮本地提交。

## 1. 本轮实际完成

- **基线 commit**：`6fc47d8`（v2.3.0）。v2.4.0 阶段按四组推进：

  | 阶段 | commit | 内容 |
  | --- | --- | --- |
  | A–G 批次 | `5586324` → `27220fc` → `db0086d` → `9741ca4` | 跨预设草稿分桶与默认落地态；键盘与无障碍、容器查询窄屏、流程与统计口径；全量文案抽取（中英双语）与术语统一；升版 v2.4.0 并同步文档 |
  | 实机走查 | `b5686b3`、`7775b37`、`f209ea3`、`952803c` | 修复 3 处只在真机暴露的缺陷；再按 564/520/400 三档复现并修复 3 处窄屏排版缺陷 |
  | 自查与收尾 | `c26c08b`、`a407423`、`ad8b657`、`3ef86d2`、`9e485cf`、`ac8f241`、`967408a`、`98746d5` | 归档计划与清单；hooks 顺序守门；locale 注册失败降级；统计条分母与分段对齐；README 补新能力 |
  | 第二轮 Review 闭环 | `e043384` → `934df6a`（17 个） | B1–B4、S1–S5、O5 逐项修复，并把两条空转用例改成真断言 |

- **验收清单**：`docs/exec-plans/completed/2026-12-08-ui-review-feature_list.json` 的 F01–F31 全部 `passes: true`，每项带实测证据（`evidence` 字段）。

## 2. 分批次实现要点

### A 状态一致性（`5586324`）

- **A1**：`slimDrafts` → `slimDraftsByPreset`，读 / 写 / 保存提交 / 撤销四处同源；新增纯函数 `slimDirtyNames(drafts, savedTextOf, names)` 驱动 `slimDraftDirty`，并接入 `activeDirty`、`anyDirty`、预设下拉脏标与统计页 `dirtyOf`。
- **A2**：`setClusterState` 增加 `conflictLoader` 跳过分支，与「套用推荐」同一判据；受保护行不渲染可编辑控件。
- **A3**：`collapsedInSearch` / `slimCollapsedInSearch` / `collapsedClustersInSearch` 三份状态——搜索中默认展开，点击同时写搜索态与持久态，清空搜索不回退。
- **A4**：`FILTER_LABELS` 统一驱动下拉与空态文案（「当前筛选「禁用」下没有工具」+「清除筛选」）；切预设与统计页跳转均 `setFilter('all')`。
- **A5**：新增 `firstOtherDirty` + `switchPreset`，「另有 N 个预设未保存」pill 与保存条均可点击跳转。

### B 默认落地态

- `slimFilter` 默认 `'all'`，切预设不再回落 `recommend`；`SLIM_FILTER_LABELS` 带计数；页签数字改 `slimEligibleRows.length`，与「全部」同口径。

### C 主题对比度与 token

- 文字色改为按主题声明的 `--dsh-tg-tone-ok/warn/error`：浅色 `#15803d` / `#b45309` / `#cf222e`，暗色 `green-400` / `amber-400` / **`#ff8a8a`**（暗色 error 后来在第二轮 Review 中从 `red-400` 换掉，原因见 §4.1 B3）。
- 实测对比度（两套主题各取 layer-1 与 surface-2 两层表面，共 12 组，全部 ≥ 4.5:1）：

  | 色调 | 浅色 layer-1 / surface-2 | 暗色 layer-1 / surface-2 |
  | --- | --- | --- |
  | ok | 5.02 / 4.64 | 8.03 / 6.19 |
  | warn | 5.02 / 4.64 | 8.21 / 6.32 |
  | error | 5.36 / 4.95 | 6.92 / 5.33 |
- 删除对宿主**不存在**的 `--dsw-alias-state-success-label`、`--dsw-static-green-700` 的引用（此前 `TOKEN.ok` 永远退化为硬编码值）。
- 新增 `--dsh-tg-surface-2`（浅 `neutral-bluish-60` / 暗 `bg-layer-3`），替换 30 处与 `bg-layer-1` 同值的次级表面。
- 控件边框 `border-l1` → `border-l2`；三处硬编码阴影改 `--dsw-elevation-panel` / `--dsw-elevation-prominent`；六处 `:focus-visible` 改 `--dsw-focus-ring-color`；主按钮 hover 去掉 `brightness()`。
- hover 守卫：本批先包了 7 条（按钮类），第二轮 Review 指出余下 12 条仍是裸 `:hover`，现已全部包裹，`PANEL_CSS` 内共 19 条 `@media (hover:hover)`，无遗漏（见 §4.1 S4）。

### D i18n 与术语（`db0086d`）

- `LOCALE_NS = 'plugin.toolGovernance'`；`t(key, params)` 以**中文源码为键**，`{p0}` 等占位符在缺字典时原样回退，不会渲染成裸标识符。
- `apply(ctx)` 用能力探测读取 `ctx.get('locale')`（不写进 `inject`），有 `register` + `bind` 时注册 `{zh, en}` 并以 `locale.bind` 重绑 `t`；宿主无 locale 服务时面板照常挂载、显示中文。
- 共抽取 **514 条**（501 条主字典 + 13 条句内片段，后者仅作为其他键的参数出现）。英文全部人工翻译；测试断言占位符集合与源串逐一相同。
- 术语统一为「直通 / 治理 / 完整常驻 / 精简常驻 / 按需披露 / 彻底屏蔽」；顶层开关标签由「关闭 · 开启」改为「直通 · 治理」；「目录摘要」统一为「按需目录」。
- 内部术语去泄漏：码点 → 字符、`tool-governance.json(.bak)` → 「原配置已自动备份」、`keepPrefixes` / `keep` → 「前缀保留 / 额外保留 / 保留名单」、`POST /initialize` → 「原子写入的配置」、`tg_load_tools` → 「按需加载器」、`description getter` → 「描述由运行期动态生成」。

### E 无障碍（`27220fc`）

- slim / sum 行补 `role=button` / `tabIndex=0` / `aria-expanded` / `onKeyDown`（Enter、Space，保留文本选中守卫）。
- 新增 `tablistKeyHandler`（←/→/Home/End，切换即聚焦）；两层 tablist 全部补 `id` / `aria-controls` / `tabIndex`，对应 5 个 `role=tabpanel` + `aria-labelledby`。
- 7 处脏点统一 `aria-hidden`；`MessageBar` 按 tone 输出 `role=alert` / `role=status` + `aria-live`；19 处 `th` 补 `scope=col`；向导改 `role=dialog` + `aria-modal` + `aria-labelledby`。
- 「更多」菜单：`aria-controls` 指向真实菜单、打开即聚焦首项、Escape 关闭并归还焦点到 `#dsh-tg-more-btn`、↑/↓/Home/End 在 `menuitem` 间移动。

### F 窄屏

- 面板根建 `container-type: inline-size`（`container-name: tg`），`@media` 改 `@container tg (max-width: 560px)` 与 `(max-width: 440px)` 两档；实测宿主面板 824px、内容列约 564px，故 560px 档确实会命中。
- 窄屏不再 `display:none` 掉 `.dsh-tg-num`，关键数字保留；440px 档整行堆叠。

### G 流程与统计

- **G1**：`activeDirty` 改为随预设而非子视图，在「按需目录 / 精简描述」下策略草稿仍显示悬浮保存条。
- **G2**：损坏 / 失效预设给出可见原因说明，统计表加「损坏」「建议直通」徽标。
- **G3**：「全设为常驻」改用 `draftStateOf(row)` 保留上游自管禁用与失效条目。
- **G4**：`presetStats` 新增 `budgetChars = totalChars + upstreamChars` 供堆叠条使用，界面注明两个分母的构成。
- **G5**：状态徽标列 72 → 86px 且允许换行，「待补文案 →」不再被裁切。
- **G6**：起草 / 保存按钮禁用时给出原因；待补阻塞提示「改回常驻或按需」的替代路径；`refreshing` 在头部显示 `role=status` 的「刷新中…」。

## 3. 实机走查发现并修复的缺陷（`7775b37`）

这三处**都在当时全部通过的自动化测试下仍然存在**，只在真实 DSH 面板里才暴露，是本轮最值得记录的教训：

1. **React error #310（渲染期 hooks 数量变化）** —— 面板整块崩溃，控制台报 `slot entry crashed in 'settings.section'`。原因：E 批次把 `switchPreset` 写成 `useCallback`，而它位于 `Panel` 的 loading / error 两个提前 `return` 之下；面板先渲染 loading、再渲染 ready 时 hook 数量不一致。已改为普通函数并加注释说明为何此处不能包 `useCallback`。
2. **精简描述表头文字重叠** —— 564px 内容列下，第二列标题「精简描述预览（点击行展开编辑）」与第三列「字数 / 节省」叠压。改为表头短标题「精简描述预览」，完整说明移入 `title`，并补字典条目。
3. 复核：三视图、统计页、单预设分析、更多菜单（Escape 关闭）均正常渲染；控制台除无关的 `dsh-market` 遥测 CORS 报错外无插件自身报错。

另用「宿主主题 CSS + 面板 CSS」搭隔离页面（`.tmp/tg-light-check/`，已清理），在 564 / 520 / 400 三档宽度下复现窄屏排版，发现并修复 3 处（commit `f209ea3`）：

1. **基础栅格比窄屏档更占固定列**：默认档固定列合计 448px，560px 档仅 328px，于是默认宽度下预览列反而更窄（564px 内容列下只剩 122px、约 2 字宽）。基础档收紧为 `minmax(104px,140px) / 76 / 70 / 96`（slim）与 `minmax(104px,140px) / 88 / 100`（sum），预览列回到 166px。
2. **440px 档表头错位**：表头沿用宽屏两列栅格，标签在左右列之间跳行；改为 `display:flex; flex-wrap:wrap`，收成一行可换行标签带。
3. **内联 `justifySelf:end` 在堆叠态仍生效**：改为 `start`。

已补回归测试：按浏览器排版方式算出弹性预览列宽度，对四组「档位 × 行类型」断言 ≥150px；并断言堆叠态表头为单行 flex 带。该用例初版是空转的，第二轮已重写（见 §4.1）。

## 4. 实测验证结果

- **自动化**：`npm test` → `tests 343 / pass 343 / fail 0`（基线 313 条，新增 30 条）。新增覆盖：跨预设草稿隔离与撤销、批量跳过受保护项、切预设重置筛选、pill 跳转、页签计数口径、主题 token 断言、tablist roving focus、无障碍树属性、`MessageBar` / 向导语义、菜单焦点归还、容器查询断点与预览列实算、`budgetChars` 与堆叠条分段求和、字典完整性与占位符一致性、「`t()` 之外不得残留中文字面量」扫描、标签表在 `apply` 后重新求值、「万」单位两语种量级一致、六个「色调 × 两层表面」对比度实算、两聚合器全字段一致、hooks 顺序守门、全角括号不得拼在译器外、英文 locale 下真渲染的界面文案。
- **机械校验**：`npm run check:counts` → `tests=343 dict=501+13=514 mismatches=0`，比对五份文档里的测试条数与字典规模；不符即退出码 1。
- **隔离试装**：`npm pack` 产出 `dsh-tool-governance-2.4.0.tgz`；在全新 `DSH_HOME` 内 `dsh plugin --profile <p> add <tgz>` 退出码 0、`--dump-config` 命中 3 处 `tool-governance`、安装后 `node --check src/index.js` 与 `src/client.js` 通过、`remove` 退出码 0 且再次 dump 命中 0。第二轮修复后用同样的隔离流程复测一次，结果相同。
- **实机**：profile `web` 以 `link:` 挂载（`~/.dsh/profiles/web/package.json:28`），`dsh --profile web --dump-config` 第 2325–2327 行可见插件；1280×800 深色主题下四页走查完成。

### 4.1 第二轮独立 Review 的闭环项

由零历史只读子代理执行，审查锚点 `98746d5`，结论「需修后发布」：4 项阻塞 + 5 项应修。主代理逐条回源确认后全部关闭，每项都补了能失败的用例：

| ID | 问题 | 修复 |
| --- | --- | --- |
| B1 | 八个标签表（模式 / 子代理范围 / 预设名 / 四态 / 筛选）在工厂体内用 `t()` 立即求值，而 `t` 要等 `apply` 里绑定宿主译器——英文界面下拉、徽标、预设名全是中文 | 全部改为按需调用的函数；`Segmented` 的 `labels` 默认值移入组件体内求值 |
| B2 | 「{p0} 万」英文写成「{p0}0k」，而调用方传 `value/10000`，1.8e4 显示成 `1.80k` | 同时传 `{p0}` 万计数与 `{p1}` 千计数，zh 读「1.8 万」、en 读「18.0k」，并交叉验算两种读数表示同一个数 |
| B3 | 暗色 error 用宿主 red-400，在 hover / 展开行的 surface-2 上只有 3.68:1；KPI 增量色用宿主 warn label，白底 2.79:1 | 暗色 error 改 `#ff8a8a`（layer-1 6.92 / surface-2 5.33）；KPI delta 改走 `--dsh-tg-tone-warn`；补算六个「色调 × 两层表面」组合 |
| B4 | `draftMetrics` 把 upstream 行整体排除出分母，`presetStats` 却把被屏蔽的 upstream 计入——同一份草稿配置页 0%、统计页 40% | 统一为「被屏蔽的 upstream 是本层真实节省」，两处都计入 `disabledChars` 与 `totalChars`；`budgetChars` 同义 |
| S1 | 下拉 / 统计页深链 / 未保存 pill 各抄一份重置清单，pill 漏了 `slimFilter` | 收敛为 `switchPreset(id, { toConfig })` |
| S2 | 向导声明 `aria-modal` 却无 Escape（键盘陷阱）；原用例全文搜 `Escape` 被更多菜单满足，属空转 | 根节点补 `onKeyDown`；用例限定在 `role: 'dialog'` 之后的范围内 |
| S3 | 「全设为常驻」只有按钮 `title` 的事前说明，无事后反馈 | 执行后 `setMessage` 报「已保留 N 项受保护设置」 |
| S4 | 21 条 `:hover` 只包了 7 条，触屏点按后 hover 态粘滞 | 其余 12 条全部包进 `@media (hover:hover)`；`:hover`/`:focus-visible` 同组的不拆 |
| S5 | 文档写 329/328/313 条与 508 条字典，实测 341 条与 514 条（历史数字被误当当前值） | 全部按实测改正；新增 `npm run check:counts` 机械校验并在升版门禁中运行 |
| O5 | 五处把全角括号拼在译器外面，英文出现「Slim (3)（」 | 改走 `t('{p0}（{p1}）')`，字典补对应条目 |

另修正两条**空转用例**：窄屏栅格用例原来拿 `minmax()` token 去匹配纯 px 正则，两边都算成 0 恒真，改为按排版宽度计算预览列并对四组档位断言 ≥150px；堆叠条用例原来锁死 `seg()` 调用顺序，改为对四组真实预设做分段求和与分母比对。两条均已反向验证——注入原缺陷即失败。

第三轮自查又发现两处遗留：`draftMetrics` 缺 `deferredChars`（同一份草稿下返回 `undefined`），以及标签表虽已改为函数但缺「apply 前后语言不同」的直接证据。两者均已补齐（`f148f71`、`5ed86ea`）。最终两聚合器在四组草稿下 `residentChars` / `deferredChars` / `disabledChars` / `upstreamChars` / `slimSavedChars` / `totalChars` / `netSaving` 全部一致。

## 5. 未验证项与已知限制

> **本轮（O2 收尾）新增的未验证项**：`preset-only` 口径修复与 §7.1 的五项审核闭环，只用自动化用例与隔离试装验证；含 `upstream ∧ exempt` 行的真实预设（`claude-code` 的 `managedTools`）**未在真实宿主面板上复现**，该组合的可达性是代码推断，不是实测。其余实机复核项见下方各条。

- **浅色主题与英文界面未在真实面板复核**：两者都已在「宿主主题 CSS + 面板 CSS」的隔离页面与渲染级测试中覆盖（英文界面另有真渲染用例，断言子页签、模式标签与四态按钮均为英文），但未在宿主设置页切主题 / 切语言后逐页截图。
- **窄屏已在隔离页面按 564 / 520 / 400 三档复现**，但未把宿主设置窗口实际拖窄验证容器查询在真实滚动容器中的表现。另注：darwin 面板固定 824px，440px 档在日常使用中基本不会命中，它是为更窄宿主预留的兜底。
- **未用读屏软件实测**：E 批次结论来自 ARIA 规范与 DOM 属性断言，未做 NVDA / VoiceOver 走查。
- **11px 表头 / 说明文字用的是宿主 `--dsw-alias-label-tertiary`**：浅色下该 token 解析为 `rgb(129,133,140)`，白底实测 **3.71:1**、在 `--dsh-tg-surface-2`（`#f5f6f7`）上 **3.42:1**，低于 AA 对正文的 4.5:1。它属于宿主自己的三级文字 token（暗色下为 7.36:1 / 5.47:1，正常），本插件沿用而非自造，故本轮未改动；若要进一步提升，可在面板内为 11px 文字单独声明一档更深的次级文字色。
- **向导三步流程未从头重跑**：本轮走查进入的是已初始化面板，「重新运行初始化向导」按钮存在但未点击验证完整三步。
- **第三轮复核由主代理完成**：原计划派零历史只读子代理复核这些修复，但其运行约 20 分钟后以 HTTP 524（服务端超时）失败且未产出结论。改为主代理逐项反向验证——把每个原缺陷重新注入源码、确认对应用例确实失败、再恢复并复跑全绿，共六项：S1 切预设路径、S2 向导 Escape、S3 全设为常驻事后提示、S4 hover 守卫、D2 hooks 顺序、B1/B2 标签表与「万」换算。**O2 修复另有一轮独立零历史子代理审核并完成闭环（见 §7.1）**，因此 O2 相关的两处中等问题有独立复核记录；其余第三轮项目仍只有主代理反向验证。
- **`preset-only` 分支下字符与项数不同源**（Review 观察项 O2，本轮已修，见 §7）：该分支里 `residentChars` 计入 upstream 行，而 `residentCount` / `activeTotalCount` 不计，界面「常驻定义字符（{p0}/{p1} 项）」的字符与项数口径不完全一致。

## 6. 下一步（新会话从这里开始）

1. 先读：`AGENTS.md`、本文件、`docs/exec-plans/completed/2026-12-08-ui-review-feature_list.json`、`docs/exec-plans/completed/2026-12-08-ui-review-fix-plan.md`。
2. 剩余待办（均为实机复核，非代码修复）：
   - 浅色主题、英文界面、窄面板三项在真实宿主面板复核（见 §5「浅色主题与英文界面未在真实面板复核」「窄屏已在隔离页面按 564 / 520 / 400 三档复现」两条）。
   - 向导三步流程从头跑一遍（见 §5「向导三步流程未从头重跑」）。
   - 读屏软件走查（可选，见 §5「未用读屏软件实测」）。
3. 发布已完成：`main` 已推送到 `9e20fa6`，`.github/workflows/release.yml` 自动创建 `v2.4.0` Release（tag 指向 `9e20fa6`，附 `dsh-tool-governance-2.4.0.tgz`）。后续任一版本升版沿用同一流程。
4. 提交约定：按批次拆 commit、提交信息写清「为什么」，不要用 `--amend` 改写已推送历史。
5. 每次改完计数类内容跑一次 `npm run check:counts`——文档里的测试条数与字典规模已漂过三次，现在由脚本兜底。

## 7. 补充收尾（同一会话，O2 闭环）

第二轮 Review 的观察项 O2（`preset-only` 下字符与项数不同源）已修复：

- **缺陷**：`presetStats` 的 `preset-only` 分支把「被屏蔽的上游自管行」计进 `disabledChars`／`disabledCount`，却不计进 `activeTotalCount`；同时把「保留的上游自管行」字符计进 `residentChars` 而跳过 `residentCount`。KPI「常驻定义字符（{p0} / {p1} 项）」的分子与项数因此描述不同集合。
- **第二处不一致**：统计页 `stateOf()` 自己抄了一份 keep 规则，`preset-only` 下把所有 upstream 行一律标「内置自管」，而同一个工具在聚合里被算成「彻底屏蔽」——徽标与 KPI 相互矛盾。
- **修复**：新增 `presetOnlyProjection(preset, draft)`，复用 `presetOnlyBlocked()` 的屏蔽集合，逐行返回 `blocked`；`presetStats` 与统计页 `stateOf()` 都只读这一份投影。保留的 upstream 行统一进 `upstreamChars`／`upstreamCount` 条带，保证 `residentChars + slimSavedChars + deferredChars + disabledChars + upstreamChars === budgetChars`。
- **回归用例**：`preset-only keeps characters, item counts and row badges on one population`（`tests/client.test.mjs`），断言投影屏蔽名单、四类条带求和等于分母、以及「草稿省略 `keep` 时沿用已保存名单」。已反向验证：删掉 upstream 分支即失败。
- **实测**：`npm test` → `tests 343 / pass 343 / fail 0`；`npm run check:counts` → `tests=343 dict=501+13=514 mismatches=0`。

### 7.1 独立审核（零历史只读子代理）的复核意见与闭环

审核覆盖 `436959e`、`69cb672`、`b11d06c`、`cd3ff6f` 四个 commit，结论「需修后发布」，发现如下（本轮已全部闭环）：

| 严重度 | 发现 | 处理 |
| --- | --- | --- |
| 中 | `stateOf()` 的 `reserved || exempt` 短路排在 `blocked` 之前，`upstream ∧ exempt` 的行徽标显示「常驻」，而聚合把它记进 `upstreamChars`、簇表「常驻字符」也把它算进常驻 | 调换判定顺序为 `blocked → disabled`、`upstream → upstream`、其余 `resident`；`presetStats` 本就把未屏蔽的 upstream 行归入 upstream 条带，两者对齐 |
| 中 | 新增用例只覆盖聚合，此前把 `stateOf()` 回滚成基线版本时全套用例仍然全绿（该缺陷无覆盖） | 补 `the analytics badges follow the same preset-only population as the KPI`：真渲染统计页、按工具名读 Top10 徽标列、断言 `kept_up`/`protected_up` 为「内置自管」、`read_pdf` 为「禁用」、`bash` 为「常驻」，并断言 upstream 条带合计 1100。已反向验证：把判定顺序改回旧版即失败 |
| 低 | `presetOnlyBlocked()` 对「草稿省略 keep」的语义（省略即不保留）与 `presetOnlyProjection()`（省略即不变）相反，配置页 `residue` 与向导 `blockedCount` 仍走前者 | 两处调用点改走 `presetOnlyProjection()`；projection 增加 `blocked` 数组供「屏蔽列表」渲染 |
| 低 | `keptCount` 无消费者、新断言对现有 fixture 恒真 | 保留该字段（`keptCount + blockedCount === total` 已是可证不变式），并在新渲染用例里用含 `reserved`/`exempt` 的行覆盖 |
| 低 | 文档用「彻底屏蔽」，行徽标实际渲染「禁用」 | 规格与交接描述改为与实际徽标一致的措辞 |

## 8. 真机未验证项全量复测与修复闭环（2026-12-08）

在运行中的本机 DSH `web`（`0.2.3-alpha.4`，`http://127.0.0.1:3080`，`link:` 挂载）逐项完成 §5 全部待实机复核项与 `agent-preset-compatibility.md` A02 真实会话复测：

- **A02 真实会话复测通过**：
  - `claude-code`（`session-52ce4887-c0f4-4691-96b8-5ad41da25f1a`，`native`，40 个工具，目录 2,261 字符）：macOS 注册的 10 个自管工具（`read`/`write`/`edit`/`bash`/`todo_write`/`ask_user_question`/`subagent`/`subagent_fork`/`web_fetch`/`web_search`）全部保持预设英文原文且未入按需目录；非自管工具（`plugin_manager`/`browser_navigate` 等）正常精简，`maid_audit`/`visualize` 正常折叠。
  - `liangshen`（`session-a4a03caa-7139-4139-99b3-65b52865cf38`，`ptc`）：保持直通无干预，设置页正常展示 `tool_activate` 冲突提示。
- **UI 真机复核通过项**：浅色主题渲染与对比度正常、560px/440px 容器查询命中（实测 `[data-tg-scope]` 宽 `520px` / `400px`）、`claude-code` 草稿切 `preset-only` 下配置页与统计页 KPI/徽标一致（O2）、初始化向导 3 步流程正常，全程零控制台报错。
- **真机发现并修复的 4 项问题（均已硬刷新真机复验通过）**：
  1. **英文界面在真实宿主中未生效（高）**：`src/client.js` 原同步探测 `ctx.get('locale')`，早于异步提供的 `dsh-client-locale` 导致恒为 `undefined`。已改为 `ctx.inject(['locale'], ...)` 可选子作用域异步挂载 + `locale.subscribe()` 驱动面板热切换 + 无条件销毁复位（并兼容 `null` 与无 `subscribe` 服务）；实测切换 English / 中文时侧栏与四视图均免刷新实时生效。
  2. **统计总表模式徽标纵向折行（低）**：`.dsh-tg-pill` 补充 `white-space:nowrap`。
  3. **440px 极窄屏顶栏 `(i)` 与下拉重叠（低）**：`@container tg (max-width:560px)` 放开 `.dsh-tg-scope-inline,.dsh-tg-scope-inline-left{flex-wrap:wrap}`。
  4. **向导打开后首按 `Esc` 穿透关闭外层设置弹窗（低）**：向导根节点补 `tabIndex: -1` + `wizardRef` 打开自动聚焦 + `Escape` 调 `stopPropagation()` 并在 `useEffect([wizardActive])` 提交后归还焦点至 `#dsh-tg-more-btn`。
- **独立只读 Review 闭环**：零历史只读子代理审查 `src/client.js` 与 `tests/client.test.mjs` diff，定位 2 中（向导关闭后同步归焦早于挂载、无 `subscribe` 卸载未复位）+ 2 低（`null` 防御、单测补强），全部修复并补齐 4 条回归用例；最终 `npm test` **347/347 通过**，`npm run check:counts` 零差异。
- **剩余可选观察项**：系统读屏软件（VoiceOver / NVDA）人工走查属可选后续优化。浅色主题 11px 三级文字对比度已于同日通过面板内 `--dsh-tg-label-tertiary`（浅色 `#57606a`，白底 6.37:1 / 次级底 5.89:1；暗色沿用宿主 token）提升至 AA 4.5:1 以上，`.dsh-tg-badge` 已补 `white-space:nowrap` 与表列紧凑内边距，`AGENTS.md` 冗余历史交接指针与 `docs/ui-demo/` 三份过程评审稿已清理。
