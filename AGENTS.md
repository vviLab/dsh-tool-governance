# dsh-tool-governance AGENTS.md

适用于本项目根目录。若所在工作区存在上层 `AGENTS.md`，遵循其上位约束；本文件只记录本项目特有的入口信息、工程禁区与按任务读取路由。

## 项目目标与边界

- **做什么**：为 DeepSeek Harness（DSH）提供按 Agent Preset 隔离的工具定义治理插件——支持 `passthrough`（直通）、`governance`（完整常驻 / 精简常驻 / 按需披露 / 彻底屏蔽四态 + 静态分簇目录 + `tg_load_tools` 按需解锁 + 原生作用域近层遮蔽）与 `preset-only`（仅保留预设自带工具与白名单），统一覆盖 native 与 PTC 两种工具模式，并提供零构建 Web 设置页。
- **不做什么**：不修改 DSH 上游包源码；不接管上下文压缩职责；不引入需要独立 `node_modules` 的运行时外部依赖。
- **当前档位**：L2 标准道。**最新进展**：`v2.4.0`（2026-12-08）完成设置页 UI 审核 31 项问题的 A–G 全批次修复（见 `docs/exec-plans/completed/2026-12-08-ui-review-fix-plan.md`，验收清单 `docs/exec-plans/completed/2026-12-08-ui-review-feature_list.json` F01–F31）：跨预设草稿分桶与未保存标记、搜索态折叠语义、默认筛选与页签计数口径、主题 token 对比度（文字色按主题声明 `--dsh-tg-tone-*`，浅深两套均 ≥4.5:1）、次级表面 `--dsh-tg-surface-2`、焦点环与 hover 守卫、全量中英双语（以宿主 locale 服务注册 514 条文案，未安装时可回退中文源码）、术语统一为「直通 / 治理 / 完整常驻 / 精简常驻 / 按需披露 / 彻底屏蔽」、键盘与无障碍（roving tabindex、tabpanel、alert、菜单焦点归还）、按面板宽度的容器查询窄屏（560/440 两档）、以及流程与统计口径（悬浮条跨视图常驻、损坏预设标识、「全设为常驻」保留受保护项、`budgetChars` 统一分母、徽标列放宽、禁用态原因说明）；340/340 自动化测试通过，详见 `docs/handoffs/2026-12-08-ui-review-fixes.md`。此前 v2.3.0（`6fc47d8`，含同类加载器冲突隔离 `0412080`、第三方自管预设兼容、三视图 UI 统一与搜索）、v2.2.0（`d227755` / `cdda428`）、v2.1.1（`13243b0`）、v2.1.0（`8c9ee41`，已归档清单见 `docs/exec-plans/completed/2026-12-07-v2.1.0-feature_list.json`）、v2.0.0（`f0cbcb6`）、v1.0.2（`43e259f`）、v1.0.1（`1bbba3d`）、v1.0.0（`4be666d`）均已发布。

## 长期规则与禁区

- 禁止在 `src/index.js` 添加 `export default` —— 后果：Cordis Loader 会退化为仅读取默认导出并丢弃 `inject` 与 `Config`。
- 禁止将 `inject` 写成 `{ required, optional }` 对象 —— 后果：Cordis 会将键名当作服务名，插件停在 `pending` 不生效。
- 禁止在未做能力探测的情况下调用 `ctx.tools.*` 的任一方法 —— 后果：DSH alpha 期 API 有增删，硬编码调用会抛 `TypeError` 且可能被上层吞掉导致插件静默失效。
- 禁止假设 `AgentToolRegistry.set()` 会广播变化或可隐藏全局/父层工具 —— 后果：`set()` 不发 `tools/change` 且仅管辖自身注册的工具；裁剪继承工具须使用 `agent.ctx.tools.restrict()`。
- 禁止把 `run_code` 或未核验存在的工具名传入 `restrict({ allow })`，或把 `run_code` 放入 `deny` —— 后果：`ToolsService.restrict()` 会直接抛错导致限制挂载失败。
- 禁止在会话中途卸载已装载工具，或按「已装载集合」增删硬编码 `tool:*` 系统提示段 —— 后果：会破坏 Prompt Cache 前缀；`governance` 撤段只取 `disabled ∪ deferred` 且解锁后不恢复，改为首次解锁随 `tg_load_tools` 回执带回 `guidance` 原文。
- 禁止向 `src/` 引入独立 `node_modules` 依赖，或在 `src/client.js` 中输出未包装原生 ESM —— 后果：破坏 `dsh plugin add link:` 零构建加载约定（客户端须使用 `require('react')` + `React.createElement`）。
- 禁止在 `src/client.js` 中把 `--dsw-alias-brand-primary` 当作填充背景色再硬编码白字，或使用宿主不存在的 `--dsw-alias-bg-primary` / `--dsw-alias-bg-secondary` / `--dsw-alias-bg-hover` —— 后果：深色主题下出现白底白字；应使用 `--dsw-alias-button-primary-fill`、`--dsw-alias-label-primary-foreground` 与 `--dsw-alias-bg-layer-1` / `--dsw-alias-bg-layer-2` / `--dsw-alias-interactive-bg-hover`。
- 禁止在 PTC 模式下依赖 `requestHeader().tools` 恢复装载状态 —— 后果：PTC 请求头仅含 `run_code`，须走 `tool/call` 与 `tool/ptc-dispatch` 双通道事件重放。
- 禁止在 `src/data/summaries.json` 凭记忆改写条目 —— 后果：条目以规范化描述前缀匹配命中，前缀不符会静默失效。
- 禁止在面向使用者的安装文档（`README.md`、`docs/install-and-rollback.md`）中引入 `gh` CLI 命令或留下未填版本号的占位符 —— 统一只使用 `dsh plugin add` 直接安装当前最新正式版（Release `.tgz` URL 或 `github:` 标签），并在每次升版发布时同批更新 `README.md`、`docs/install-and-rollback.md` 与本文件常用命令中的版本号（完整发布检查项见 `CONTRIBUTING.md`）。
- 面向使用者的 `README.md` 须以非技术出身用户能够理解的语言撰写（通俗说明问题、效果、操作步骤与限制，同时保持技术事实准确），内部机制与维护者细节留在本文件、`CONTRIBUTING.md` 与 `docs/`。
- 所有链接仅指向真实存在的文件；未实际运行过的命令不写入本文件。

