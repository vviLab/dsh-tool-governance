# Handoff · 2026-12-14 · 控制面纯英文化、DSH 0.3.0-rc.2 提示词治理与默认英文起草

<!-- 当后续新 Handoff 接棒时，在紧邻标题下方替换为：> 当前状态：已由 `docs/handoffs/YYYY-MM-DD-<新主题>.md` 接棒 -->

> 当前状态：已由 `docs/handoffs/2026-12-15-cluster-hints-and-slim-draft-fixes.md` 接棒
>
> 历史状态：`v2.5.3`（2026-12-14）已完成全部提示词注入修复、控制面纯英文化、默认英文 AI 起草与出厂摘要切换、真实 DSH `0.3.0-rc.2` + `DeepSeek-V4.1-Flash` 浏览器端到端实测与 `measure-usage` 验证、文档同步及 `README.md` 重写，并升版提交推送 `origin/main` 触发自动 Release。自动化测试 **362/362 通过**，`npm run check:counts` 零差异；代码改动已通过零历史独立只读 Review 并闭环修复全部 2 中 + 2 低发现。

## 1. 本轮实际完成

- **P0 防组装崩溃（`src/index.js`）**：
  - `tool-governance:catalog` 注册补齐 `interpolate: false`，对齐 DSH `0.3.0-rc.2` 的 `dsh-system-prompt` 严格插值策略，避免折叠工具原文、摘要或簇导语中的 `{{...}}` 触发组装异常。
- **DSH `0.3.0-rc.2` MCP 与静态段适配（`src/core/policy.js`、`src/index.js`）**：
  - `STATIC_SECTION_GROUPS` 补齐 `team:policy`（`team_task_create`、`team_task_list`、`team_task_get`、`team_task_update`）。
  - `hiddenStaticSections()` 接收当前 Agent 的活工具集 `existing`：存在活跃 `mcp__<server>__load_tools` 时保护原生 `McpToolLoader` 的 `mcp:<server>:tools` 与 `mcp:<server>`；普通（eager）MCP 服务器仅在全部非 loader 工具均被掩码时撤回 `mcp:<server>`；`preset-only` 掩码唯一 on-demand loader 时同时撤回 `mcp:<server>:tools` 与 `mcp:<server>`。`sectionsForTools()` 同步返回 `mcp:<server>` 与 `mcp:<server>:tools`。
- **控制面固定文本纯英文化与并行调用约束（`src/core/policy.js`、`src/core/loader-tool.js`、`src/index.js`）**：
  - `catalogText()`、`catalogRetirementText()`、`createLoaderTool()`（顶层描述、参数描述、`presentCall` 卡片标题）与 `expandLoadRequest()` 拒绝文案（`batch_limit` / `empty_request`）全部统一为英文，消除会话内控制面语言翻转与 `section` 重注册抖动；清理 `src/index.js` 中不再使用的 `draftLanguage`、`catalogLanguage`、`promptCommitted`、`catalogCommittedInSession` 残留状态字段。
  - native 分支在目录头与 `tg_load_tools` 描述中补齐“勿同轮并行直调折叠工具，先单次批量解锁再调用”的约束，贴合 `DeepSeek-V4.1-Flash 1214` 的强并行调用特征。
- **`in-history` 路由解锁释放系统段（`src/index.js`、`src/core/loader-tool.js`）**：
  - 新增 `resolveInHistorySystemPrompt()` 动态探测 `ctx.llm.resolveModelInfo().systemPromptUpdate === 'in-history'`（带异常保护与路由缓存兜底）。
  - 命中 `in-history` 路由（如 `deepseek-official / deepseek-flash`）时，解锁后将撤回的 `tool:*` / `mcp:<server>` 段记入 `state.releasedSections`，由下一次 `system-prompt/assemble` 放行走历史 `role: "system"` 追加（不破坏前序缓存、避免 `tool_result` 剪枝与压缩丢失），且不在 `tg_load_tools` 回执重复带 `guidance`；会话恢复时对已装载工具同步放行。`leading-only` 或无 `llm` 服务路由维持 `tool_result.guidance` 一次性投递。
- **AI 起草默认英文、英文三挡上限与出厂摘要更新（`src/core/draft.js`、`src/core/slim.js`、`src/core/summaries.js`、`src/data/summaries.json`、`src/client.js`）**：
  - `DEFAULT_DRAFT_LANGUAGE` 调整为 `'en'`（枚举顺序 `['en', 'source', 'zh']`），`slimDraftPrompt()` 与 `summaryDraftPrompt()` 默认语言同步为 `'en'`，用户切换后仍严格按所选语言生成；前端语言下拉与两处 `onChange` 同步以 `'en'` 为默认回退。
  - `LENGTH_TIERS` 新增英文等效上限 `maxEn`（`compact: 28` / `standard: 60` / `detailed: 120`，英文簇导语上限 `55` 字符），中文与 `source` 档位保持 `14 / 30 / 90` 不变。
  - `src/data/summaries.json` 16 条出厂摘要改写为简洁英文（保留原有 `prefix` 不变、无括号、不重复工具名），消除开箱英文目录下夹杂中文摘要的混排。
- **文档同步与 `README.md` 重写**：
  - 同步更新 `AGENTS.md`、`docs/spec.md`、`docs/design.md`、`CONTRIBUTING.md`、`docs/product-specs/v2.5-draft-language-option.md` 与旧交接指针，并从头起草面向普通使用者的 `README.md`（安装版本号保持最新已发布 `v2.5.2`）。

## 2. 实测验证结果

- `npm test`：**362/362 通过**（退出码 `0`）。
- `npm run check:counts`：零差异（`tests=362`，`mismatches=0`）。
- 独立只读 Review（`src/core/policy.js`、`src/core/loader-tool.js`、`src/index.js` 及配套测试）：首轮发现 2 中 + 2 低，均已修复并复测全绿。
- **真实 DSH `0.3.0-rc.2` + `DeepSeek-V4.1-Flash` 浏览器端到端与日志实测**：设置页加载无报错、英文目录预览与新规则生效；新会话 `session-2d807aba-5eb0-44a7-9fba-437a95d81383` 单次 `tg_load_tools({"names":["schedule_list"]})` 精准解锁（`in-history` 路由省略 `tool_result.guidance`），`measure-usage` 输出 `loads=1 clusters=0 loaded=1 rejected=0 unknownErr=0 catalog chars=4179 slim active=2`。

## 3. 远期可选事项

1. DSH `0.3.x` 实验性 SQLite 会话日志读取支持（当前频次扫描与测量脚本仅读 JSONL）。
2. 常驻工具参数级描述精简（独立规格）。

## 4. 下一步（新会话从这里开始）

1. 先读：[AGENTS.md](../../AGENTS.md)、本文件（`docs/handoffs/2026-12-14-control-plane-english-and-dsh03-polish.md`）。
2. 第一步动作：`v2.5.3` 已发布收口，暂无阻塞性未尽事项；按需开启下一阶段迭代或核验 GitHub Actions 自动生成的 `v2.5.3` Release 资产。
