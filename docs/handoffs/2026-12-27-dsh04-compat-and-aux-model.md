# Handoff · 2026-12-27 · DSH 0.4 兼容修复、辅助模型接入并发布 v3.2.0

> 当前状态：本地实现、自动化测试、文档同步与本机 web profile 失效数据清理已完成；版本发布、Release 产物验证与本机 profile 更新见第 3 节后续记录。

## 1. 本轮实际完成

- **兼容元数据**：`package.json` 升至 `3.2.0`；`engines.dsh` 放宽为 `>=0.2.3-alpha.3 <0.5.0`；新增可选 `peerDependencies` / `peerDependenciesMeta` 指向 `@deepseek-ai/dsh-auxiliary-model`（仅用于 0.4 宿主运行时解析，未写入 `cordis.patch.yml`，不新增 profile 配置行）。
- **会话状态接入 `ctx.sessionData`**：`apply()` 能力探测 `sessionData.register`，注册模块级 `LOADED_STATE_DEFINITION` 并通过 `ctx.effect` 在卸载时释放；同步/异步注册失败只记降级。`readLoadedFromSession()` 新增首选分支 `session.readonlyView().getState('tool-governance:loaded')`（检查 `entry.error`，`entry.value` 经 `materializeLoadedFold()` 物化），旧宿主 `evaluateState()` 与 `readEvents()` → `snapshotEvents()` → `events()` → 状态文件回退链全部保留；事件计数兼容 `view.eventCount` / `length` / `size` / `seq`。
- **AI 起草接入 `auxiliaryModel`**：新增 `src/core/aux-model.js`（任务 `tool-governance-draft`，中文标签「工具治理文案起草」，`defaultModel: 'auxiliary'`、`defaultEffort: 'lowest'`，`settingsNs: 'auxiliary-model-tool-governance-draft'`）。优先动态导入 `@deepseek-ai/dsh-auxiliary-model` 并调用官方 `AuxiliaryModel.bindSlot(ctx, task, 'builtin')`；导入或绑定不可用时回退服务 `checkDeclaration` / `register` / `select` 能力探测，服务实例更换时重新注册。两条路径都尽力登记空偏好以抑制缺失配置行告警（冲突时忽略，兼容热重载并存实例），卸载时释放。任何失败返回 `undefined`，不抛错；只消费 `route.provider` / `route.model`，不使用宿主 `configure` 的推理档位（保留插件自身空正文 `reasoningEffort: off` 重试逻辑）。
- **起草来源与面板**：`draftPlan()` 异步化，来源优先级变为「面板保存 `saved` → 插件配置 `config` → 辅助模型 `auxiliary` → Profile 默认 `profile`」；更新全部 7 处调用点（`/summaries` GET、`/draft-tier`、`/draft-language`、`/draft-route`、`/slim-descriptions/draft`、`/summaries/draft`）。`src/client.js` 增加「跟随 DSH 辅助模型」/「Follow the DSH auxiliary model」及带 provider/model 的选项文案与中英字典条目。草稿文件与 HTTP 响应结构不变，仅新增 `draft.source = 'auxiliary'`。
- **失效内置摘要**：`src/data/summaries.json` 删除已随 DSH 0.3 下线的 `workflow` 条目（剩余 15 条），其余前缀匹配条目未动。
- **本机 web profile 清理（用户已确认）**：先备份为 `~/.dsh/profiles/web/tool-governance-before-stale-clean-20261227-235900.json.bak`（SHA-256 `132a54df…b4ce190`，与清理前原文件一致）；再通过已登录插件接口 POST `clean-stale` 清理：`standard` 删 7、`ptc` 删 6、`liangshen` 删 6、`claude-code` 失效预设删 1，`chat` / `minimal` 无变化。插件自身另生成 `tool-governance.json.bak`（5790 字节）；清理后 `/state` 的 `stalePresets` 为空、各配置预设无 `stale` 行，磁盘策略为 `standard` 44 / `ptc` 27 / `liangshen` 32 条工具，`claude-code` 已移除，`schemaVersion` 仍为 1。当前策略文件 SHA-256 `a054ba0b…5d861b2`。
- **文档**：`README.md` / `README.en.md`（支持范围、DSH 0.4 辅助模型说明、去版本化 MCP/SQLite 描述、v3.2.0 安装命令）、`docs/install-and-rollback.md`、`CHANGELOG.md` 新增 v3.2.0 段、`AGENTS.md`（最新进展、测试条数、版本命令、三条新禁区、交接指针）、`docs/design.md` 与 `docs/spec.md`（恢复链、起草来源优先级、测试索引、修订记录）、`CONTRIBUTING.md` 测试条数。
- **测试**：新增/扩展 `tests/aux-model.test.mjs`（3 条：官方 bindSlot + 偏好登记与释放、service 回退与服务替换、缺失/冲突/失败降级）、`tests/plugin.test.mjs`（sessionData 注册与 getState 恢复、getState 失败回退、注册失败降级、辅助模型来源与优先级/回退/释放、配置优先于辅助模型）、`tests/client.test.mjs`（`auxiliary` 来源文案与选择器选项）。

