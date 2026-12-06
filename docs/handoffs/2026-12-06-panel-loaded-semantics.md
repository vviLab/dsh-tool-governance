# Handoff · 2026-12-06 · 面板「已加载」语义修复（v1.0.1 里程碑）

> 当前状态：按需加载工具的「已加载」徽标曾把「上一轮请求头携带该工具」误当作「本会话已解锁」，已拆分为 `state.loaded`（真实解锁证据）与 `state.pinned`（请求头命中，仅保持暴露），面板状态列改为只显示「豁免」「自管」。`npm test` **248 / 248 通过**（改动前 241）。宿主已于 2026-12-06 20:33 重启并加载新代码，真实解锁恢复与「无误记」已在实机核对；**钉住（pinned-only）路径的真实请求验收、面板与 `/state` 的目视验收未完成**。**本轮变更已提交并推送至 `main`**（发布提交即包含本文件的 `fix: …发布 v1.0.1`）：9 个已跟踪文件修改 + 新增 `docs/exec-plans/active/`（方案文档与 `feature_list.json`）与本文件；`package.json` 升至 `1.0.1`，GitHub Release `v1.0.1` 交由自动 Release 工作流创建。

## 1. 本轮实际完成

- 触发：用户在会话 `session-ab939fc5-8af4-411b-8d4f-e3d2c2b49ada` 打开设置面板时发现「大部分按需加载工具显示已加载，但上下文里并没有该工具」。
- 根因：`restoreLoaded()` 的 native 分支把 `session.requestHeader().tools` 中属于当前 `deferred` 集合的工具名写入 `state.loaded`，面板再据 `/state` 行的 `loaded` 渲染「已加载」徽标。请求头只能证明「该工具出现在上一轮请求里」，无法区分「发那一轮时它本来就是常驻」与「它经 `tg_load_tools` 解锁」。
- 修复：
  - `state.pinned` 承载请求头命中：保持暴露（不进 `deny`），但**不计入 `loaded`**；`governanceSets()` 的 `deny` 判定排除 `loaded ∪ pinned`。
  - 面板状态列只渲染「豁免」「自管」两枚配置事实徽标，移除「已加载」「已失效」，工具列与状态列 title 同步改写。
  - `/state` 行契约不变：`loaded` 字段保留原样，`pinned` 不外泄。
- 关键改动范围：`src/index.js`、`src/core/policy.js`、`src/client.js`、`tests/policy.test.mjs`、`tests/plugin.test.mjs`、`tests/client.test.mjs`、`docs/spec.md`、`docs/design.md`、`README.md`、`docs/exec-plans/active/2026-12-06-panel-loaded-semantics.md`、`docs/exec-plans/active/feature_list.json`、本文件。
- 基线 commit：`af6b2e8`（2026-12-06，`docs: 同步 AGENTS.md 至 v1.0.0 已发布状态并补录已实测安装命令`）。本轮已提交并推送至 `main`，`package.json` 版本号升至 `1.0.1`；发布提交即包含本文件的提交（推送后以 `git log -1 --format=%h` 取得 sha）。

## 2. 已确认决定与文档指针

- 钉住只保证会话内不折叠（保护 Prompt Cache 前缀），不作为解锁证据 → `docs/design.md` §5.2、`docs/spec.md` §2.4。
- 面板不再显示任何运行态信息（Preset 级配置面，没有会话维度）→ `docs/spec.md` §2.5、`README.md` 已知限制。
- `/state` 行契约不变、`pinned` 不外泄 → `docs/spec.md` §2.4、`docs/design.md` 附录。
- 钉住集合在会话 attach 时计算一次后冻结（`restoreLoaded()` 唯一调用点 `src/index.js:1388`）：attach 时已配置为按需且请求头已携带的工具会被钉住；attach 时仍是常驻、之后才改为按需的工具会在下一轮被折叠（改动前后一致，非本轮引入）→ `docs/design.md` §5.2 / §6、`docs/spec.md` §4、`README.md` 已知限制。
- 方案、决策记录与逐条验收清单 → `docs/exec-plans/active/2026-12-06-panel-loaded-semantics.md`、`docs/exec-plans/active/feature_list.json`（F05=true；F01–F04、F06=false）。
- 项目 `AGENTS.md` 的「当前档位」状态行与「按任务先读什么」交接指针已同步指向本文件（用户 2026-12-06 授权）。

## 3. 实测验证结果

