# dsh-tool-governance AGENTS.md

适用于本项目根目录。若所在工作区存在上层 `AGENTS.md`，遵循其上位约束；本文件只记录本项目特有的入口信息、工程禁区与按任务读取路由。

## 项目目标与边界

- **做什么**：为 DeepSeek Harness（DSH）提供按 Agent Preset 隔离的工具定义治理插件——支持 `passthrough`（直通）、`governance`（完整常驻 / 精简常驻 / 按需披露 / 彻底屏蔽四态 + 静态分簇目录 + `tg_load_tools` 按需解锁 + 原生作用域近层遮蔽）与 `preset-only`（仅保留预设自带工具与白名单），统一覆盖 native 与 PTC 两种工具模式，并提供零构建 Web 设置页。
- **不做什么**：不修改 DSH 上游包源码；不接管上下文压缩职责；不引入需要独立 `node_modules` 的运行时外部依赖。
- **当前档位**：L2 标准道（口径统一/ UI 收口、提示/使用率修复、热重载防僵尸/解锁可见性修复与目录待保存缺口补齐均按 L1 单次降档闭环）。**最新进展**：2026-12-16 发布 `v2.5.5`，完成节省口径统一、目录待保存缺口补齐，以及 `v2.5.4` 的全站估算 tokens 统计口径统一、UI 收口及热重载卸载防僵尸修复——① `scan.js` 新增 `estimateTokens()` / `definitionTokens()`，`/state` 兼容保留 `*Chars` 并补齐 `*Tokens` 与有符号 `slimSavedTokens`；② 全站体积与节省展示统一为估算 tokens（去掉 `~` 与 `tok` 单位，字符数退居副标与编辑硬上限校验），精简描述负优化标橙提示；③ 重分配工具列表与精简描述列宽防止表头截断与行折行，并补齐纯 CSS `[data-tg-tip]` 即时悬浮说明；④ 精简描述子视图按方案 A 收敛为仅展示策略草稿中选为「精简」的工具（无已选工具时给出空状态跳转）；⑤ `h` 包装统一保证同一元素只在 `title` 与 `data-tg-tip` 中保留一个提示源；⑥ 将 `[data-tg-tip]` 从绝对定位伪元素改为挂载 `body` 的 fixed 浮层，按视口夹紧并支持方向翻转，工具列表与统计页使用率表头/单元格纳入自定义提示；⑦ 使用率分母改为“采样窗口内可见或调用过该工具的会话数”（`scanHistory()` 取并集，聚类与预设行防御性夹紧，非数值频率字段按 0 处理）；⑧ 修复多 Agent 存活时插件热重载因 Cordis LIFO 销毁顺序反转导致 `onToolsChange` 异步重挂载僵尸实例，补齐 `pluginDisposed` 守卫、`attachingAgents` 防重入、`tg_load_tools` 解锁后真实可见性校验（含部分成功回滚与 `alreadyLoaded` 诚实拒绝）及 `tools.names()` 优先存活判定；⑨ 统计视图骨架与策略视图统一——`renderStats()` 补挂 `dsh-tg-tabpanel`（flex column + gap 10px），选择器条同构 `dsh-tg-scope-inline`（「配置该预设 →」与口径 `i` 气泡收入右侧动作位），KPI 卡片网格收敛为 `dsh-tg-subnav-metrics` 指标条（原卡片的字符换算与分母口径提示逐条迁到 `data-tg-tip`），图表与表格移入 `dsh-tg-pane`，不设子标签行；⑩ 统一策略页与统计页的节省口径——删除 `draftMetrics` 与 `trueSaving`，两页共用 `presetStats()` 的 `netSaving`（工具定义口径）与 `withCatalogSaving`（再扣目录口径），两页都显示「净节省 X% · 含目录 Y%」，目录为 0 时只显示一个数；对比表用单列「节省」`X% / Y%`，策略页治理模式补「· 目录开销」项；`catalogStale` 覆盖草稿按需集合不一致（`catalogMatchesDraft()`）与未保存摘要/簇导语编辑（`draft.catalogDirty`），策略页、统计页、单预设页、对比表与初始化向导顶部汇总条均以已保存目录值估算并标「待保存」，摘要草稿在策略/统计主标签间切换不再丢失脏标记（脏标记仅在当前草稿模式为治理时参与展示与跨预设聚合，切到直通/仅自带工具并保存后不残留，草稿保留在内存中，切回治理解锁再次呈现），初始化向导顶部汇总条在摘要未保存时同样标「待保存」；388/388 自动化测试、`npm run check:counts` 与 `check-agent-text.py` 通过；`v2.5.4`–`v1.0.0` 均已发布。

