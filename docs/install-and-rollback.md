# 安装、验证与回退指南

本文档记录 `dsh-tool-governance` 安装到 DeepSeek Harness（DSH）profile 的标准步骤、生效验证方式与完整回退路径。

## 1. 环境要求

- Node.js `>= 22.15.0`
- DeepSeek Harness `>= 0.2.3-alpha.3 < 0.3.0`
- 本插件零独立 `node_modules` 依赖，直接以本地 `link:` 方式安装，不修改 DSH 上游源码。

## 2. 安装步骤

假设本仓库克隆在 `<repo>`（绝对路径），目标 profile 为 `<profile>`（例如 `web`）：

```bash
# 1. 以 link 方式安装到目标 profile（自动写入依赖与 dsh.profile.bundles）
dsh plugin --profile <profile> add link:<repo>

# 2. 确认插件条目已进入组合配置（输出中应包含 id: tool-governance）
dsh --profile <profile> --dump-config
```

如需手动挂载而不使用 bundle 机制，也可在 `~/.dsh/profiles/<profile>/cordis.patch.yml` 中追加：

```yaml
- insert:
    - id: tool-governance
      name: dsh-tool-governance
      config: {}
```

安装完成后**重启目标 DSH 实例**（宿主不会热重载已加载的 ESM 插件文件），随后刷新浏览器设置页即可看到「工具治理」入口。

## 3. 验证安装生效

1. **未初始化零干预**：首次安装且 `~/.dsh/profiles/<profile>/tool-governance.json` 不存在时，插件处于未初始化状态——不扫描历史会话、不裁剪任何工具、不注入 `tg_load_tools`。
2. **初始化向导与状态接口**：
   - 打开 Web 设置页 →「工具治理」，首次进入将展示可跳过的 3 步初始化向导（环境盘点 → 按 Preset 保守推荐 → 确认生效）。
   - 状态接口 `/api/plugins/tool-governance/state` 无凭据访问应返回 `401`，带凭据返回 `200` 完整 JSON 快照。
3. **会话实测**：
   - 在设置页启用 `governance` 并保存策略后，新建会话可用内置测量脚本查看工具定义字符数与首轮占用：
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

1. 移除插件依赖与挂载条目：
   ```bash
   dsh plugin --profile <profile> remove dsh-tool-governance
   ```
   （若是手工修改 `cordis.patch.yml`，同步删除其中的 `tool-governance` 条目。）
2. 按需清理配置文件（卸载插件不会自动删除用户配置）：
   - `~/.dsh/profiles/<profile>/tool-governance.json`（及 `.bak` 备份）
   - `~/.dsh/profiles/<profile>/tool-governance-state.json`
   - `~/.dsh/profiles/<profile>/tool-governance-summaries.json`
   - `~/.dsh/profiles/<profile>/tool-governance-draft.json`
3. 重启 DSH 实例，确认设置页入口消失且新会话恢复安装前工具集。

## 6. 注意事项

- **策略备份**：每次保存策略或清理失效 Preset 前，插件会自动将旧文件备份为同目录 `tool-governance.json.bak`（单份覆盖）；如需回退，先停止宿主再还原该文件。
- **PTC 预设限制**：PTC 预设无法枚举预设自带的程序绑定，因此不支持「仅保留预设自带（`preset-only`）」模式：界面与向导禁止选择该模式；若策略文件被手工写成 `preset-only`，运行期降级为不裁剪并在 `/state` 的 `warnings` 中告警。
- **上游 API 演进**：DSH 处于 alpha 阶段，升级 DSH 后建议重新确认插件状态页无降级告警。
