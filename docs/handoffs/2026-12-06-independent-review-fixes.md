# Handoff · 2026-12-06 · 独立审核报告第二轮修复

> 当前状态：依据工作区 `80-Outputs/2026-12-05-dsh-tool-governance-independent-review.md`（该目录已于 2026-12-09 改名为 `80-INBOX/`）完成 H1–H4、M1–M9 与低严重度项修复；`npm test` **241 / 241 通过**。**变更尚未提交**。本文件撰写时为 21 个已跟踪文件修改 + 新增 `icon.svg`、`locale/`；截至 2026-12-06 00:53（Asia/Shanghai）已增至 24 个已跟踪文件修改 + 5 个未跟踪文件（含自动 Release 工作流），最新状态与后续变更见 `docs/handoffs/2026-12-06-release-automation.md`。

## 1. 触发与范围

- 输入：独立审核报告（2026-12-05），共 4 项高、9 项中、若干低严重度发现。
- 方法：逐条对照 `src/`、`tests/` 与宿主 `@deepseek-ai/dsh` 类型定义核验；修复成立项，每项附回归测试。
- 未改上游包；未引入运行时依赖；`src/index.js` 仍无 `export default`、`inject` 仍为数组。

## 2. 修复清单

### 2.1 高严重度

| 编号 | 问题 | 修复 | 回归测试 |
| --- | --- | --- | --- |
| H1 | 宿主对已 `deny` 的工具返回空 `guidance`，插件据此跳过，导致 `withdrawnSectionTexts` 永不保存原文，首次解锁回执无 `guidance` | `src/index.js` 新增 `guidanceOf()` 与 `captureGuidanceBeforeMask()`：在计算 `deny` 之前读 `tools.getAll(agent)`，把每个工具定义的 `guidance` 原文与 `guidance.section` 存入 `state.guidanceSources` / `state.withdrawnSectionTexts`；`hiddenStaticSections(masked, declared)` 新增第二参数，把定义中声明的共享段（如 `tool:search`）纳入撤回集 | `plugin.test.mjs`「tg_load_tools delivers guidance read from the tool definition even when the section was never assembled」 |
| H2 | `suggestNames` 对任意长度输入做 O(\|a\|×\|b\|) 编辑距离扫描，无上限 | `src/core/policy.js` 新增 `MAX_NAME_LENGTH = 128`：超长查询直接返回 `[]`；`expandLoadRequest` 对超长 `names`/`clusters` 以 `reason: 'invalid'` 拒绝并跳过扫描；schema `items.maxLength` 同步 | `policy.test.mjs`「expandLoadRequest refuses an over-long name before the suggestion scan…」（含耗时上限断言） |
| H3 | 测试 mock 安装了宿主不存在的 `session.events()`，恢复路径在测试中走的是生产永不触达的分支 | `makeHost` 改用 `snapshotEvents()`；`src/index.js` `sessionEvents()` 探测顺序改为先 `snapshotEvents()` 再 `events()`（兼容自定义 Session）；mock `restrict()` 加入宿主同款校验（空 filter、命名 `run_code` 抛错）；新增 `host.bindingsOf()` 建模 PTC 绑定层 | 新用例「a Session exposing only snapshotEvents() restores the loaded set through the production path」；A03 用例补绑定层断言 |

### 2.2 中严重度

| 编号 | 修复 |
| --- | --- |
| M1 | `onToolsChange` 不再每次 `refreshAllWarm()`：仅对无缓存的 preset `ensureWarm`，缓存为空且有策略文件时才整体预热 |
| M2 | `adoptPolicyFromDisk()` 新增 `policyWasAdopted`：文件存在但不可读、损坏或 schemaVersion 过新时，若此前已采纳过有效策略，则保留旧策略与掩码，不再 fail-open |
| M3 | governance 与 preset-only 两条分支均检测自有层工具（Agent 可见、但全局视图与预设作用域都不提供的名字），从 `deny`/`deferred`/`disabled` 剔除；面板 `state` 改报实际生效值；`presetOnlySets` 新增 `exempt` 参数。注意 `presetNames` 不能用于该判断（`seedWarmFromAgent` 会把 Agent 视图并入） |
| M4 | 客户端 `presetStats` / `presetOnlyBlocked` 对 upstream 行的计数与宿主对齐：宿主 `presetOnlySets` 不豁免 upstream，客户端改为计入屏蔽 |
| M5 | `src/core/sessions.js` 解码量按字节而非 UTF-16 码元计；`parseEventLines` 改游标遍历避免整段 `split`；不可解码日志计为 `failures` 而非静默空结果 |
| M6 | `src/client.js` `warn`/`ok` 文本色改用宿主 `--dsw-alias-state-*-label` token，修正深浅主题对比度 |
| M7 | `package.json` 新增 `./locale/*.json` 与 `./icon` 导出，新增 `locale/en.json`、`locale/zh.json`、`icon.svg` |
| M8 | 两处 `void attachAgent(...)` 补 `.catch()`；`seedWarmFromAgent` 的 `namesOf` 移入 `try` |
| M9 | `draftSummaries`：簇导语起草预算按 1.5 倍 `maxTokens`；`aborted` 流直接报错不重试；合法 JSON 但非对象（数组/字符串/数字/null）报「not a JSON object」 |