## 长期规则与禁区

- 禁止在 `src/index.js` 添加 `export default` —— 后果：Cordis Loader 会退化为仅读取默认导出并丢弃 `inject` 与 `Config`。
- 禁止将 `inject` 写成 `{ required, optional }` 对象 —— 后果：Cordis 会将键名当作服务名，插件停在 `pending` 不生效。
- 禁止在未做能力探测的情况下调用 `ctx.tools.*` 的任一方法 —— 后果：DSH alpha 期 API 有增删，硬编码调用会抛 `TypeError` 且可能被上层吞掉导致插件静默失效。
- 禁止假设 `AgentToolRegistry.set()` 会广播变化或可隐藏全局/父层工具 —— 后果：`set()` 不发 `tools/change` 且仅管辖自身注册的工具；裁剪继承工具须使用 `agent.ctx.tools.restrict()`。
- 禁止把 `run_code` 或未核验存在的工具名传入 `restrict({ allow })`，或把 `run_code` 放入 `deny` —— 后果：`ToolsService.restrict()` 会直接抛错导致限制挂载失败。
- 禁止在会话中途卸载已装载工具，或在 `leading-only` 路由下按「已装载集合」恢复已撤回的硬编码 `tool:*` 系统提示段 —— 后果：会破坏 Prompt Cache 前缀；`governance` 撤段只取 `disabled ∪ deferred`，在 `leading-only` / 未知路由下解锁后不恢复、改为首次解锁随 `tg_load_tools` 回执带回 `guidance` 原文，仅在 `ctx.llm.resolveModelInfo().systemPromptUpdate === 'in-history'` 路由下解锁后放行系统段走历史 `role: "system"` 追加（不破坏前序缓存且抗压缩）。
- 禁止宣称插件「全程保护 Prompt Cache 不失效」 —— 后果：系统提示与目录文本可冻结，但工具解锁按名称顺序插入清单中部，插入点之后的前缀必重算；准确表述见 `docs/product-specs/deferred-tool-loading-investigation.md`。
- 禁止在未确认路由 `toolUpdate` 有值时依赖 `deferLoading` —— 后果：路由未声明时宿主会剥离该字段后全量发送（`dsh-llm/lib/index.js` 的 `projectToolUpdates`），标记静默失效；须以 `ctx.llm.resolveModelInfo().toolUpdate` 判定。
- 禁止在会话中途通过 `restrict({ deny })` 隐藏已可见工具，或试图通过翻转 `deferLoading: true → false` 激活已预标工具 —— 后果：前者在 `addition-only` 路由下触发 `tool-removal` 重建声明基线（`dsh-llm`），后者触发 `dsh-session-store` 的 `redeclared` 基线重置且 `dsh-agent-loop` 不会生成 `tool-addition`。
- 禁止在同预设会话已提交后因策略编辑卸载或重注册 `tg_load_tools`，或遗漏 `tool-governance:catalog` 的 `interpolate: false` —— 后果：前者触发 `redeclared` 基线重置，后者在折叠工具描述/摘要含 `{{...}}` 时会触发 DSH `0.3.0` 严格插值抛错中断组装。
- 禁止在 `src/index.js` 把 Agent 卸载清理 `ctx.effect` 注册在 `ctx.on('tools/change', ...)` 之后，或在异步续行与定时回调中遗漏 `pluginDisposed` 守卫 —— 后果：Cordis 按 LIFO 逆序销毁时卸载第二个 Agent 会同步触发仍在活跃的 `onToolsChange` 将第一个 Agent 异步重挂载成僵尸实例，新旧两套掩码/加载器互锁并导致 `tg_load_tools` 报告 `loaded` 后调用报 `UNKNOWN_TOOL`。
- 禁止向 `src/` 引入独立 `node_modules` 依赖，或在 `src/client.js` 中输出未包装原生 ESM —— 后果：破坏 `dsh plugin add link:` 零构建加载约定（客户端须使用 `require('react')` + `React.createElement`）。
- 禁止在 `src/client.js` 中把 `--dsw-alias-brand-primary` 当作填充背景色再硬编码白字，或使用宿主不存在的 `--dsw-alias-bg-primary` / `--dsw-alias-bg-secondary` / `--dsw-alias-bg-hover` —— 后果：深色主题下出现白底白字；应使用 `--dsw-alias-button-primary-fill`、`--dsw-alias-label-primary-foreground` 与 `--dsw-alias-bg-layer-1` / `--dsw-alias-bg-layer-2` / `--dsw-alias-interactive-bg-hover`。
- 禁止在 PTC 模式下依赖 `requestHeader().tools` 恢复装载状态 —— 后果：PTC 请求头仅含 `run_code`，须走 `tool/call` 与 `tool/ptc-dispatch` 双通道事件重放。
- 禁止在 `src/data/summaries.json` 凭记忆改写条目 —— 后果：条目以规范化描述前缀匹配命中，前缀不符会静默失效。
- 禁止在 `src/client.js` 另起第二套节省聚合（如恢复 `draftMetrics`）—— 后果：策略页与统计页会再次出现「净节省 / 含目录」口径分叉；节省值必须统一取 `presetStats()` 的 `netSaving` 与 `withCatalogSaving`，目录值取已保存文本并用 `catalogStale`（草稿按需集合不匹配或 `draft.catalogDirty` 为真，含未保存摘要/簇导语）标记「待保存」。
- 禁止在摘要编辑器卸载时清空未保存摘要/簇导语的脏标记 —— 后果：在「策略 / 统计」主标签间切换会丢失「待保存」提示，用户看不到当前数字仍按已保存目录计算。
- 禁止在面向使用者的安装文档（`README.md`、`docs/install-and-rollback.md`）中引入 `gh` CLI 命令或留下未填版本号的占位符 —— 统一只使用 `dsh plugin add` 直接安装当前最新正式版（Release `.tgz` URL 或 `github:` 标签），并在每次升版发布时同批更新 `README.md`、`docs/install-and-rollback.md` 与本文件常用命令中的版本号（完整发布检查项见 `CONTRIBUTING.md`）。
- 面向使用者的 `README.md` 须以非技术出身用户能够理解的语言撰写（通俗说明问题、效果、操作步骤与限制，同时保持技术事实准确），内部机制与维护者细节留在本文件、`CONTRIBUTING.md` 与 `docs/`。
- 所有链接仅指向真实存在的文件；未实际运行过的命令不写入本文件。

