# Handoff · 2026-12-06 · 自动 Release 与安装文档更新

> 当前状态：新增 `.github/workflows/release.yml`（推送 `main` 且 `package.json` 版本高于最新 Release 时自动跑测试、打包并创建 Release）；`.gitignore` 补齐兜底忽略项；`README.md` 全文重写（快速开始、三种安装方式、贡献与反馈、已知限制）；`docs/install-and-rollback.md` 与 `AGENTS.md` 同步。`npm test` **241 / 241 通过**；Release 产物与 `github:` 两种安装已在隔离 `DSH_HOME` 实测（见 §6）。本轮变更已提交并推送至 `main`（见 §5）。

## 1. 触发与范围

- 输入：用户要求「push 到 GitHub 时自动添加 Release」并同步更新 README 安装与启用命令；随后要求补齐项目文档与交接记录。
- 范围：`.gitignore`、`.github/workflows/release.yml`（新增）、`README.md`、`docs/install-and-rollback.md`、`AGENTS.md`、本交接记录；未改动 `src/`、`tests/`、`package.json`。
- 用户确认的决策：发布触发为「推送 `main` 且 `package.json` 的 `version` 高于最新 Release」；Release 内容为「自动生成说明 + 附带 `npm pack` 产出的 `.tgz`」；发布前以 `npm test` 为门禁。

## 2. 变更清单

### 2.1 `.gitignore`（18 行 → 33 行）

| 新增 | 理由 |
| --- | --- |
| `.npmrc` | 本地 registry 配置可能含 token |
| `*.tgz`、`*.tar.gz` | `npm pack` 产物会落在仓库根 |
| `/tool-governance.json`、`/tool-governance-state.json`、`/tool-governance-draft.json`、`/tool-governance-summaries.json`、`*.bak` | 运行时策略与状态文件兜底；锚定仓库根，避免误伤 `docs/` 下示例配置与 `src/data/summaries.json` |

### 2.2 `.github/workflows/release.yml`（新增）

- 触发：`push` 到 `main`；`permissions: contents: write`；`concurrency: release-main`。
- 步骤：检出 → Node.js 22 → `npm test` 门禁 → 版本判断 → `npm pack` → `gh release create v<version> <tarball> --target $GITHUB_SHA --generate-notes`。
- 版本判断：读取 `package.json` 的 `version` 与 `releases/latest` 的 tag；更高 → 发布、相同 → 跳过、更低 → `::error::` 中止、仓库无 Release → 直接发布。
- 未执行 `npm ci`：本项目零依赖且无 lockfile。

### 2.3 `README.md`

- 全文重排为「快速开始 → 它解决什么问题 → 功能特性 → 安装 → 使用 → 文档 → 贡献与反馈 → 已知限制 → License」，标题层级压到 3 级，新增 9 条目录与 4 枚徽章（License / release 工作流 / Node / DSH）。
- 维护者向内容不放在 README：「版本发布」、「开发」（本地命令与目录结构树）与「配置与运行期文件」（四个落盘文件表）移入新建的 `CONTRIBUTING.md`；README 安装一节只留 Release 产物与 `github:` 两种方式，本地 `link:`、锁定 commit 的取值方法与 pnpm `allowBuilds` 处理一并移入 `CONTRIBUTING.md`；发布规则以 `.github/workflows/release.yml` 与本交接记录为准。
- 「三种治理模式」表格补「适用范围」列并加一句说明：每个 Preset 各选其一、未配置默认直通，且并非所有 Preset 都能选全部三种（`preset-only` 仅 native Preset 可用）。
- 安装由单一 `link:` 方式改为三种：Release 产物（推荐）、`github:` 源码（锁 commit）、本地 checkout + `link:`（开发）；版本号统一占位为 `vX.Y.Z`，避免升版即过期。
- 语气收敛：删除营销化表述（「零风险接入」「所见即所得」「尴尬问题」「得不偿失」等），「零风险接入」改为可核验的「默认零干预」；三种模式补中英对照（`passthrough` / `governance` / `preset-only`），PTC 首现给出功能性解释。
- 删除与数据表重复的 mermaid `xychart-beta`；新增「贡献与反馈」与「已知限制」（PTC 预设不支持 `preset-only`、宿主 `snapshotEvents()` / `ownEvents()` 已 deprecated、MCP 静态段映射为 best-effort）。
- 语法依据 DSH 安装目录下的官方文档 `docs/user/develop/basic/publish.zh.md`（非本仓库文件；`github:owner/repo#<sha>`、`add ./x.tgz`），并经 `dsh plugin --help` 确认 `dsh plugin --profile <name> <args>` 原样转发 pnpm；两种安装已于本轮实测（见 §6）。

### 2.4 `docs/install-and-rollback.md`

