# dsh-tool-governance

DeepSeek Harness（DSH）工具定义治理插件：按 Agent Preset 提供作用域隔离、环境工具扫描、Web 设置页可视化管理与 opt-in 渐进式披露，在保护 Prompt Cache 的前提下降低每轮工具定义上下文开销，同时覆盖 **native** 与 **PTC** 两种工具模式。

## 核心特性

- **按 Preset 作用域隔离**：
  - **直通（`passthrough`）**：默认零干预，不裁剪工具、不注入加载器。
  - **按需治理（`governance`）**：为每个工具/簇配置「常驻 / 按需披露 / 彻底屏蔽」三态；按需工具初始折叠，会话内通过 `tg_load_tools` 按需解锁且只增不减，避免反复增删工具集破坏 Prompt Cache。
  - **仅保留预设自带（`preset-only`）**：仅保留当前预设自带工具及 `keep` / `keepPrefixes` 白名单，屏蔽其余全局工具且不注入加载器（适合 `minimal` 等极简预设）。
- **native 与 PTC 双模式统一覆盖**：底层通过 `agent.ctx.tools.restrict({ deny })` 统一裁剪——native 模式收缩 `request/header.tools` 数组，PTC 模式收缩 `run_code` 可见的程序绑定与 `tools:sdk` 声明段。
- **环境工具盘点与 Web UI 设置面板**：
  - 首次使用提供可跳过的 3 步初始化向导（环境盘点 → 按 Preset 保守推荐 → 一键生效）。
  - 自动识别 `run_code`、`agent.ctx` 豁免项、上游自管项（如内置按需工具）、失效配置项，并在「策略配置 / 数据统计」双视图下实时展示字符占用、命中率与预计净节省。
- **静态分簇目录与增强型装载器（`tg_load_tools`）**：
  - 按内置簇生成精简静态目录与场景导语，会话内冻结不改写前缀；支持在面板按簇编辑摘要与导语，或调用已配置模型按挡位（紧凑 / 标准 / 详细）分批联合起草。
  - `tg_load_tools` 支持按名称（单批 ≤20 项）或按簇（整簇展开豁免上限）解锁、部分成功与相似名纠错建议；首次解锁某工具组时随回执带回被撤回的 `tool:*` 静态指南原文，且同一会话不重复投递。
- **子代理范围控制与会话恢复**：
  - `governance` 支持按 Preset 配置两档子代理范围：`fork-only`（默认，仅覆盖分叉子代理以保护前缀缓存）或 `all`（覆盖全部子代理）。
  - 会话恢复与分支时自动还原已装载工具（native 读请求头，PTC 联合重放 `tool/call` 与 `tool/ptc-dispatch`，异常时平滑降级）。

## 环境要求

- Node.js `>= 22.15.0`
- DeepSeek Harness `>= 0.2.3-alpha.3 < 0.3.0`

## 快速开始

```bash
# 在已检出的仓库根目录执行（未检出时先从发布页获取仓库地址）
cd dsh-tool-governance

# 以 link 方式安装到目标 profile（例如 web）
dsh plugin --profile web add link:$(pwd)

# 验证插件已进入组合配置（输出应包含 id: tool-governance）
dsh --profile web --dump-config
```

安装后**重启对应 DSH 实例**，打开设置页 →「工具治理」即可通过初始化向导完成首次配置。完整的验证与卸载回退步骤见 [docs/install-and-rollback.md](docs/install-and-rollback.md)。

## 配置文件说明

配置文件存放在目标 profile 目录 `~/.dsh/profiles/<profile>/` 下，除状态文件外均为标准 JSON（`schemaVersion: 1`），损坏时自动降级零干预且不覆写原文件：

| 文件 | 用途 |
| --- | --- |
| `tool-governance.json` | 各 Preset 的治理模式、工具三态、白名单与子代理范围策略（保存前自动留 `.bak`） |
| `tool-governance-summaries.json` | 可选的本地目录摘要与分簇导语覆盖表（新会话生效，会话内冻结） |
| `tool-governance-draft.json` | 可选的摘要起草模型与长度挡位偏好 |
| `tool-governance-state.json` | 会话恢复兜底状态文件（事件日志不可读时回退使用，最多保留 200 个主会话） |

文件不存在时插件默认全员 `passthrough` 零干预；运行期删除 `tool-governance.json` 会自动回到未初始化状态。

## 开发与测试

本插件无独立 `node_modules` 运行时依赖，使用 Node.js 内置测试运行器：

```bash
# 运行全部单元与集成测试（228 条）
npm test

# 测量最近一次 DSH 会话的工具定义体积与首轮占用
npm run measure -- --latest
```

## 文档与交互原型

- [AGENTS.md](AGENTS.md)：项目边界、长期工程禁区、实测命令与按任务读取路由
- [docs/spec.md](docs/spec.md)：v1.0.0 产品与技术规格说明书（含 A01–A12 验收条件与测试索引）
- [docs/design.md](docs/design.md)：架构分层、native/PTC 双模式裁剪、Prompt Cache 保护、`tg_load_tools` 协议契约、会话恢复与排障指引
- [docs/install-and-rollback.md](docs/install-and-rollback.md)：安装、隔离试装验证与完整回退步骤
- [docs/ui-demo/settings-panel-demo.html](docs/ui-demo/settings-panel-demo.html)：单文件可交互设置面板原型（零外链，浏览器直接打开即可预览策略配置、按簇目录摘要、数据统计与初始化向导，支持浅深主题切换）
- [docs/exec-plans/completed/feature_list.json](docs/exec-plans/completed/feature_list.json)：v1.0.0 归档功能验收清单（F01–F12 全部通过）
- [docs/handoffs/2026-12-05-v1.0.0-public-release.md](docs/handoffs/2026-12-05-v1.0.0-public-release.md)：v1.0.0 发布基线 + 独立审核报告 v2.0 修正交接记录

## 目录结构

```text
.
├── AGENTS.md                                      # 项目协作入口与工程禁区
├── cordis.patch.yml                               # DSH bundle 挂载补丁
├── docs/
│   ├── design.md                                  # 架构与机制设计文档
│   ├── spec.md                                    # 产品与技术规格说明书
│   ├── install-and-rollback.md                    # 安装、验证与回退指南
│   ├── exec-plans/completed/feature_list.json     # v1.0.0 归档功能清单
│   ├── handoffs/2026-12-05-v1.0.0-public-release.md # 发布与审核修正交接记录
│   └── ui-demo/settings-panel-demo.html           # 单文件可交互设置面板原型
├── scripts/
│   └── measure-usage.mjs                          # 真实会话工具占用测量脚本
├── src/
│   ├── index.js                                   # Host 端 Cordis 插件与 HTTP API
│   ├── client.js                                  # Web 设置页客户端（零构建 React 模块）
│   ├── core/                                      # 策略计算、分簇、摘要、装载器、会话重放与扫描
│   └── data/summaries.json                        # 内置出厂工具摘要表
└── tests/                                         # 单元、集成与客户端渲染测试
```

## License

[MIT](LICENSE)
