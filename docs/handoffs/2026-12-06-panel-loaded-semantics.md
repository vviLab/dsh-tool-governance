# Handoff · 2026-12-06 · 面板「已加载」语义修复（v1.0.1 里程碑）

> 当前状态：按需加载工具的「已加载」徽标曾把「上一轮请求头携带该工具」误当作「本会话已解锁」，已拆分为 `state.loaded`（真实解锁证据）与 `state.pinned`（请求头命中，仅保持暴露），面板状态列改为只显示「豁免」「自管」。`npm test` **248 / 248 通过**（改动前 241）。宿主已于 2026-12-06 20:33 重启并加载新代码；**钉住路径的真实请求、面板与 `/state`、端到端复跑已于 2026-12-06 21:30–21:50 全部补完，F01–F06 通过，计划已归档至 `docs/exec-plans/completed/`**。发布提交 `1bbba3d` 已推送至 `main`；GitHub Release `v1.0.1` 已由自动 Release 工作流创建（含 `dsh-tool-governance-1.0.1.tgz`）。
>
> **已由 `docs/handoffs/2026-12-06-v1.0.1-acceptance.md` 接棒**（验收轮的完整记录、当前状态与遗留项以该文件为准）。

## 1. 本轮实际完成

- 触发：用户在会话 `session-ab939fc5-8af4-411b-8d4f-e3d2c2b49ada` 打开设置面板时发现「大部分按需加载工具显示已加载，但上下文里并没有该工具」。
- 根因：`restoreLoaded()` 的 native 分支把 `session.requestHeader().tools` 中属于当前 `deferred` 集合的工具名写入 `state.loaded`，面板再据 `/state` 行的 `loaded` 渲染「已加载」徽标。请求头只能证明「该工具出现在上一轮请求里」，无法区分「发那一轮时它本来就是常驻」与「它经 `tg_load_tools` 解锁」。
- 修复：
  - `state.pinned` 承载请求头命中：保持暴露（不进 `deny`），但**不计入 `loaded`**；`governanceSets()` 的 `deny` 判定排除 `loaded ∪ pinned`。
  - 面板状态列只渲染「豁免」「自管」两枚配置事实徽标，移除「已加载」「已失效」，工具列与状态列 title 同步改写。
  - `/state` 行契约不变：`loaded` 字段保留原样，`pinned` 不外泄。
- 关键改动范围：`src/index.js`、`src/core/policy.js`、`src/client.js`、`tests/policy.test.mjs`、`tests/plugin.test.mjs`、`tests/client.test.mjs`、`docs/spec.md`、`docs/design.md`、`README.md`、`docs/exec-plans/completed/2026-12-06-panel-loaded-semantics.md`、`docs/exec-plans/completed/feature_list-v1.0.1.json`、本文件。
- 基线 commit：`af6b2e8`（2026-12-06，`docs: 同步 AGENTS.md 至 v1.0.0 已发布状态并补录已实测安装命令`）。本轮已提交并推送至 `main`，`package.json` 版本号升至 `1.0.1`；发布提交即包含本文件的提交（推送后以 `git log -1 --format=%h` 取得 sha）。

## 2. 已确认决定与文档指针

- 钉住只保证会话内不折叠（保护 Prompt Cache 前缀），不作为解锁证据 → `docs/design.md` §5.2、`docs/spec.md` §2.4。
- 面板不再显示任何运行态信息（Preset 级配置面，没有会话维度）→ `docs/spec.md` §2.5、`README.md` 已知限制。
- `/state` 行契约不变、`pinned` 不外泄 → `docs/spec.md` §2.4、`docs/design.md` 附录。
- 钉住集合在会话 attach 时计算一次后冻结（`restoreLoaded()` 唯一调用点 `src/index.js:1388`）：attach 时已配置为按需且请求头已携带的工具会被钉住；attach 时仍是常驻、之后才改为按需的工具会在下一轮被折叠（改动前后一致，非本轮引入）→ `docs/design.md` §5.2 / §6、`docs/spec.md` §4、`README.md` 已知限制。
- 方案、决策记录与逐条验收清单 → `docs/exec-plans/completed/2026-12-06-panel-loaded-semantics.md`、`docs/exec-plans/completed/feature_list-v1.0.1.json`（F01–F06 全部 true，2026-12-06 归档）。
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
- 2026-12-06 21:30–21:50 补验（远程连接工具，复用浏览器已持有的宿主登录态）：
  - `/state` 契约：带登录态 `GET /api/plugins/tool-governance/state` 返回 200；行字段与 `src/index.js:1894-1913` 一致，无 `exposedAgents` / `pinned`，工具行保留 `loaded`。
  - 钉住路径：恢复 `session-e29c3c6e-…` 并发消息，新 `request/header`（seq=31）仍含 7 个仍存在于注册表的钉住工具；`sidebar_open` 已不在注册表（`tool-removal` 事件、按需目录不含它、`清理失效（1）` 三处一致），不可暴露属预期；状态文件未新增该会话条目，回合正常完成。
  - 面板目视：深色与浅色两套主题下，状态列仅「自管」（18 枚）与「豁免」（`web_fetch`），「已加载」「已失效」各 0 处；`清理失效（1）` 与 stale 行一致（未点击，避免改写实时策略）。
  - 端到端：新建会话 `session-fbcc280c-…` 首轮 28 工具 → `tg_load_tools({clusters:["visual"]})` → 下一轮 29 工具（含 `visualize`），状态文件记录 `["visualize"]`。

## 4. 未验证项、已知限制与卡点

- **未验证项**：无。钉住路径、`/state`、面板（深/浅主题）与端到端复跑均已补完，见 §3。
- `feature_list-v1.0.1.json`：F01–F06 全部 true，已归档。
- `sidebar_open` 已不在宿主注册表：配置仍列为 deferred，面板 `清理失效（1）` 即此条；后续点一次「清理失效」即可移除该 stale 配置（本轮未点击，避免改写实时策略）。
- 已知限制：钉住集合在 attach 时冻结（见 §2）；因此「在存活会话上改配置」不会重新钉住工具。

## 5. 待确认问题

- 无。设备配对未走批准流程：远程连接所用浏览器已持有宿主登录态，验收直接复用；GitHub Release `v1.0.1` 已核实在案（2026-12-06T13:19:51Z，附 `dsh-tool-governance-1.0.1.tgz`）。

## 6. 下一步（新会话从这里开始）

1. 本轮无未完成项，v1.0.1 里程碑闭环。
2. 如需继续：先读 `AGENTS.md`、`docs/exec-plans/completed/feature_list-v1.0.1.json`、`docs/exec-plans/completed/2026-12-06-panel-loaded-semantics.md`（§8.3–§8.4）与本文件；新需求另立 `docs/exec-plans/active/` 清单。
