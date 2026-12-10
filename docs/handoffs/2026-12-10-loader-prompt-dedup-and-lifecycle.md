# Handoff · 2026-12-10 · 目录与加载器提示词正交去重、双语收口及生命周期治理

<!-- 当后续新 Handoff 接棒时，在紧邻标题下方替换为：> 当前状态：已由 `docs/handoffs/YYYY-MM-DD-<新主题>.md` 接棒 -->

> 当前状态：`v2.5.1`（2026-12-10）已完成全量实现、零历史独立只读 Review 两轮闭环（**0 高 / 0 中**）、隔离 `DSH_HOME` 本地 `.tgz` 真实打包试装与卸载验证，并推送 `origin/main` 触发自动 Release；包含两批增量——① `catalogText` 与 `tg_load_tools` 提示词职责正交去重、`retirement` 退订提示与 `presentCall` 调用卡片双语化、零折叠工具抑制空挂 `tg_load_tools` 及 `syncAgentSurfaces` 语言/提交态生命周期治理；② 设置页切换「生成语言」后静默刷新 `/state` 同步更新目录预览。自动化测试 **359/359 通过**，`npm run check:counts` 零差异（`tests=359 dict=511+22=533 mismatches=0`）。

## 1. 本轮实际完成

- **基线与版本发布**：基线 commit `7438ee3`（`v2.5.0`）；功能修复 commit `8358c5a`（`fix(loader): 精简目录与加载器重复提示、抑制零折叠空挂并补齐双语及预览静默刷新`）；随后升版至 `v2.5.1` 并同步 `package.json`、`CHANGELOG.md`、`README.md`、`docs/install-and-rollback.md` 与 `AGENTS.md` 版本号后提交推送 `origin/main` 触发自动 Release。
- **提示词正交去重与双语补齐（`src/core/policy.js`、`src/core/loader-tool.js`）**：
  - `catalogText()`（中英 × native/PTC）：收敛为「发现与路由纪律」（未解锁禁直调、优先 `names` 精准加载、仅确需同簇多个配套工具时传 `clusters`、已加载勿重调，以及 PTC 下一轮 `run_code` 生效与 `batch-load` / 批量解锁），剥离越界复述的 `20` 项配额细节；完整保留 `scripts/measure-usage.mjs` 依赖的标题与首句标记。
  - `createLoaderTool()`（中英 × native/PTC）：顶层 `description` 收敛为工具职责、生效时机与 `guidance` 遵循，不再重复参数配额与二选一要求；参数级 `names` / `clusters` 统一引用 `MAX_LOAD_BATCH` 声明优先级与单批上限/整簇豁免契约。核心引导与工具定义固定文本总体缩减约 **38%～43%**。
  - 新增 `catalogRetirementText(language)` 提供 `tool-governance:catalog` 段中英双语退订文案；`createLoaderTool().presentCall()` 按 `language` 返回 `'Load on-demand tools'` / `'按需加载工具'`。
- **空目录抑制空挂 `tg_load_tools` 与会话语言/提交态生命周期（`src/index.js`）**：
  - `syncAgentLoader()` 仅在 `deferredForCatalogOf(state).length > 0` 或同预设会话已提交加载器（`loaderCommittedInSession === true`）时保持 `tg_load_tools` 注册：零有效折叠工具（如仅启用 `slim` / `disabled`，或所配 `deferred` 均属 `ownLayer` / `presetManaged` / `CONFLICT_LOADERS`）时不再空占常驻工具槽位与悬空引用目录。
  - `readLoadedFromSession()` 与 `restoreLoaded()` 区分「事件通道可读（空数组 `[]`）」与「实际存在历史轮次/请求头工具/历史解锁」，仅在观测到真实历史证据或收到本 Agent 的 `step/start` / `system-prompt/assemble` 时置 `promptCommitted = true`。
  - 新增 `syncAgentSurfaces()` 统一在 `applyAgentOnce()` 过滤完 `stale`、`upstreamHidden` 与动态 `ownLayer` 后执行：首轮提交前动态同步目录、`tg_load_tools` 与 `retirement` 三者语言；同预设一旦提交目录或加载器即锁定 `catalogLanguage`，防止中途改策略翻转目录语言或卸载重注册 `tg_load_tools` 触发 `redeclared`；补齐 `system-prompt/assemble` 的目标 `agent.id` 过滤与 `maskPending` 异步预热窗口保护，`detachAgent()` 完整释放新增 `step/start` 监听器。
- **前序工作树并存增量（`src/client.js`、`tests/client.test.mjs`）**：
  - `load()` 支持 `{ silent: true }` 模式；在「精简描述」与「按需目录」切换生成语言保存成功后静默刷新 `/state`，即时更新目录预览且不覆盖成功提示条。