### 2.3 低严重度

- 客户端：`Segmented` 补 `ariaLabel`；`onDirtyChange` 卸载时回报 `false`；`/summaries` 错误态显示错误与重试；向导 `load('*')` 失败不再静默关闭。
- 服务端：`writePolicy` JSDoc 修正；`.bak` 备份改原子复制 `copyFileAtomically()`；最外层错误经 `redactError()` 脱敏（HOME→`~`，绝对路径→`…/basename`）。
- 脚本：`measure-usage.mjs` `parseArgs` 的 `--x=v` 形式与空格形式同校验；`toolDefinitionChars` 对不可序列化定义计 0。
- 仓库卫生：`policy.js`/`clusters.js` 注释中失效的 `§` 引用改为指向真实文档；测试宿主 `dispose()` 清理 `mkdtemp` 临时目录。

## 3. 文档更新

- `docs/spec.md`：§2.1 补自有层豁免的实际语义（配置 `deferred`/`disabled` 不生效、面板按 `resident` 展示）、`preset-only` 差集含自有层豁免与 upstream；§2.3 补 `MAX_NAME_LENGTH = 128` 与 `reason: 'invalid'`、guidance 原文在施加 `deny` 之前从工具定义捕获、`guidance.section` 共享段一并撤回；A10 补「损坏或 schemaVersion 过新保留旧掩码」。
- `docs/design.md`：§2 能力保护补自有层判定依据与窄作用域跳过条件、`preset-only` 对 upstream 的处理；§3 补声明段撤回、`guidanceOf()`/`captureGuidanceBeforeMask()` 时机、`tools/change` 预热节流；§4.2 补 `MAX_NAME_LENGTH`；§5.2 补 `sessionEvents()` 探测顺序；§5.3 配置行补 fail-open 条件与原子备份；附录 HTTP 路由表与全部 `src/index.js#L…` 引用按修复后的源码重新锚定（`index.js` 新增约 150 行）。
- `README.md`：特性列表补「运行中配置损坏不放开」；`preset-only` 说明补「含上游自管工具、豁免项保持常驻」。
- `docs/install-and-rollback.md`：注意事项新增「运行中配置损坏」条目，区分运行期（保留掩码）与冷启动（零干预）。
- 全部文档源码锚点校验：80 处引用均落在有效行范围。
- `README.md`、`AGENTS.md`、`docs/exec-plans/completed/feature_list.json`：测试计数 216/228 → 241，并注明「以 `npm test` 实际输出为准」。
- `docs/handoffs/2026-12-05-v1.0.0-public-release.md`：标注「尚未提交/推送」等描述已过时（`main` = `origin/main` = `8a71a03`）。
- 本文件：记录本轮修复。

## 4. 验证

- `npm test`：**241 / 241 通过，0 失败**，退出码 0。
- `check-html-view.mjs docs/ui-demo/settings-panel-demo.html`：**7 / 7 通过**，退出码 0。
- 原型 `calcMetrics()` 口径断言：governance 下 upstream 1 项 / disabled 1 项；preset-only 下 upstream 0 项 / disabled 4 项 / 常驻仅豁免行 100 字符，与宿主 `presetOnlySets()` 一致。
- `git diff --check`：退出码 0。
- 新增回归用例覆盖 H1、H2、H3、M2、M3、M4、M5、M7、M9 与低严重度各项。

## 5. 未验证项与已知限制

- 本轮未重新执行 `npm run measure -- --latest`（脚本仅改参数校验与 `toolDefinitionChars` 容错，已有单测覆盖）。
- M3 的自有层检测依赖 `cached.scopeNames` 非空；窄作用域租约下跳过检测，行为与修复前一致。
- M4 改变了 `preset-only` 模式下面板「屏蔽」计数的口径（upstream 行计入屏蔽），与宿主实际 `deny` 集合一致；交互原型 `docs/ui-demo/settings-panel-demo.html` 的 `calcMetrics()` 与行徽章已同步该口径。
- H1 的 `guidance` 回执依赖工具定义中的 `guidance` 字段；未提供该字段的工具只撤回静态段、不回传原文。

## 6. 待确认

- 是否提交本轮修改（计数已过时，见文首状态行与 `docs/handoffs/2026-12-06-release-automation.md`）；提交信息建议：`fix: 按独立审核报告第二轮修复 guidance 回执、输入上限与策略 fail-open`。
- ~~是否同步更新 `docs/ui-demo/settings-panel-demo.html`~~（已同步 M4 计数口径与 M6 配色；原型 `--warning`/`--positive` 改为满足 4.5:1 的文本色 `#8e6a00`/`#0e6027`，深色 `#facc15`/`#6ee799`）。
