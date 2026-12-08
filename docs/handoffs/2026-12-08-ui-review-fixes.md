# Handoff · 2026-12-08 · 设置页 UI 审核 31 项修复与 v2.4.0 升版

> 当前状态：A–G 全部批次已实现并落在 5 个本地 commit；自动化测试 **341/341 通过**；实机三视图 / 统计 / 向导走查完成并修复 3 处只在真机暴露的缺陷；**未推送、未打 tag**。

## 1. 本轮实际完成

- **基线 commit**：`6fc47d8`（v2.3.0）。本轮新增 5 个 commit，均在本地：

  | commit | 内容 |
  | --- | --- |
  | `5586324` | 批次 A/B/C —— 跨预设草稿分桶、默认落地态、主题对比度与 token |
  | `27220fc` | 批次 E/F/G —— 键盘与无障碍、容器查询窄屏、流程与统计口径 |
  | `db0086d` | 批次 D —— 全量文案抽取（中英双语）、术语统一、内部术语去泄漏 |
  | `9741ca4` | 升版 v2.4.0、文档与验收清单同步 |
  | `7775b37` | 实机走查发现的三处运行时缺陷 |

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

- 文字色改为按主题声明的 `--dsh-tg-tone-ok/warn/error`：浅色 `#15803d` / `#b45309` / `#cf222e`，暗色 `green-400` / `amber-400` / `red-400`。实测对比度：暗底 8.03 / 8.21 / 5.40，白底 5.02 / 5.02 / 5.36，均 ≥ 4.5:1。
- 删除对宿主**不存在**的 `--dsw-alias-state-success-label`、`--dsw-static-green-700` 的引用（此前 `TOKEN.ok` 永远退化为硬编码值）。
- 新增 `--dsh-tg-surface-2`（浅 `neutral-bluish-60` / 暗 `bg-layer-3`），替换 30 处与 `bg-layer-1` 同值的次级表面。
- 控件边框 `border-l1` → `border-l2`；三处硬编码阴影改 `--dsw-elevation-panel` / `--dsw-elevation-prominent`；六处 `:focus-visible` 改 `--dsw-focus-ring-color`；主按钮 hover 去掉 `brightness()`；7 条 hover 规则包进 `@media (hover:hover)`。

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

这三处**都通过了 341 条自动化测试**，只在真实 DSH 面板里才暴露，是本轮最值得记录的教训：

1. **React error #310（渲染期 hooks 数量变化）** —— 面板整块崩溃，控制台报 `slot entry crashed in 'settings.section'`。原因：E 批次把 `switchPreset` 写成 `useCallback`，而它位于 `Panel` 的 loading / error 两个提前 `return` 之下；面板先渲染 loading、再渲染 ready 时 hook 数量不一致。已改为普通函数并加注释说明为何此处不能包 `useCallback`。
2. **精简描述表头文字重叠** —— 564px 内容列下，第二列标题「精简描述预览（点击行展开编辑）」与第三列「字数 / 节省」叠压。改为表头短标题「精简描述预览」，完整说明移入 `title`，并补字典条目。
3. 复核：三视图、统计页、单预设分析、更多菜单（Escape 关闭）均正常渲染；控制台除无关的 `dsh-market` 遥测 CORS 报错外无插件自身报错。

另用「宿主主题 CSS + 面板 CSS」搭隔离页面（`.tmp/tg-light-check/`），在 564 / 520 / 400 三档宽度下复现窄屏排版，发现并修复 3 处（commit `f209ea3`）：

1. **基础栅格比窄屏档更占固定列**：默认档固定列合计 448px，560px 档仅 328px，于是默认宽度下预览列反而更窄（564px 内容列下约 2 字宽）。基础档收紧为 `140/76/70/96`（slim）与 `140/88/100`（sum）。
2. **440px 档表头错位**：表头沿用宽屏两列栅格，标签在左右列之间跳行；改为 `display:flex; flex-wrap:wrap`，收成一行可换行标签带。
3. **内联 `justifySelf:end` 在堆叠态仍生效**：改为 `start`。