- **零历史独立只读 Review 两轮闭环**：
  - 首轮独立审查检出 1 高（真实宿主空白会话 `restored === 'events'` 误置 `promptCommitted`）+ 3 中（首轮前改策略三端语言同步与提交后冻结、排除 `upstreamHidden`/动态 `ownLayer`、`system-prompt/assemble` 跨 Agent 过滤）+ 3 低（`maskPending` 窗口保护、`makeHost` 的 `section` 销毁引用失真及多路径回归测试补齐；`everVisible` 与不重复申请预设租约确认为既有架构边界保留）。
  - 修复并补齐回归测试后经同一独立只读审查视角复核确认：**0 高 / 0 中 / 0 待修低**，无新引入回归。
- **关键改动范围**：`src/core/policy.js`、`src/core/loader-tool.js`、`src/index.js`、`src/client.js`、`tests/policy.test.mjs`、`tests/measure-usage.test.mjs`、`tests/plugin.test.mjs`、`tests/client.test.mjs`、`scripts/check-doc-counts.mjs`、`AGENTS.md`、`CONTRIBUTING.md`、`docs/spec.md`、`docs/design.md`、`docs/product-specs/v2.5-draft-language-option.md`。

## 2. 已确认决定与文档指针

- **提示词跨层双锚点保留、同层与配额去重**：保留「系统提示目录头（路由决策期）↔ 工具定义（填参生成期及 PTC 末尾 SDK 追加）」的轻量核心策略对齐，消除工具 Schema 内部复读与目录头配额越界 → 见 [docs/spec.md](../spec.md)、[docs/design.md](../design.md)。
- **双语模板覆盖范围扩展至退订与调用卡片**：延续 `v2.5.0` 的 `language`（`source` / `en` / `zh`）契约，覆盖 `catalogRetirementText()` 与 `presentCall()` → 见 [docs/product-specs/v2.5-draft-language-option.md](../product-specs/v2.5-draft-language-option.md)。
- **会话中途不卸载已提交加载器、不重注册切换描述语言**：严守 `addition-only` 路由与 Prompt Cache 前缀约束 → 见 [AGENTS.md](../../AGENTS.md)、[docs/product-specs/deferred-tool-loading-investigation.md](../product-specs/deferred-tool-loading-investigation.md)。
- **既有架构边界保留**：`state.everVisible` 与 `onToolsChange` 仅对未缓存预设申请作用域租约的设计维持不变 → 见 [docs/design.md](../design.md)。

## 3. 实测验证结果

- `npm test`：**359/359 通过**（退出码 `0`）。
- `npm run check:counts`：`tests=359 dict=511+22=533 mismatches=0`（退出码 `0`）。
- `node scripts/extract-release-notes.mjs --version 2.5.1 --latest v2.5.0 --repo vviLab/dsh-tool-governance`：准确截取 `CHANGELOG.md` 的 `v2.5.1` 段落并附 `Full Changelog` 链接（退出码 `0`）。
- **隔离 `DSH_HOME` `.tgz` 分发产物试装与卸载**（`.tmp/release-v2.5.1/`）：`npm pack` 生成 `dsh-tool-governance-2.5.1.tgz`（24 个文件，177.6 kB），`dsh plugin --profile tgclean add .../dsh-tool-governance-2.5.1.tgz` 退出码 `0`（无构建授权提示）、`--dump-config` 出现 `id: tool-governance`，`dsh plugin --profile tgclean remove dsh-tool-governance` 退出码 `0`，实测完成后已清理 `.tmp/release-v2.5.1/`。
- `python3 ../../.tools/check-naming.py --type auto docs/handoffs/2026-12-10-loader-prompt-dedup-and-lifecycle.md`：`RESULT: PASS`（退出码 `0`）。
- `python3 ../../.tools/check-agent-text.py AGENTS.md`：`RESULT: PASS`（退出码 `0`）。

## 4. 未验证项、已知限制与卡点

- **真实 DSH 实例端到端目检（非阻塞）**：
  1. 设置页切换「生成语言」静默刷新目录预览及估算 Token 排版尚未在运行中 DSH 浏览器实机截图复核（已由 `tests/client.test.mjs` 覆盖）。
  2. 零折叠 `governance` 预设不挂载 `tg_load_tools` 及首轮前切换中英主导预设刷新 `retirement` 尚未在真实 DSH 进程做 live 抓包复测（已由 `tests/plugin.test.mjs` 模拟真实空事件流 `{ readEvents: [] }` 与多 Agent 隔离用例覆盖）。

## 5. 待确认问题

- 无（用户已明确授权发布 `v2.5.1`、提交并推送 `origin/main`）。

## 6. 下一步（新会话从这里开始）

1. 先读：[AGENTS.md](../../AGENTS.md)、本文件（`docs/handoffs/2026-12-10-loader-prompt-dedup-and-lifecycle.md`）。
2. 第一步动作：`v2.5.1` 已发布收口，暂无阻塞性未尽事项；后续如需验证远端 Release 资产，可在隔离环境运行 `dsh plugin --profile <profile> add https://github.com/vviLab/dsh-tool-governance/releases/download/v2.5.1/dsh-tool-governance-2.5.1.tgz` 或按需开启下一阶段特性迭代。