## 2. 已确认决定与文档指针

- 保持 `>=0.2.3-alpha.3` 兼容；0.4 新能力全部通过服务存在性与方法能力探测启用，所有失败回退原行为。
- 不添加 `auxiliary-model-tool-governance-draft` 配置行或 `cordis.patch.yml` 补丁，避免旧版宿主解析失败；任务作为内置页声明，只有全局辅助模型设置与 Profile 默认模型两层可调，面板显示当前实际来源。
- 本机 profile 清理范围仅限插件判定为失效的预设/工具，未清理无失效项的预设；清理前已留原始备份。
- 文档指针：`docs/spec.md` §2.2 / §2.4、`docs/design.md` §4.1 / §5.2、`AGENTS.md`「长期规则与禁区」。

## 3. 实测验证结果

- `npm test`：通过，`tests 404 / pass 404 / fail 0`（约 3.6 秒）。
- `npm run check:counts`：通过（`tests=404 dict=649+33=682 mismatches=0`）。
- DSH 0.4.0-rc.1 的 `evaluatePluginCompatibility` 对新 manifest 判定：`0.2.3-alpha.3`、`0.3.9`、`0.4.0-alpha.1`、`0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.0`、`0.4.1` 均兼容，`0.5.0` 按 `engines.dsh` 拒绝（符合预期）。
- 隔离 `DSH_HOME`（`.tmp/dsh04-verify-20261227/home`，DSH 0.4.0-rc.1）使用 `dsh plugin --profile tgverify add link:$(pwd)`：退出码 0，`--dump-config` 出现 `id: tool-governance`；`remove` 退出码 0，卸载后 config 中 `tool-governance` 命中数 0。link 安装时 pnpm 提示可选 peer 不会从 link 目标解析（预期，运行时走能力探测回退）。
- 本机 profile 清理：见第 1 节实测计数；清理通过线上插件接口完成，未手工编辑文件。
- 发布与本机更新：待执行（提交、推送、Release、`dsh plugin --profile web add` 与重启后激活核验记录将在完成后补入本文件）。

## 4. 未验证项、已知限制与卡点

- DSH 0.4.0 正式版尚未在本机运行，仅通过兼容判定与 0.4.0-rc.1 实机验证。
- 辅助模型适配的官方 `bindSlot` 路径与 service 能力探测回退路径均有自动化测试覆盖；在真实 0.4 宿主上实际命中哪条路径、以及 `draft.source === 'auxiliary'` 的在线表现，待本机 profile 更新后核对（若宿主未解析可选 peer，将走 service 回退，两种路径结果等价）。
- 任务声明 `defaultEffort: 'lowest'`，但插件起草请求仍沿用自身参数与空正文 `off` 重试，不调用宿主的 `configure()`；因此用户在全局辅助模型设置中的推理档位不会透传到插件起草。该限制已记录，后续如需透传需把配置回调接入两条起草请求。
- 没有独立的 DSH 设置偏好行（避免旧宿主组合解析失败），用户不能为「工具治理文案起草」单独固定模型，只能修改全局辅助模型设置或在插件面板保存固定路由。
- 依赖 workspace 外写入的部分（本机 profile 更新）需要审批；当前运行中的 DSH Web 若未热重载，需要重启后才能加载 3.2.0 代码。

## 5. 待确认问题

- 无。

## 6. 下一步（新会话从这里开始）

1. 先读 `AGENTS.md`、`docs/spec.md` §2.2 / §2.4、本文件。
2. 核对本文件第 3 节末尾的发布与本机更新记录；若为空或显示失败，检查 GitHub Actions 与 profile 安装输出。
3. 如继续迭代，可考虑把宿主 `configure()` 的推理档位接入起草请求，或经 DSH 设置页为任务添加可编辑偏好行。
