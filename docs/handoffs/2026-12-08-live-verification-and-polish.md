# Handoff · 2026-12-08 · 真机未验证项全量复测、UI 细节修复与文档卫生收尾

<!-- 当后续新 Handoff 接棒时，在紧邻标题下方替换为：> 当前状态：已由 `docs/handoffs/YYYY-MM-DD-<新主题>.md` 接棒 -->

> 当前状态：在 `v2.4.0`（`2dea97d`）之后新增 **4 个本地 commit**（`f1d9d77` → `65824bb`），**暂未升版、暂未推送**；自动化测试 **347/347 通过**，`npm run check:counts` 无差异；所有真机未验证项、独立只读 Review 与文档目录卫生均已闭环。

## 1. 本轮实际完成

- **基线 commit**：`2dea97d`（`origin/main`，`v2.4.0` 已发布）。本地新增 4 个 commit（`main` 领先 `origin/main` 4 个提交）：
  - `f1d9d77` `fix(client): 修复异步 locale 绑定、窄屏顶栏折行、模式徽标换行与向导 Esc 隔离`
  - `22d86ee` `docs: 记录真机复测闭环与缓存断点调研并同步 347 条测试计数`
  - `e54bb48` `chore(docs): 精简 AGENTS 历史交接指针并清理三份过程评审原型稿`
  - `65824bb` `style(client): 提升浅色三级文字对比度至 AA 并补齐单行徽标与表列紧凑内边距`
- **真机未验证项全量复测闭环**：
  - 完成第三方自管预设 A02 真实 DSH 会话端到端复测（`claude-code` 与 `liangshen`）。
  - 完成设置页浅色主题、英文界面、560px/440px 容器查询窄屏、O2 `preset-only` + `claude-code` 统计口径、初始化向导 3 步流程实机复核，并在复核中发现且闭环修复英文界面未生效（高）及 3 项 UI 瑕疵。
- **可选体验与无障碍微调**：
  - 新增面板作用域 `--dsh-tg-label-tertiary`（浅色 `#57606a`，白底 6.39:1 / 次级底 5.91:1，暗色保留宿主 token），使浅色 11px 三级文字达 WCAG AA 4.5:1。
  - 补齐 `.dsh-tg-badge` / `.dsh-tg-badge.warn` 单行徽标样式（`white-space:nowrap`），收紧 `.dsh-tg-table th/td` 横向内边距至 `6px 7px`。
- **文档与目录卫生**：
  - 合入缓存断点与原生 `deferLoading` 调研报告（`docs/product-specs/deferred-tool-loading-investigation.md`）并同步 `README.md`、`docs/design.md`、`AGENTS.md`。
  - 清理 `docs/spec.md` 与 `docs/product-specs/agent-preset-compatibility.md` 中已过时的「等待落地」排障措辞。
  - 精简 `AGENTS.md` 至 ≤100 行且仅保留 1 条最新交接指针；移除 `docs/ui-demo/` 下 3 份过程评审稿，仅留最终定稿原型。
- **关键改动范围**：`src/client.js`、`tests/client.test.mjs`、`AGENTS.md`、`CONTRIBUTING.md`、`README.md`、`docs/design.md`、`docs/spec.md`、`docs/product-specs/agent-preset-compatibility.md`、`docs/product-specs/deferred-tool-loading-investigation.md`、`docs/handoffs/2026-12-08-ui-review-fixes.md`、`scripts/check-doc-counts.mjs`、本文件。

## 2. 已确认决定与文档指针

- **暂不升版发布与推送**：本轮全部 4 个本地代码/文档提交留在本地 `main`，待后续确认后再决定是否升版 `v2.4.1` 并推送 → 发布流程见 [CONTRIBUTING.md](../../CONTRIBUTING.md)。
- **可选 `locale` 服务采用 `ctx.inject(['locale'], ...)` 异步挂载 + 订阅热切换 + 无条件销毁复位**：保持 `inject: ['slots']` 不阻塞无 locale 宿主，同时解决真机异步加载竞态 → 见 [src/client.js](../../src/client.js) 与 [tests/client.test.mjs](../../tests/client.test.mjs)。
- **`docs/ui-demo/` 仅保留最终定稿交互原型**：移除 3 份多方案评审过程稿，保留 `unified-three-views-final-demo.html` 与 `settings-panel-demo.html` → 见 [AGENTS.md](../../AGENTS.md)。
- **A02 第三方自管预设真实会话验收状态更新为「已通过」** → 见 [docs/product-specs/agent-preset-compatibility.md](../product-specs/agent-preset-compatibility.md)。
- **Prompt Cache 断点根因与原生 `deferLoading` 可行性结论** → 见 [docs/product-specs/deferred-tool-loading-investigation.md](../product-specs/deferred-tool-loading-investigation.md)。

