# Handoff · 2026-12-17 · 工具列表单行摘要、文档口径同步并发布 v2.6.0

> 当前状态：已完成文档同步、独立 Review 闭环（0 高 / 0 中）、隔离试装与 `v2.6.0` 发布（提交 `80f2ddd`，`v2.6.0` tag 与 `.tgz` 资产已生成）。

## 1. 本轮实际完成

- **工具列表单行摘要（承接上一轮未提交工作树）**：策略配置「工具列表」与「仅自带工具」子视图在工具名下方渲染单行摘要，优先级为「已保存目录覆盖（`/state` 的 `summaries.entries`）→ 出厂摘要 `row.summary` → 原描述空白归一后截断至 90 码点」；悬停或键盘聚焦时由 `body` 级浮窗显示完整摘要，原描述与摘要不同时追加原描述（截断 240 码点），覆盖摘要以「自定义摘要：」前缀标注；浮窗最大宽 320px、`white-space: pre-line`；搜索同时匹配覆盖后摘要、出厂摘要与原描述回退。涉及 `src/client.js`（`toolListSummary()` / `toolDescriptionTip()`、三处渲染与搜索、CSS 焦点环）与 `src/index.js`（完整 `snapshot()` 返回 `summaries.entries`）。
- **文档口径同步**：`docs/spec.md` 将 `governance` 三态补全为四态并补充「仅自带工具视图」「工具列表摘要行」条款、A02 与测试索引；`docs/design.md` 同步四态、`tool-governance-draft.json` 默认语言改回 `en`、摘要解析与 `/state` 说明；`docs/product-specs/v2.5-draft-language-option.md` 默认语言改为 `en` 并将「参数级描述精简」标记为已实测评估关闭；`src/client.js` 将「没有可调的三态」提示改为「没有可调的工具状态」并补 `.dsh-tg-tool-desc:focus-visible`。
- **升版文档**：`package.json` 升至 `2.6.0`；新增 `CHANGELOG.md` `v2.6.0` 段；`README.md` / `README.en.md` 更新工具列表摘要说明与安装版本号；`docs/install-and-rollback.md`、`AGENTS.md` 同步 `v2.6.0` 命令与最新进展；`AGENTS.md` 唯一交接指针指向本文件；上一份交接顶部追加接棒横幅。独立 Review 后补充：搜索同时匹配原描述、修正规格中「没有可调的工具状态」提示位置、补全 v2.5 语言规格旧口径与排障表三徽标、为 `/state` 的 `summaries.entries` 与出厂摘要/原描述搜索补测试。
- **基线 commit**：`3a67aa0`（`v2.5.6`）；上一轮工作树改动与本轮文档/版本改动合并提交。

## 2. 已确认决定与文档指针

- 摘要行定位为可聚焦提示触发器，经 `tabIndex=0` 与 `focus-visible` 焦点环进入 Tab 序列，不属于「静态指标文本」；见 `docs/spec.md` §2.5「工具列表摘要行」。
- 未初始化轻量快照不返回 `summaries.entries`（此时列表无工具行，无需覆盖）；见 `docs/design.md` 附录 `/state` 行。
- 参数级描述精简维持 2026-12-09 用户确认的「实测评估关闭、不立项」；见 `docs/handoffs/2026-12-09-v2.5-draft-language-option.md` 与 `docs/product-specs/v2.5-draft-language-option.md` §1.3。

## 3. 实测验证结果

- `npm test`：通过，`tests 390 / pass 390 / fail 0`。
- `npm run check:counts`：通过（`tests=390 dict=641+27=668 mismatches=0`）。
- 独立只读 Review（零历史只读 Subagent，基线 `3a67aa0`）：第一轮 0 高 / 2 中 / 5 低，已全部核验并处理——搜索补匹配原描述、规格提示位置与文案修正、v2.5 语言规格全量旧口径收口与空白归一搜索、`docs/design.md` 修订记录文件名修正、v2.5 语言规格旧口径（控制面固定英文/枚举顺序/默认 en）修正、排障表补「保护」徽标、补 `/state` `summaries.entries` 断言与搜索回归测试；发布状态改为待发布。
- 隔离安装实测：本地 `npm pack` 生成 `dsh-tool-governance-2.6.0.tgz`，在 `.tmp/release-verify-v2.6.0/dsh-home` 隔离 `DSH_HOME` 中 `dsh plugin --profile tgverify add` 退出码 0、`--dump-config` 出现 `id: tool-governance`、`remove` 退出码 0 且卸载后计数为 0；临时目录已清理。发布后从 GitHub Release URL 再次在隔离 `DSH_HOME` 安装，`add` 退出码 0、`--dump-config` 命中 `id: tool-governance`。

## 4. 未验证项、已知限制与卡点

- 工具列表摘要行与浮窗仅做组件级渲染测试，尚未在真实 DSH Web 设置页核对 320px 浮层、`pre-line` 换行与 440px 窄屏断点；键盘焦点环仅做源码/样式断言，未在真实浏览器实测。
- 未初始化快照不返回 `summaries.entries`，依赖面板在未初始化状态不渲染工具列表。
- 摘要草稿仍仅存在内存、刷新丢失为既定设计。

## 5. 待确认问题

- 无。

## 6. 下一步（新会话从这里开始）

1. 先读：`AGENTS.md`、`docs/spec.md` §2.5、本文件。
2. 第一步动作：本轮已收口，无待办；如继续迭代，从 `AGENTS.md` 与本文件读取当前状态。
