# 贡献指南

本文件面向维护者与贡献者，记录本地开发、安装补充说明、运行期配置文件与发布流程。面向使用者的安装与使用说明见 [README.md](README.md)。

## 开发

本插件零构建、零外部运行时依赖，基于 Node.js 原生测试运行器：

```bash
# 全部单元、集成与客户端渲染测试（当前 446 条，数量随修复增长，以实际输出为准）
npm test

# 校验文档里的测试条数与字典规模是否与实测一致（升版前必跑）
npm run check:counts

# 测量最近一次 DSH 会话的工具定义字符数、目录体积与首轮 token 占用
npm run measure -- --latest
```

## 目录结构

```text
.
├── AGENTS.md                    # 协作入口、项目边界与工程禁区
├── cordis.patch.yml             # DSH bundle 挂载补丁（含独立起草设置行）
├── icon.svg                     # 插件图标（供 DSH 插件管理与设置页展示）
├── locale/                      # 插件元信息中英双语包（en.json / zh.json）
├── scripts/
│   ├── measure-usage.mjs        # 真实会话工具占用测量脚本（随包发布）
│   ├── check-doc-counts.mjs     # 文档测试条数与客户端字典规模一致性检查（仅仓库内）
│   └── extract-release-notes.mjs # Release Notes 截取与回退脚本（仅仓库内）
├── src/
│   ├── index.js                 # Host 端 Cordis 插件入口与生命周期编排
│   ├── aux-slot.js              # DSH 0.4 起草任务独立设置行（./aux-slot）
│   ├── client.js                # Web 设置页客户端（零构建 React 模块）
│   ├── runtime/                 # Host 运行时内部模块（agent-governor / http-api / snapshot / drafting / file-tx / host-tools）
│   ├── core/                    # 纯函数核心层（fs-store / config / policy / clusters / summaries / slim / draft / aux-model / preset-capabilities / loader-tool / sessions / scan / tool-sources）
│   └── data/                    # 内置出厂工具摘要表（summaries.json）与预设能力表（preset-capabilities.json）
├── tests/                       # 单元、集成与客户端渲染测试（19 个测试文件）
└── docs/                        # 设计文档、规格、原型与交付记录
```

## 安装补充说明

- 面向使用者的安装文档（[README.md](README.md) 与 [docs/install-and-rollback.md](docs/install-and-rollback.md)）统一**只使用 `dsh` 命令**（直接通过 Release `.tgz` URL 或 `github:` 标签安装），不引入 `gh` CLI 依赖，并直接写入当前最新正式版版本号。
- 如需锁定到特定提交而非发布标签，可将 `github:vviLab/dsh-tool-governance#vX.Y.Z` 中的 `#vX.Y.Z` 替换为 `#<commit-sha>`（`<commit-sha>` 可在 Releases 页面对应版本的 commit 链接中复制）。
- 本插件没有 `prepare` 构建脚本；若 pnpm 仍提示构建授权，把 `dsh-tool-governance` 加入该 profile 的 `pnpm-workspace.yaml` 的 `allowBuilds`，再重新执行 `add`。
- 本地开发与隔离试装使用 `link:`：

  ```bash
  git clone https://github.com/vviLab/dsh-tool-governance.git
  cd dsh-tool-governance
  dsh plugin --profile <profile> add link:$(pwd)
  ```

  隔离 `DSH_HOME` 试装与完整回退步骤见 [docs/install-and-rollback.md](docs/install-and-rollback.md)。

## 配置与运行期文件

设置页的所有操作落盘到 `~/.dsh/profiles/<profile>/` 下的五个文件（除状态文件外均为 `schemaVersion: 1` 的 JSON）。文件不存在时默认全员直通；删除 `tool-governance.json` 即回到未初始化状态。

| 文件 | 作用与生效时机 |
| --- | --- |
| `tool-governance.json` | 各 Preset 的治理模式、工具四态（`resident` / `slim` / `deferred` / `disabled`）、白名单与子代理范围；写入前自动备份为 `.bak` |
| `tool-governance-summaries.json` | 本地按需目录摘要与分簇导语覆盖表；仅对新会话生效，运行中会话保持冻结 |
| `tool-governance-slim.json` | 本地精简常驻工具顶层描述覆盖表、可调上限 `maxLength`（默认 400）与原文 SHA-256 指纹；仅对新会话生效，原文变更自动回退原版 |
| `tool-governance-draft.json` | AI 起草摘要与精简描述时选用的模型路线、摘要长度挡位（紧凑 / 标准 / 详细）与生成语言（跟随原文 / English / 中文）偏好 |
| `tool-governance-state.json` | 会话恢复的兜底状态缓存；仅在事件日志不可读时回退使用（最多 200 个主会话） |