## 常用命令与真实验收

```bash
# 单元 + 集成 + 客户端渲染测试（388 条；数量随修复增长，以 `npm test` 实际输出为准）
npm test

# 测量最近一次 DSH 会话的工具定义字符数、首轮占用、质量侧指标（governanceQuality）与精简常驻观测（slimResident）
npm run measure -- --latest

# 以 link 方式安装到目标 profile 并检查组合配置
dsh plugin --profile <profile> add link:$(pwd)
dsh --profile <profile> --dump-config

# 从 Release 产物直接安装（纯 dsh 命令，已在隔离 DSH_HOME 实测：add / remove 退出码 0，无构建授权提示）
dsh plugin --profile <profile> add https://github.com/vviLab/dsh-tool-governance/releases/download/v2.5.5/dsh-tool-governance-2.5.5.tgz

# 从 GitHub 标签或指定 commit 安装（同样已在隔离 DSH_HOME 实测；本包无 prepare 脚本）
dsh plugin --profile <profile> add github:vviLab/dsh-tool-governance#v2.5.5

# 自动 Release 触发规则与门禁见 `.github/workflows/release.yml`；本地 link: 之外的安装补充说明见 `CONTRIBUTING.md`。
```

验收底线：无 `tool-governance.json` 时零干预（不扫描、不裁剪、不注册 `tg_load_tools`）；损坏配置文件零干预且不覆写原文件；开启 `governance` 后按需工具初始折叠并注入静态分簇目录，解锁后会话内只增不减。

## 按任务先读什么