已补回归测试：断言基础栅格固定列不超过窄屏档、堆叠表头为单行 flex 带。

## 4. 实测验证结果

- **自动化**：`npm test` → `tests 339 / pass 339 / fail 0`（基线 313 条，新增 26 条）。新增覆盖：跨预设草稿隔离与撤销、批量跳过受保护项、切预设重置筛选、pill 跳转、页签计数口径、主题 token 断言、tablist roving focus、无障碍树属性、`MessageBar` / 向导语义、菜单焦点归还、容器查询断点、`budgetChars` 关系、字典完整性与占位符一致性、「`t()` 之外不得残留中文字面量」扫描、标签表在 `apply` 后重新求值、「万」单位两语种量级一致、六个「色调 × 两层表面」对比度实算、两聚合器口径一致、hooks 顺序守门、全角括号不得拼在译器外、英文 locale 下真渲染的界面文案。
- **机械校验**：`npm run check:counts` → `tests=339 dict=501+13=514 mismatches=0`，比对五份文档里的测试条数与字典规模。
- **隔离试装**：`npm pack` 产出 `dsh-tool-governance-2.4.0.tgz`（23 files，161 994 B）；解包后 `node --check src/index.js` 与 `src/client.js` 均通过；在全新 `DSH_HOME=/tmp/dshhome-verify` 内 `dsh plugin --profile tg add <tgz>` 退出码 0、`--dump-config` 命中 3 处 `tool-governance`，`remove` 退出码 0 且再次 dump 命中 0。
- **实机**：profile `web` 以 `link:` 挂载（`~/.dsh/profiles/web/package.json:28`），`dsh --profile web --dump-config` 第 2325–2327 行可见插件；1280×800 深色主题下四页走查完成。

### 4.1 第二轮独立 Review 的闭环项

审查锚点 `98746d5`，结论「需修后发布」。逐条回源确认后全部关闭：

| ID | 问题 | 修复 |
| --- | --- | --- |
| B1 | 八个标签表（模式 / 子代理范围 / 预设名 / 四态 / 筛选）在工厂体内用 `t()` 立即求值，而 `t` 要等 `apply` 里绑定宿主译器——英文界面下拉、徽标、预设名全是中文 | 全部改为按需调用的函数；`Segmented` 的 `labels` 默认值移入组件体内求值 |
| B2 | 「{p0} 万」英文写成「{p0}0k」，而调用方传 `value/10000`，1.8e4 显示成 `1.80k` | 同时传 `{p0}` 万计数与 `{p1}` 千计数，zh 读「1.8 万」、en 读「18.0k」，并交叉验算两种读数表示同一个数 |
| B3 | 暗色 error 用宿主 red-400，在 hover / 展开行的 surface-2 上只有 3.68:1；KPI 增量色用宿主 warn label，白底 2.79:1 | 暗色 error 改 `#ff8a8a`（6.92 / 5.33）；KPI delta 改走 `--dsh-tg-tone-warn`；补算六个「色调 × 两层表面」组合 |
| B4 | `draftMetrics` 把 upstream 行整体排除出分母，`presetStats` 却把被屏蔽的 upstream 计入——同一份草稿配置页 0%、统计页 40% | 统一为「被屏蔽的 upstream 是本层真实节省」，两处都计入 `disabledChars` 与 `totalChars`；`budgetChars` 同义 |
| S1 | 下拉 / 统计页深链 / 未保存 pill 各抄一份重置清单，pill 漏了 `slimFilter` | 收敛为 `switchPreset(id, { toConfig })` |
| S2 | 向导声明 `aria-modal` 却无 Escape（键盘陷阱）；原用例全文搜 `Escape` 被更多菜单满足，属空转 | 根节点补 `onKeyDown`；用例限定在 `role: 'dialog'` 之后的范围内 |
| S3 | 「全设为常驻」只有按钮 `title` 的事前说明，无事后反馈 | 执行后 `setMessage` 报「已保留 N 项受保护设置」 |
| S4 | 21 条 `:hover` 只包了 7 条，触屏点按后 hover 态粘滞 | 其余 12 条全部包进 `@media (hover:hover)`；`:hover`/`:focus-visible` 同组的不拆 |
| S5 | 文档写 329/328/313 条与 508 条字典，实测 341 条与 514 条（历史数字被误当当前值） | 全部按实测改正；新增 `npm run check:counts` 机械校验并在升版门禁中运行 |
| O5 | 五处把全角括号拼在译器外面，英文出现「Slim (3)（」 | 改走 `t('{p0}（{p1}）')`，字典补对应条目 |