## 3. 实测验证结果

- **自动化与计数校验**：
  - `npm test` → **347/347 通过**（退出码 0，较 `v2.4.0` 基线 343 条新增 4 条回归用例：异步 `locale` 挂载与实时切换、`null` 与无 `subscribe` 销毁重挂载、`.dsh-tg-pill`/`.dsh-tg-badge`/`--dsh-tg-label-tertiary`/窄屏折行断言、向导焦点与 `Escape` 阻断冒泡）。
  - `npm run check:counts` → `tests=347 dict=501+13=514 mismatches=0`（退出码 0）。
- **A02 真实 DSH 会话复测（本机 DSH `0.2.3-alpha.4`，`web` profile）**：
  - `claude-code`（`session-52ce4887-c0f4-4691-96b8-5ad41da25f1a`，`native`，40 工具，目录 2,261 字符）：macOS 注册的 10 个自管工具全部保持预设英文原文且未入按需目录；非自管工具（`plugin_manager`、`browser_navigate`）正常精简，`maid_audit`/`visualize` 正常折叠。
  - `liangshen`（`session-a4a03caa-7139-4139-99b3-65b52865cf38`，`ptc`）：保持直通零干预，设置页正常展示 `tool_activate` 冲突告警。
- **真实浏览器 UI 复验（`http://127.0.0.1:3080/`，零控制台报错）**：
  - 英文界面免刷新实时切换（侧栏 `工具治理` ↔ `Tool Governance` 与四视图全量生效，字符单位 `k` 量级准确）。
  - 浅色主题 `--dsh-tg-label-tertiary: #57606a` 生效，英文统计总表 `Passthrough suggested` 单行渲染（`139.8×19.4px`）、模式徽标单行（`20.5px`）。
  - 440×800 视口（`[data-tg-scope]` 宽 `400px`）顶栏自动折行无重叠；向导打开后首按 `Esc` 仅关闭向导、不关闭外层设置弹窗；`claude-code` 草稿切 `preset-only` 后配置页与统计页口径一致（O2）。
  - 复验后已撤销所有临时草稿，恢复用户原主题（玻璃）与原语言（中文）。
- **独立只读 Review（两轮，均由零历史只读子代理执行）**：
  - 第一轮（4 项 UI 修复）：定位 2 中（向导关闭后同步归焦早于挂载、无 `subscribe` 卸载未复位）+ 2 低（`null` 防御、单测补强），全部修复闭环。
  - 第二轮（浅色三级文字 + 徽标 + 文档卫生）：结论「通过」（0 高 / 0 中 / 2 低）。

## 4. 未验证项、已知限制与卡点

- **系统读屏软件（VoiceOver / NVDA）人工走查**：未运行系统级读屏音频工具，属可选人工体验验证。
- **本轮新交接文档变更（工作树）**：遵循交接规范「本轮不提交、不推送」，本交接文件与配套系统文档同步停留在本地工作树待确认提交。

## 5. 待确认问题

- **何时升版发布 `v2.4.1` 并推送 `main`**：当前 `f1d9d77` 修复了真实宿主中英文界面未生效的高优缺陷，后续如需对外发布，按 [CONTRIBUTING.md](../../CONTRIBUTING.md) 走升版清单（`package.json`、`CHANGELOG.md`、`README.md`、`docs/install-and-rollback.md`、`AGENTS.md`）并推送触发自动 Release。
- **是否立项接入 DSH 原生 `deferLoading` 双轨机制**：详见 [docs/product-specs/deferred-tool-loading-investigation.md](../product-specs/deferred-tool-loading-investigation.md) §4.3，待拍板。

## 6. 下一步（新会话从这里开始）

1. 先读：`AGENTS.md`、本文件；若推进 `v2.4.1` 发布则加读 `CONTRIBUTING.md`，若推进原生延迟加载则加读 `docs/product-specs/deferred-tool-loading-investigation.md`。
2. 第一步动作：确认工作树内本轮交接文档改动是否提交到本地 `main`，随后按用户决策选择「升版发布 `v2.4.1` 并推送」或「立项原生 `deferLoading` 双轨设计」。