| 任务类型 | 先读文件 |
| --- | --- |
| 了解项目定位、安装与配置概览 | `README.md` |
| 核对需求规格、边界与验收条件 | `docs/spec.md` |
| 核对 v2.5.0 AI 生成语言选项独立规格与已归档清单（F01–F05） | `docs/product-specs/v2.5-draft-language-option.md`、`docs/exec-plans/completed/2026-12-09-v2.5-draft-language-feature_list.json` |
| 核对 v2.1.0 精简常驻工具定义独立规格 | `docs/product-specs/v2.1-slim-resident-tools.md` |
| 核对 v2.1.0 已归档验收清单（F01–F07） | `docs/exec-plans/completed/2026-12-07-v2.1.0-feature_list.json` |
| 核对 v2.0.0 稀疏模型性能与质量可观测独立规格 | `docs/product-specs/v2.0-sparse-model-performance.md` |
| 核对 v2.0.0 已归档验收清单（稀疏模型性能与质量可观测） | `docs/exec-plans/completed/2026-12-07-v2.0.0-feature_list.json` |
| 核对第三方自管预设（Claude Code / 梁神）兼容规格、实现与验收状态 | `docs/product-specs/agent-preset-compatibility.md` |
| 核对 Prompt Cache 断点根因、原生 `deferLoading` 可达边界与各 provider 支持差异 | `docs/product-specs/deferred-tool-loading-investigation.md` |
| 核对分层架构、机制细节与排障指引 | `docs/design.md` |
| 核对安装、隔离试装与回退步骤 | `docs/install-and-rollback.md` |
| 核对安装方式（Release 产物 / `github:`）与升级卸载 | `README.md` |
| 核对本地 `link:` 安装、`<commit-sha>` 取值与 pnpm `allowBuilds` 处理 | `CONTRIBUTING.md` |
| 核对开发命令、目录结构、提交约定、发布流程（含升版文档检查项）与运行期配置文件落盘位置 | `CONTRIBUTING.md` |
| 核对自动 Release 触发规则、门禁与打包内容 | `.github/workflows/release.yml` |
| 预览最终版 Web 设置面板交互原型 | `docs/ui-demo/unified-three-views-final-demo.html`（三视图统一最终版）、`docs/ui-demo/settings-panel-demo.html` |
| 核对 v1.0.2 已归档方案与验收清单（会话事件 API 迁移） | `docs/exec-plans/completed/2026-12-06-session-event-api-migration.md`、`docs/exec-plans/completed/feature_list-v1.0.2.json` |
| 核对 v1.0.0 功能验收清单（已归档） | `docs/exec-plans/completed/feature_list.json` |
| 核对 v1.0.1 已归档里程碑的方案与验收清单 | `docs/exec-plans/completed/2026-12-06-panel-loaded-semantics.md`、`docs/exec-plans/completed/feature_list-v1.0.1.json` |
| 新会话接棒（最新交接记录） | `docs/handoffs/2026-12-16-catalog-stale-gaps.md` |
| 更早的交接记录（v1.0.1–v2.5.0 各里程碑，均已由最新交接接棒） | `docs/handoffs/` 目录按日期与主题自解释，按需读取 |
| 核对 v2.4.0 设置页 UI 审核问题、批次与已确认决策（Q1–Q8，已归档） | `docs/exec-plans/completed/2026-12-08-ui-review-fix-plan.md` |
| 核对 v2.4.0 A–G 修复验收清单（F01–F31，已全部通过，已归档） | `docs/exec-plans/completed/2026-12-08-ui-review-feature_list.json` |

## 后续文档存放约定（按需生长，不建空目录）

- 面向使用者：`README.md`（快速开始、问题背景、功能特性、安装、使用、已知限制；须保持非技术用户可读，安装命令只用 `dsh` 并随每次发布同步最新版本号）
- 面向维护者与贡献者：`CONTRIBUTING.md`（开发命令、目录结构、安装补充说明、运行期配置文件、提交约定、发布流程）；维护者向内容不写入 `README.md`
- 需求与规格：`docs/spec.md`（大专题可按需拆至 `docs/product-specs/`）
- 架构与设计：`docs/design.md`
- 交互原型：`docs/ui-demo/`
- 执行计划与验收清单：`docs/exec-plans/active/`（进行中）与 `docs/exec-plans/completed/`（闭环归档）
- 跨会话交接：`docs/handoffs/YYYY-MM-DD-<主题>.md`