## 常用命令与真实验收

```bash
# 单元 + 集成 + 客户端渲染测试（340 条；数量随修复增长，以 `npm test` 实际输出为准）
npm test

# 测量最近一次 DSH 会话的工具定义字符数、首轮占用、质量侧指标（governanceQuality）与精简常驻观测（slimResident）
npm run measure -- --latest

# 以 link 方式安装到目标 profile 并检查组合配置
dsh plugin --profile <profile> add link:$(pwd)
dsh --profile <profile> --dump-config

# 从 Release 产物直接安装（纯 dsh 命令，已在隔离 DSH_HOME 实测：add / remove 退出码 0，无构建授权提示）
dsh plugin --profile <profile> add https://github.com/vviLab/dsh-tool-governance/releases/download/v2.4.0/dsh-tool-governance-2.4.0.tgz

# 从 GitHub 标签或指定 commit 安装（同样已在隔离 DSH_HOME 实测；本包无 prepare 脚本）
dsh plugin --profile <profile> add github:vviLab/dsh-tool-governance#v2.4.0

# 自动 Release 触发规则与门禁见 `.github/workflows/release.yml`；本地 link: 之外的安装补充说明见 `CONTRIBUTING.md`。
```

验收底线：无 `tool-governance.json` 时零干预（不扫描、不裁剪、不注册 `tg_load_tools`）；损坏配置文件零干预且不覆写原文件；开启 `governance` 后按需工具初始折叠并注入静态分簇目录，解锁后会话内只增不减。

## 按任务先读什么