## 提交约定

- 提交前运行 `npm test`，必须全绿。
- 保持零运行时依赖与零构建约定：不向 `src/` 引入独立 `node_modules`，`src/client.js` 不输出未包装的原生 ESM。
- 涉及插件加载与工具裁剪的改动，先读 [AGENTS.md](AGENTS.md) 的「长期规则与禁区」。
- 提交信息沿用本仓库既有风格：Conventional Commits 前缀（`fix:` / `feat:` / `docs:` / `chore:`）加中文摘要。

## 发布流程

发布由 [.github/workflows/release.yml](.github/workflows/release.yml) 自动完成，不需要手动创建 Release。

| 条件 | 行为 |
| --- | --- |
| 推送 `main` 且 `package.json` 的 `version` 高于最新 Release | 依次执行 `npm test`、`npm pack`，从 [CHANGELOG.md](CHANGELOG.md) 截取对应版本段落作为 Release 正文（缺失时自动回退按 commit 汇总）并附上 `Full Changelog` 链接，创建 Release 与 `v<version>` 标签，附上 `dsh-tool-governance-<version>.tgz` |
| 版本号与最新 Release 相同 | 跳过发布（`npm test` 仍会执行） |
| 版本号低于最新 Release | 以 `::error::` 中止，工作流失败 |
| 仓库尚无 Release | 直接发布 |

发布步骤（升版提交前须同批完成以下检查项）：

1. 修改 `package.json` 的 `version`（例如升至 `X.Y.Z`）。
2. **更新 [CHANGELOG.md](CHANGELOG.md)**：在顶部新增 `## [vX.Y.Z] - YYYY-MM-DD` 节，用面向使用者的通俗语言写清本版本新增、修复与优化项（自动发布工作流会直接截取此节作为 GitHub Release 正文；即使漏写也会自动回退按 commit 汇总，不会阻断发版）。
3. **同步更新文档中的最新正式版命令**：将 [README.md](README.md) / [README.en.md](README.en.md)（快速开始、安装、升级）、[docs/install-and-rollback.md](docs/install-and-rollback.md)（2.1 / 2.2 安装命令）与 [AGENTS.md](AGENTS.md)（常用命令）中的版本号统一更新为 `vX.Y.Z` / `X.Y.Z`；版本号同时出现在 Release URL 的路径段与 `.tgz` 文件名中，替换后须逐项核对两处一致；安装命令只使用 `dsh` 命令（Release `.tgz` URL 或 `github:` 标签），不引入 `gh` CLI。因为 `README.md` 与 `README.en.md` 会随 `npm pack` 打入 Release 产物，必须在推送升版提交前同步完成。
4. **核查 `README.md` 面向非技术用户的可读性**：若本版本新增或调整了用户可见能力，更新 `README.md` 时须使用非技术出身用户能够理解的通俗语言（讲清价值、操作步骤与限制，避免堆砌内部工程术语，同时保持事实与实测数据准确）；维护者向与内部实现细节写入 `CONTRIBUTING.md` 或 `docs/`。
5. 本地运行 `npm test` 与 `npm run check:counts` 确认全绿、文档计数无差异后，提交并推送到 `main`，由自动工作流创建 `vX.Y.Z` Release 并附上 `.tgz` 产物。

补充说明：

- 工作流不执行 `npm ci`：本项目零依赖且无 lockfile。
- 工作流拆分为只读验证作业 `verify`（`pull_request` 与 `push` 均执行 `npm test`、`npm run check:counts`、文档版本号一致性与 `npm pack --dry-run`，权限 `contents: read`）与发布作业 `release`（仅 `push` 到 `main` 时以 `contents: write` 执行，完整 SemVer 含 prerelease 比较），并用 `concurrency` 避免并发发布。
- 打包内容以 `package.json` 的 `files` / `exports` 为准（仅附带 `scripts/measure-usage.mjs`，不含内部检查与发布脚本），Release 资产即 `npm pack` 产物。