- 安装方式同步为三种；隔离试装（`tgclean` profile）与卸载回退仍使用 `link:` / `remove`。

### 2.5 `AGENTS.md`

- 档位状态行改为反映本轮未提交变更；「按任务先读什么」新增「安装方式」与「自动 Release 规则」两行，最新交接记录指向本文件。
- 未把 Release 产物与 `github:` 安装命令写入「常用命令」：这两种安装已于本轮在隔离 `DSH_HOME` 实测（见 §6），但本轮未再改动 `AGENTS.md`。

## 3. 验证

- `npm test`：**241 / 241 通过，0 失败**。
- 工作流 YAML：ruby `psych` 解析通过；6 个 step、`permissions: contents: write`、`on.push.branches: [main]` 与预期一致。
- 版本比较逻辑：4 组用例实测（`v1.0.0 → 1.0.1` newer、`1.0.0 → 1.0.0` same、`v1.2.0 → 1.1.9` older、`v1.0.0 → 2.0.0` newer）。
- `npm pack --dry-run`：19 个文件，含 `src/`、`scripts/`、`cordis.patch.yml`、`locale/*.json`、`icon.svg`、`README.md`、`LICENSE`、`package.json`；`locale/*.json` 未声明 `meta.detail`，详情页回退随包 README，tarball 自洽。
- `git check-ignore`：新增 9 项忽略全部生效；`src/data/summaries.json`、`icon.svg`、`locale/*.json`、交接记录等仍可入库；`git ls-files -ci --exclude-standard` 为空，无已跟踪文件被误伤。

## 4. 未验证项与已知限制

- 工作流此前**未在 GitHub 上实跑**（本地无法执行 Actions）；本次推送 `main` 即首次触发，结果以 Actions 运行记录为准。
- 两种安装方式的实测在**隔离 `DSH_HOME` + 工作区内 pnpm store** 下完成（见 §6），未在日常 profile 上验证；日常 profile 的实际安装仍需按 `docs/install-and-rollback.md` 第 2 节自行执行。
- 本机直接执行 `npm pack` 会因 `~/.npm/_cacache` 含 root 属主文件报 `EPERM`（已用临时 cache 绕过完成验证，CI 不受影响）。

## 5. 提交与推送

- 用户于 2026-12-06 明确授权「解决未验证项后 commit and push」。
- 提交拆分为两个：`fix:` 独立审核第二轮修复（`src/`、`tests/`、`scripts/`、`package.json`、`docs/spec.md`、`docs/design.md`、`docs/exec-plans/completed/feature_list.json`、上一轮交接记录、`icon.svg`、`locale/*.json`）；`feat:` 自动 Release 工作流与文档（`.gitignore`、`.github/workflows/release.yml`、`README.md`、`AGENTS.md`、`docs/install-and-rollback.md`、两份交接记录）。
- 推送 `main` 前需注意：仓库当前**没有任何 Release**，而 `package.json` 的 `version` 为 `1.0.0`，按工作流「无 Release → 直接发布」规则，**首次推送即会创建 `v1.0.0` Release**。

## 6. 安装方式实测记录（2026-12-06）

环境：Node `v24.14.1`、npm `11.21.2`、pnpm `10.33.0`、DSH CLI `0.2.3-alpha.3`；`DSH_HOME` 指向工作区 `.tmp/tg-install-verify/dsh-home`，profile 为 `tgclean`（由 `dsh --profile tgclean --from-default-profile web --dump-config` 初始化）。

| 方式 | 命令 | `add` 退出码 | 构建授权 | `--dump-config` 命中 | `remove` 后命中 |
| --- | --- | --- | --- | --- | --- |
| Release 产物 | `dsh plugin --profile tgclean add ./dsh-tool-governance-1.0.0.tgz` | 0 | 未提示 | 3 | 0 |
| GitHub 源码 | `dsh plugin --profile tgclean add github:vviLab/dsh-tool-governance#8a71a033aaac3a8abf775754b77def41c388afe0` | 0 | 未提示（本包无 `prepare` 脚本） | 3 | 0 |

- 两种方式的 `dsh plugin --profile tgclean remove dsh-tool-governance` 均退出码 0，并把 `--dump-config` 中的 `tool-governance` 命中数清零。
- 环境注记：首轮实测因 pnpm 默认 store（`~/.pnpm-store/v10/projects/...`）在当前沙箱下创建符号链接报 `EPERM` 而失败；将 `npm_config_store_dir` 指向工作区内目录后两种方式均成功。该限制来自本机沙箱而非安装命令本身，CI 与普通用户环境不受影响。
- `github:` 方式验证的是已提交的 `8a71a03`，不含本轮工作区改动；tarball 方式验证的是本轮工作区的 `npm pack` 结果。
