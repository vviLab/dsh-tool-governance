# 安装、验证与回退指南

本文档记录 `dsh-tool-governance` 安装到 DeepSeek Harness（DSH）profile 的标准步骤、生效验证方式与完整回退路径。

## 1. 环境要求

- Node.js `>= 22.15.0`
- DeepSeek Harness `>= 0.2.3-alpha.3 < 0.5.0`
- 本插件零独立 `node_modules` 依赖、零构建，不修改 DSH 上游源码；支持 Release 产物、`github:` 源码与本地 `link:` 三种安装方式。

## 2. 安装步骤

目标 profile 为 `<profile>`（例如 `web`），三种方式任选其一。

### 2.1 从 Release 产物直接安装（推荐）

每次发布都会在 GitHub Releases 附上 `dsh-tool-governance-<version>.tgz`。`dsh plugin` 底层直接转发给 `pnpm`，支持通过 HTTPS 链接直装，无需安装 `gh` CLI，也无需手动下载压缩包或 clone：

```bash
# 1. 直接安装当前最新正式版（v3.4.0；后续新版本可从 Releases 页替换版本号）
dsh plugin --profile <profile> add https://github.com/vviLab/dsh-tool-governance/releases/download/v3.4.0/dsh-tool-governance-3.4.0.tgz

# 2. 确认插件条目已进入组合配置（输出中应包含 id: tool-governance 与 id: auxiliary-model-tool-governance-draft）
dsh --profile <profile> --dump-config
```

### 2.2 从 GitHub 标签或源码安装

```bash
# 按发布标签安装（当前最新 v3.4.0；如需锁定到具体提交，也可将 #v3.4.0 替换为 #<commit-sha>）
dsh plugin --profile <profile> add github:vviLab/dsh-tool-governance#v3.4.0
```

本插件没有 `prepare` 构建脚本，git 安装不需要构建产物；若 pnpm 仍提示构建授权，按提示把 `dsh-tool-governance` 加入该 profile 的 `pnpm-workspace.yaml` 的 `allowBuilds` 后重新执行 `add`。

> 2.1（HTTPS Release `.tgz` 直装）与 2.2（`github:` 标签/commit 安装）均已在隔离 `DSH_HOME`（流程同第 4 节）中实测：`add` 退出码 0、未触发 pnpm 构建授权提示、`--dump-config` 中出现 `id: tool-governance` 与 `id: auxiliary-model-tool-governance-draft`，`remove` 后命中数回到 0。2.3 为本项目本地开发长期使用的安装方式。

### 2.3 本地 checkout + link（开发与隔离试装）

假设本仓库克隆在 `<repo>`（绝对路径）：

```bash
# 1. 以 link 方式安装到目标 profile（自动写入依赖与 dsh.profile.bundles）
dsh plugin --profile <profile> add link:<repo>

# 2. 确认插件条目已进入组合配置（输出中应包含 id: tool-governance 与 id: auxiliary-model-tool-governance-draft）
dsh --profile <profile> --dump-config
```

如需手动挂载而不使用 bundle 机制，也可在 `~/.dsh/profiles/<profile>/cordis.patch.yml` 中追加：

```yaml
- insert:
    - id: tool-governance
      name: dsh-tool-governance
      config: {}
    # DSH 0.4 起为「工具治理文案起草」提供独立模型/推理档位设置页
    - id: auxiliary-model-tool-governance-draft
      name: dsh-tool-governance/aux-slot
```

安装完成后**重启目标 DSH 实例**（宿主不会热重载已加载的 ESM 插件文件），随后刷新浏览器设置页即可看到「工具治理」入口。

## 3. 验证安装生效

1. **未初始化零干预**：首次安装且 `~/.dsh/profiles/<profile>/tool-governance.json` 不存在时，插件处于未初始化状态——不扫描历史会话、不裁剪任何工具、不注入 `tg_load_tools`。
2. **初始化向导与状态接口**：
   - 打开 Web 设置页 →「工具治理」，首次进入将展示可跳过的 3 步初始化向导（环境盘点 → 按 Preset 保守推荐 → 确认生效）。
   - 状态接口 `/api/plugins/tool-governance/state` 无凭据访问应返回 `401`，带凭据返回 `200` 完整 JSON 快照。