- `npm test`：`tests 248 / pass 248 / fail 0`，退出码 0（改动前 241）；文档订正后复跑仍为 248 / 0 / 0。
- `node --check src/index.js src/core/policy.js src/client.js`：语法通过（实现轮）。
- 文档行号引用复核脚本：7 份文档共 126 处 `src/*.js#L…` 引用，0 处越界。
- 重启后实机核验（宿主 2026-12-06 20:33 重启；profile 以 `link:` 方式安装该插件）：
  - 新代码已生效：`src/index.js`（19:48:26）、`src/core/policy.js`（19:43:23）、`src/client.js`（19:50:36）的 mtime 均早于重启（会话 `session.lock` 20:32:39，重启后首个 `request/header` 20:33:07）。
  - 真实解锁恢复：本会话 `session-9d4d9900-7ba0-480f-bd19-22bebc1162c4` 重启后 `request/header`（seq=1237）含 43 个工具，与重启前最后一次（seq=887）集合一致并含 11 个 `browser_*`；`tg_load_tools({clusters:["auto:browser"]})` 回执 `loaded: []` / `alreadyLoaded: [11 个 browser_*]`，说明它们按 `loaded` 恢复而非仅靠钉住。
  - 无误记：43 个工具与 standard 的 `deferred` 集合求交只有 `browser_*`（真实解锁过），其余 deferred 工具全部正确折叠；另一存活会话 `session-3d3c435f-74ef-4e25-9b7c-45864cd29c2b` 最后一次 header（28 工具）与 deferred 无交集。
  - 状态文件未被无谓重写：上述 `alreadyLoaded` 回执后 `~/.dsh/profiles/web/tool-governance-state.json` 的 mtime 仍为 17:21:50（`record()` 仅在有真实 targets 时落盘）。
- 旧状态文件审计（改动前写入）：按 `data.callId` ↔ `data.message.source.callId` 匹配 `tool/call` 与 `tool/result` 重算，24 个可解码会话中 21 个落盘名全部对应真实解锁；仅 `session-77c00c0…`、`session-995664e…` 两个条目无法对应真实解锁（改动前代码的历史产物，非本轮引入）。
- 排障提示（供后续脚本复用）：会话日志为 `~/.dsh/sessions/<工作区目录>/<sid>/session.v4.jsonl.zstd`，`zstd -dc` 后为 JSONL；`request/header` 的工具在 `data.header.tools[].name`；装载结果（`tool/result`）文本中**不含** `tg_load_tools` 字面量，按字面量过滤日志行会漏掉全部装载结果。

## 4. 未验证项、已知限制与卡点

- **钉住（pinned-only）在真实请求中的暴露未验证**：当前宿主没有「请求头里有、但从未解锁」的 deferred 工具。需二选一：
  - 恢复一个旧会话并发一条消息（推荐，零配置改动）：`session-e29c3c6e-2da1-4c54-be0e-235d51e27fc6`（最后一次 header 35 工具、0 次 `tg_load_tools` 调用、钉住候选 8 个：`async_parse_pdf` `enter_worktree` `exit_worktree` `maid_audit` `maid_opt_out` `read_pdf` `sidebar_open` `visualize`）。验收点：该会话下一轮 `request/header` 仍含这 8 个工具；`tool-governance-state.json` 不为它新增条目（或条目不含这 8 个）。
  - 改配置（把某常驻工具改为按需）后再重启一次宿主，在原会话上核对同一验收点。
- **面板 DOM 与 `/state` 目视验收未做**：代理控制的浏览器未登录宿主（`/state` 返回 `unauthorized`，根页显示 "Connect to this Host"），取用登录 token 属凭据处理，不在授权范围。
- `feature_list.json`：F05=true；F01–F04、F06 仍为 false，各项 `blocker` 已按本轮结论改写（含钉住冻结机制与登录限制）。
- 已知限制：钉住集合在 attach 时冻结（见 §2）；因此「在存活会话上改配置」不会重新钉住工具。

## 5. 待确认问题

- 是否批准设备配对（代理点 "Request to pair"，用户在已登录设备的 Settings → Remote connection 批准），以便代理自己读取面板 DOM 与 `/state`；或由用户代为查看并反馈。
- 发布后需核对：GitHub Release `v1.0.1` 是否已由 `.github/workflows/release.yml` 创建、是否附带 `npm pack` 产出的 `.tgz`（以 `gh release view v1.0.1` 核对）。
- 版本号、提交与推送、项目 `AGENTS.md` 的状态行与交接指针已于本轮完成（用户 2026-12-06 授权），无需再确认。

## 6. 下一步（新会话从这里开始）

1. 先读：`AGENTS.md`、`docs/exec-plans/active/feature_list.json`、`docs/exec-plans/active/2026-12-06-panel-loaded-semantics.md`（§8.3）、本文件；并以 `gh release view v1.0.1` 核对自动 Release 是否已创建。
2. 第一步动作：请用户恢复 `session-e29c3c6e-2da1-4c54-be0e-235d51e27fc6` 并发送任意一条消息；随后解码该会话日志的最新 `request/header`，核对其仍含 §4 列出的 8 个钉住候选、且 `tool-governance-state.json` 无该会话条目。通过后把 F01 / F02 的 `passes` 置 true 并补证据；面板与 `/state` 验收完成后再置 F03 / F04 / F06。