另修正两条**空转用例**：窄屏栅格用例原来拿 `minmax()` token 去匹配纯 px 正则，两边都算成 0 恒真，改为按排版宽度计算预览列并对四组档位断言 ≥150px；堆叠条用例原来锁死 `seg()` 调用顺序，改为对四组真实预设做分段求和与分母比对。两条均已反向验证——注入原缺陷即失败。

## 5. 未验证项与已知限制

- **浅色主题未在真实面板复核**：已在隔离页面（同款宿主主题 CSS + 面板 CSS）渲染并核对表头、行高、色调与对比度，但未在宿主设置页切到浅色主题截图。
- **窄屏已在隔离页面按 564 / 520 / 400 三档复现**，但未把宿主设置窗口实际拖窄验证容器查询在真实滚动容器中的表现。
- **未用读屏软件实测**：E 批次结论来自 ARIA 规范与 DOM 属性断言，未做 NVDA / VoiceOver 走查。
- **英文界面未实机切换复核**：字典完整性与占位符一致性有测试覆盖，但未在宿主「语言 = English」下逐页截图。
- **11px 表头 / 说明文字用的是宿主 `--dsw-alias-label-tertiary`**：浅色下该 token 解析为 `rgb(129,133,140)`，白底实测 **3.71:1**、在 `--dsh-tg-surface-2`（`#f5f6f7`）上 **3.42:1**，低于 AA 对正文的 4.5:1。它属于宿主自己的三级文字 token（暗色下为 7.36:1 / 5.47:1，正常），本插件沿用而非自造，故本轮未改动；若要进一步提升，可在面板内为 11px 文字单独声明一档更深的次级文字色。
- **向导三步流程未从头重跑**：本轮走查进入的是已初始化面板，「重新运行初始化向导」按钮存在但未点击验证完整三步。
- **第二轮复核由主代理完成**：原计划派零历史只读子代理复核修复，但其运行约 20 分钟后以 HTTP 524（服务端超时）失败且未产出结论；改为主代理逐项反向验证——把每个原缺陷重新注入源码、确认对应用例确实失败、再恢复并复跑全绿（S1 切预设、S2 向导 Escape、S3 全设为常驻事后提示、S4 hover 守卫、D2 hooks 顺序、B1/B2 标签表与「万」换算）。这一路径比「读代码判断」更能证明用例有效，但不等同于独立第三方复核。
- **第二轮独立 Review 已闭环**：零历史只读子代理在 `98746d5` 上完成审查，报 4 项阻塞 + 5 项应修，已逐条回源确认并全部修复（见第 4.1 节），每项都补了能失败的用例。
- **英文界面仍未实机切换截图**：B1 修复后标签表会在 `apply` 后重新求值且有测试锁定，但未在宿主「语言 = English」下逐页截图。

## 6. 下一步（新会话从这里开始）

1. 先读：`AGENTS.md`、本文件、`docs/exec-plans/completed/2026-12-08-ui-review-feature_list.json`。
2. 剩余待办：
   - 浅色主题 + 英文界面 + 窄面板三项实机复核（上面 §5 前三条）。
   - 把 `docs/exec-plans/completed/2026-12-08-ui-review-fix-plan.md` 与 `feature_list.json` 归档到 `docs/exec-plans/completed/`。
   - 确认无遗留后按 `CONTRIBUTING.md` 走发布流程（打 `v2.4.0` tag 并推送会触发自动 Release，**本轮明确未推送**）。
3. 提交约定：按批次拆 commit、提交信息写清「为什么」，不要用 `--amend` 改写已推送历史。