3. **独立起草设置页（DSH 0.4+）**：打开 DSH 的插件页（Plugins），应能看到「工具治理文案起草」入口，并可单独选择模型与推理档位；不修改时默认跟随辅助模型并使用最低推理档位。如果在本插件面板保存过固定路线，仍以面板路线为准，请先在面板重置路线再使用该页设置。
4. **会话实测**：
   - 在设置页启用 `governance` 并保存策略后，新建会话可用内置测量脚本查看工具定义字符数、首轮占用与质量侧指标（`governanceQuality`）：
     ```bash
     node scripts/measure-usage.mjs --latest
     ```

## 4. 在隔离环境中试装（不触碰日常配置）

可使用独立 `DSH_HOME` 验证完整安装与卸载流程：

```bash
export DSH_HOME=/tmp/dsh-tg-scratch
mkdir -p "$DSH_HOME"

dsh --profile tgclean --from-default-profile web --dump-config
dsh plugin --profile tgclean add link:<repo>
dsh --profile tgclean --dump-config | grep -A2 tool-governance

# 启动临时实例（端口 0 由系统随机分配）
dsh --profile tgclean --no-open --port 0
```

卸载验证：

```bash
dsh plugin --profile tgclean remove dsh-tool-governance
dsh --profile tgclean --dump-config | grep -c tool-governance   # 应为 0
```

## 5. 回退与卸载

升级到新版本时重新执行第 2 节对应方式即可（同名依赖会被更新），无需先卸载。

1. 移除插件依赖与挂载条目：
   ```bash
   dsh plugin --profile <profile> remove dsh-tool-governance
   ```
   （若是手工修改 `cordis.patch.yml`，同步删除其中的 `tool-governance` 与 `auxiliary-model-tool-governance-draft` 两条目。）
2. 按需清理配置文件（卸载插件不会自动删除用户配置）：
   - `~/.dsh/profiles/<profile>/tool-governance.json`（及 `.bak` 备份）
   - `~/.dsh/profiles/<profile>/tool-governance-state.json`
   - `~/.dsh/profiles/<profile>/tool-governance-summaries.json`
   - `~/.dsh/profiles/<profile>/tool-governance-slim.json`
   - `~/.dsh/profiles/<profile>/tool-governance-draft.json`
3. 重启 DSH 实例，确认设置页入口消失且新会话恢复安装前工具集。

## 6. 注意事项

- **策略备份**：每次保存策略或清理失效 Preset 前，插件会自动将旧文件备份为同目录 `tool-governance.json.bak`（单份覆盖，原子复制）；如需回退，先停止宿主再还原该文件。
- **运行中配置损坏与 `409` 防覆写**：宿主运行期间若 `tool-governance.json` 被外部改坏、失去读权限或 `schemaVersion` 高于插件支持版本，插件保持**已生效的策略与掩码**不变（不会放开为直通），并在状态页显示告警；`POST /presets/:id/clean-stale` 遇损坏或更高版本策略文件返回 `409` 拒绝覆写，修复或还原文件后自动重新采纳（冷启动时则按零干预直通启动且不覆写原文件）。摘要、精简描述与起草偏好三个副配置文件在损坏、不可读或版本过高时同样降级为空并由写接口返回 `409`，不会静默覆盖原文件。
- **进行中会话的冻结边界**：会话首次进入真实模型步或系统提示装配后，当前可见工具、目录与已提交的 `tg_load_tools` 会在本场会话内冻结；中途收紧策略（如将常驻改为按需/禁用或切为直通/仅自带工具）不会撤回进行中旧会话的可见工具，新策略自动对新建或尚未开场的会话生效。
- **PTC 预设限制**：PTC 预设无法枚举预设自带的程序绑定，因此不支持「仅保留预设自带（`preset-only`）」模式：界面与向导禁止选择该模式；若策略文件被手工写成 `preset-only`，运行期降级为不裁剪并在 `/state` 的 `warnings` 中告警。
- **上游 API 演进**：DSH 处于 alpha 阶段，升级 DSH 后建议重新确认插件状态页无降级告警。