| 任务类型 | 先读文件 |
| --- | --- |
| 了解项目定位、安装与配置概览 | `README.md` |
| 核对需求规格、边界与验收条件 | `docs/spec.md` |
| 核对 v2.1.0 精简常驻工具定义独立规格 | `docs/product-specs/v2.1-slim-resident-tools.md` |
| 核对 v2.1.0 已归档验收清单（F01–F07） | `docs/exec-plans/completed/2026-12-07-v2.1.0-feature_list.json` |
| 核对 v2.0.0 稀疏模型性能与质量可观测独立规格 | `docs/product-specs/v2.0-sparse-model-performance.md` |
| 核对 v2.0.0 已归档验收清单（稀疏模型性能与质量可观测） | `docs/exec-plans/completed/2026-12-07-v2.0.0-feature_list.json` |
| 核对第三方自管预设（Claude Code / 梁神）兼容规格、实现与验收状态 | `docs/product-specs/agent-preset-compatibility.md` |
| 核对分层架构、机制细节与排障指引 | `docs/design.md` |
| 核对安装、隔离试装与回退步骤 | `docs/install-and-rollback.md` |
| 核对安装方式（Release 产物 / `github:`）与升级卸载 | `README.md` |
| 核对本地 `link:` 安装、`<commit-sha>` 取值与 pnpm `allowBuilds` 处理 | `CONTRIBUTING.md` |
| 核对开发命令、目录结构、提交约定、发布流程（含升版文档检查项）与运行期配置文件落盘位置 | `CONTRIBUTING.md` |
| 核对自动 Release 触发规则、门禁与打包内容 | `.github/workflows/release.yml` |
| 预览最终版 Web 设置面板交互原型 | `docs/ui-demo/unified-three-views-final-demo.html`（三视图统一最终版）、`docs/ui-demo/settings-panel-demo.html`、`docs/ui-demo/slim-ux-proposals-demo.html`（评审稿：`docs/ui-demo/unified-views-proposals-demo.html`、`docs/ui-demo/header-and-configbar-proposals-demo.html`） |
| 核对 v1.0.2 已归档方案与验收清单（会话事件 API 迁移） | `docs/exec-plans/completed/2026-12-06-session-event-api-migration.md`、`docs/exec-plans/completed/feature_list-v1.0.2.json` |
| 核对 v1.0.0 功能验收清单（已归档） | `docs/exec-plans/completed/feature_list.json` |
| 核对 v1.0.1 已归档里程碑的方案与验收清单 | `docs/exec-plans/completed/2026-12-06-panel-loaded-semantics.md`、`docs/exec-plans/completed/feature_list-v1.0.1.json` |
| 新会话接棒（最新交接记录） | `docs/handoffs/2026-12-08-ui-review-fixes.md` |
| 核对 v2.4.0 设置页 UI 审核问题、批次与已确认决策（Q1–Q8，已归档） | `docs/exec-plans/completed/2026-12-08-ui-review-fix-plan.md` |
| 核对 v2.4.0 A–G 修复验收清单（F01–F31，已全部通过，已归档） | `docs/exec-plans/completed/2026-12-08-ui-review-feature_list.json` |
| 设置页 UI 审核修复计划交接（已由最新交接接棒） | `docs/handoffs/2026-12-08-ui-review-and-fix-plan.md` |
| 三视图 UI 统一与原型定稿交接（已由最新交接接棒） | `docs/handoffs/2026-12-08-ui-unification-and-search.md` |
| 第三方自管预设兼容修复交接（已由上一行接棒） | `docs/handoffs/2026-12-08-agent-preset-compatibility.md` |
| v2.2.0 UI 冲突范围与术语统一修复交接（已由上一行接棒） | `docs/handoffs/2026-12-07-ui-conflict-scope-and-terms-fix.md` |
| v2.2.0 PTC 治理静默失效修复与端到端实测交接（已由上一行接棒） | `docs/handoffs/2026-12-07-ptc-governance-fix.md` |
| PTC 静默失效调查与修复方案交接（已由上一行接棒） | `docs/handoffs/2026-12-07-ptc-governance-investigation.md` |
| v2.1.1 子代理自管判定修复与发布交接（已由上一行接棒） | `docs/handoffs/2026-12-07-upstream-subagent-pollution-fix.md` |
| v2.1.0 精简常驻工具定义交付与发布交接（已由上一行接棒） | `docs/handoffs/2026-12-07-v2.1.0-slim-resident-tools.md` |
| v2.1.0 需求对齐与清单定稿交接（已由上一行接棒） | `docs/handoffs/2026-12-07-v2.1.0-spec-and-plan.md` |
| v2.0.0 交付与发布交接（已由上一行接棒） | `docs/handoffs/2026-12-07-v2.0.0-sparse-model-performance.md` |
| v2.0.0 需求对齐与清单定稿交接（已由上一行接棒） | `docs/handoffs/2026-12-07-v2.0.0-spec-and-plan.md` |
| v1.0.2 验收与归档交接（已由上一行接棒） | `docs/handoffs/2026-12-07-v1.0.2-acceptance.md` |
| v1.0.2 实现与独立 Review 交接（已由上一行接棒） | `docs/handoffs/2026-12-07-session-event-api-migration.md` |
| v1.0.1 验收与归档交接（已由上一行接棒） | `docs/handoffs/2026-12-06-v1.0.1-acceptance.md` |
| v1.0.1 实现与补验细节交接 | `docs/handoffs/2026-12-06-panel-loaded-semantics.md` |
| 上一轮自动 Release 与安装文档交接 | `docs/handoffs/2026-12-06-release-automation.md` |
| 更早一轮独立审核修复交接 | `docs/handoffs/2026-12-06-independent-review-fixes.md` |

## 后续文档存放约定（按需生长，不建空目录）

- 面向使用者：`README.md`（快速开始、问题背景、功能特性、安装、使用、已知限制；须保持非技术用户可读，安装命令只用 `dsh` 并随每次发布同步最新版本号）
- 面向维护者与贡献者：`CONTRIBUTING.md`（开发命令、目录结构、安装补充说明、运行期配置文件、提交约定、发布流程）；维护者向内容不写入 `README.md`
- 需求与规格：`docs/spec.md`（大专题可按需拆至 `docs/product-specs/`）
- 架构与设计：`docs/design.md`
- 交互原型：`docs/ui-demo/`
- 执行计划与验收清单：`docs/exec-plans/active/`（进行中）与 `docs/exec-plans/completed/`（闭环归档）
- 跨会话交接：`docs/handoffs/YYYY-MM-DD-<主题>.md`
