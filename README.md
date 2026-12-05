# dsh-tool-governance

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![release](https://github.com/vviLab/dsh-tool-governance/actions/workflows/release.yml/badge.svg)](https://github.com/vviLab/dsh-tool-governance/actions/workflows/release.yml)
![node](https://img.shields.io/badge/node-%3E%3D22.15.0-brightgreen)
![dsh](https://img.shields.io/badge/dsh-%3E%3D0.2.3--alpha.3%20%3C0.3.0-blue)

DeepSeek Harness（DSH）的工具定义治理插件。它按 Agent Preset 隔离配置，把低频工具折叠成一份静态目录、按需解锁，在不破坏 Prompt Cache 前缀的前提下降低首轮上下文占用。

适用于插件与 MCP 服务装得多、工具定义长期占据上下文，且希望不同 Preset 采用不同工具可见性策略的 DSH 用户。

## 目录

- [快速开始](#快速开始)
- [它解决什么问题](#它解决什么问题)
- [功能特性](#功能特性)
- [安装](#安装)
- [使用](#使用)
- [配置与运行期文件](#配置与运行期文件)
- [开发](#开发)
- [版本发布](#版本发布)
- [文档](#文档)
- [贡献与反馈](#贡献与反馈)
- [已知限制](#已知限制)
- [License](#license)

## 快速开始

```bash
# 1. 下载并安装指定版本的 Release 产物（最新版本号见 Releases 页面）
gh release download vX.Y.Z --repo vviLab/dsh-tool-governance --pattern '*.tgz'
dsh plugin --profile web add ./dsh-tool-governance-X.Y.Z.tgz

# 2. 确认插件已进入组合配置（输出中应包含 id: tool-governance）
dsh --profile web --dump-config
```

重启对应 DSH 实例，打开 **设置 → 工具治理**，按 3 步向导确认推荐策略后保存。保存前插件零干预，不会改动任何工具。

其他安装方式（GitHub 源码、本地 `link:`）见 [安装](#安装)。

## 它解决什么问题

DSH 中安装的插件与 MCP 服务越多，每轮请求携带的工具定义就越多：完整参数 schema 与使用说明会原封不动进入上下文。PDF 解析、定时调度、Worktree、后台任务这类工具多数时候用不到，却持续占用首轮输入与上下文空间；极简 Preset（如 `minimal`）默认也会继承全部全局工具。

按每轮意图动态增删工具或改写系统提示可以省上下文，但会频繁改变系统提示前缀，打穿 Prompt Cache。`dsh-tool-governance` 换了一种做法：不修改 DSH 上游源码、不引入运行时依赖，在会话创建时冻结一份静态工具目录，低频工具只保留名称与一句话摘要，需要时再解锁完整定义。

### 实测数据

本机 `web` profile（native 模式）下，用内置 `npm run measure` 对真实历史会话的首轮请求测量：

| 指标 | 治理前（基线会话） | 开启治理后（实测会话） | 变化 |
| --- | --- | --- | --- |
| 首轮声明工具数 | 60 个 | 25 个（含 `tg_load_tools`） | -35 个 |
| 工具定义体积 | 60,529 字符 | 19,327 字符 | -68.1% |
| 静态目录体积 | 0 字符 | 3,269 字符 | +3,269 字符 |
| **工具上下文净占用** | **60,529 字符** | **22,596 字符** | **净省 37,933 字符（62.7%）** |
| 首轮总输入 / 缓存命中 | 28,010 / 0 tokens | 7,249 + 10,240 缓存 tokens | 非缓存输入下降 |

数据取自本机真实会话（`session-f5bb555c`、`session-edf3c297`）的首轮请求，不含后续轮次的自然增长。工具更多时收益更大：未治理环境下声明工具数曾达 131 个、定义体积 150,006 字符。

## 功能特性

### 三种治理模式，按 Preset 独立配置

| 模式 | 行为 |
| --- | --- |
| 直通（`passthrough`） | 不干预，保留该 Preset 原有的全部工具 |
| 治理（`governance`） | 工具分常驻 / 按需 / 禁用三态；按需工具折叠进静态目录，解锁后同一会话内只增不减 |
| 仅保留预设自带（`preset-only`） | 只保留该 Preset 自带工具与白名单，其余扩展工具一律禁用 |

### 其他特性

- **Prompt Cache 友好**：静态目录在会话创建时冻结；被折叠工具的静态提示段在初始阶段撤回，首次解锁时随工具回执一次性带回使用规范。
- **native 与 PTC 双模式**：同时覆盖工具数组（native）与只暴露 `run_code`、其余工具经生成的 TypeScript SDK 声明（PTC）两种模式。
- **默认零干预**：安装后在保存策略前不扫描、不裁剪、不注册 `tg_load_tools`；配置文件损坏时降级直通且不覆写原文件；运行中配置被改坏、失去读权限或版本过新时，保持已生效策略不放开。
- **零依赖、零构建**：不引入独立 `node_modules`，不改 DSH 上游源码。
- **设置页**：3 步初始化向导、草稿实时预览与字符占用估算、按 Preset 的净节省统计。

## 安装

### 环境要求

- Node.js `>= 22.15.0`
- DeepSeek Harness `>= 0.2.3-alpha.3 < 0.3.0`

### 三种安装方式

| 方式 | 适用场景 | 需要本地 clone | 需要 pnpm 构建授权 |
| --- | --- | --- | --- |
| Release 产物（推荐） | 日常使用，锁定版本 | 否 | 否 |
| GitHub 源码 | 需要锁定 commit | 否 | 一般不需要（无 `prepare` 脚本） |
| 本地 `link:` | 开发、二次开发、隔离试装 | 是 | 否 |

**Release 产物**

```bash
gh release download vX.Y.Z --repo vviLab/dsh-tool-governance --pattern '*.tgz'
dsh plugin --profile web add ./dsh-tool-governance-X.Y.Z.tgz
```

**GitHub 源码**

```bash
# 锁定 commit，避免后续推送改变实际运行的内容
dsh plugin --profile web add github:vviLab/dsh-tool-governance#<commit-sha>
```

`<commit-sha>` 可在 Releases 页面对应版本的 commit 链接中复制。本插件没有 `prepare` 构建脚本；若 pnpm 仍提示构建授权，把 `dsh-tool-governance` 加入该 profile 的 `pnpm-workspace.yaml` 的 `allowBuilds`，再重新执行 `add`。

**本地 checkout + link**

```bash
git clone https://github.com/vviLab/dsh-tool-governance.git
cd dsh-tool-governance
dsh plugin --profile web add link:$(pwd)
```

### 验证与启用

```bash
dsh --profile web --dump-config   # 输出中应包含 id: tool-governance
```

重启对应 DSH 实例后，设置页出现 **工具治理** 入口。

### 升级与卸载

```bash
# 升级：重新 add 新版本产物或新的 github: spec，同名依赖会被更新
dsh plugin --profile web add ./dsh-tool-governance-X.Y.Z.tgz

# 卸载：同时移除依赖与对应配置层
dsh plugin --profile web remove dsh-tool-governance
```

隔离环境试装与完整回退步骤见 [docs/install-and-rollback.md](docs/install-and-rollback.md)。

## 使用

所有配置都在 **设置 → 工具治理** 中完成，不需要手改 JSON。

1. **初始化向导**：首次进入会盘点当前环境的工具与历史调用频率，按 Preset 给出保守推荐；可确认生效，也可跳过（所有 Preset 保持直通）。
2. **策略配置**：选定 Preset 后切换模式（直通 / 治理），在工具列表中设置常驻、按需、禁用三态，或按簇批量调整；「目录摘要」子页可预览并修改按需工具目录的摘要与场景导语。
3. **数据统计**：横向对比各 Preset 的模式、字符占用与净节省（已扣除静态目录开销），单个 Preset 可看分簇占比与 Top 10 大工具。

改动先在页面内实时计算字符占用与预计净节省，确认后写盘，可随时放弃。子代理范围默认含分叉子代理（保护前缀缓存，独立子代理不受限），可切换为含全部子代理。

## 配置与运行期文件

设置页的所有操作落盘到 `~/.dsh/profiles/<profile>/` 下的四个文件（除状态文件外均为 `schemaVersion: 1` 的 JSON）。文件不存在时默认全员直通；删除 `tool-governance.json` 即回到未初始化状态。

| 文件 | 作用与生效时机 |
| --- | --- |
| `tool-governance.json` | 各 Preset 的治理模式、工具三态、白名单与子代理范围；写入前自动备份为 `.bak` |
| `tool-governance-summaries.json` | 本地工具摘要与分簇导语覆盖表；仅对新会话生效，运行中会话保持冻结 |
| `tool-governance-draft.json` | AI 起草摘要时选用的模型与长度挡位（紧凑 / 标准 / 详细）偏好 |
| `tool-governance-state.json` | 会话恢复的兜底状态缓存；仅在事件日志不可读时回退使用（最多 200 个主会话） |

## 开发

本插件零构建、零外部运行时依赖，基于 Node.js 原生测试运行器：

```bash
# 全部单元、集成与客户端渲染测试（241 条）
npm test

# 测量最近一次 DSH 会话的工具定义字符数、目录体积与首轮 token 占用
npm run measure -- --latest
```

目录结构：

```text
.
├── AGENTS.md                    # 协作入口、项目边界与工程禁区
├── cordis.patch.yml             # DSH bundle 挂载补丁
├── scripts/measure-usage.mjs    # 真实会话工具占用测量脚本
├── src/
│   ├── index.js                 # Host 端 Cordis 插件与 HTTP API
│   ├── client.js                # Web 设置页客户端（零构建 React 模块）
│   ├── core/                    # 策略计算、分簇、摘要、装载器、会话重放与扫描
│   └── data/summaries.json      # 内置出厂工具摘要表
├── tests/                       # 单元、集成与客户端渲染测试
└── docs/                        # 设计文档、规格、原型与交付记录
```

## 版本发布

推送 `main` 且 `package.json` 的 `version` 高于最新 Release 时，[release 工作流](.github/workflows/release.yml) 会依次执行 `npm test`、`npm pack`，创建带自动生成说明的 GitHub Release 与 `v<version>` 标签，并附上 `dsh-tool-governance-<version>.tgz`。版本号未变化时跳过；低于最新 Release 时报错中止。

发布步骤：修改 `package.json` 的 `version` → 提交并推送到 `main`。

## 文档

- [docs/design.md](docs/design.md)：分层架构、native / PTC 双模式裁剪、Prompt Cache 保护与排障指引
- [docs/spec.md](docs/spec.md)：v1.0.0 产品与技术规格说明书（含 A01–A12 验收条件）
- [docs/install-and-rollback.md](docs/install-and-rollback.md)：隔离试装验证与完整卸载回退步骤
- [docs/ui-demo/settings-panel-demo.html](docs/ui-demo/settings-panel-demo.html)：单文件可交互设置面板原型（浏览器直接打开，支持浅深主题切换）
- [AGENTS.md](AGENTS.md)：项目边界、长期工程禁区与实测命令路由
- [docs/exec-plans/completed/feature_list.json](docs/exec-plans/completed/feature_list.json)：v1.0.0 归档功能验收清单（F01–F12）
- [docs/handoffs/](docs/handoffs/)：跨会话交接记录

## 贡献与反馈

- 问题与需求：[Issues](https://github.com/vviLab/dsh-tool-governance/issues)
- 改动请走 Pull Request；提交前运行 `npm test`，并保持零运行时依赖与零构建约定。
- 涉及插件加载与工具裁剪的改动，请先读 [AGENTS.md](AGENTS.md) 的「长期规则与禁区」。

## 已知限制

- PTC Preset 不支持「仅保留预设自带」模式：PTC 无法枚举 Preset 自带的程序绑定，界面禁止选择该模式；策略文件被手写为该模式时，运行期降级为不裁剪并在状态页告警。
- 宿主事件读接口 `snapshotEvents()` / `ownEvents()` 已标记 deprecated；上游移除后，PTC 子代理的装载恢复将退化为「native 请求头 + 状态文件」。
- MCP 工具的静态提示段映射为 best-effort；工具名被宿主规范化或截断时可能漏撤回。

## License

[MIT](LICENSE)
