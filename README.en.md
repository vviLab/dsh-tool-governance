# dsh-tool-governance

[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](LICENSE)
[![release](https://github.com/vviLab/dsh-tool-governance/actions/workflows/release.yml/badge.svg)](https://github.com/vviLab/dsh-tool-governance/actions/workflows/release.yml)
![node](https://img.shields.io/badge/node-%3E%3D22.15.0-brightgreen)
![dsh](https://img.shields.io/badge/dsh-%3E%3D0.2.3--alpha.3%20%3C0.5.0-blue)

[中文](README.md) | **English**

Tool governance and on-demand tool loading plugin for DeepSeek Harness (DSH).

Once you install dozens of plugins and MCP servers, every new conversation starts by sending tens or hundreds of verbose tool schemas—burning context budget, inflating token cost, and hurting tool-selection accuracy on lightweight or sparse models. This plugin keeps every agent preset tidy:

- **Keep frequent tools ready**: Core tools stay immediately callable, with optional description slimming that shortens verbose prose without touching parameters.
- **Fold rare tools into a lightweight index**: Low-frequency tools move into a compact catalog and unlock on demand when the model actually needs them.
- **Isolated per preset, zero-touch by default**: Each Agent Preset has its own policy. Installing the plugin changes nothing until you review and click **Save**.

---

## Measured Impact

First-turn comparison on a real DSH Web (`web` profile) workspace before and after enabling governance:

| Metric | Before | After | Delta |
| --- | --- | --- | --- |
| First-turn visible tools | 60 | 25 (incl. 1 loader) | -35 tools |
| Tool schema size | 60,529 chars | 19,327 chars | -68.1% |
| On-demand catalog overhead | 0 chars | 3,269 chars | +3,269 chars |
| **Net first-turn footprint** | **60,529 chars** | **22,596 chars** | **-62.7% (-37,933 chars)** |
| First-turn input / cache hit | 28,010 / 0 tokens | 7,249 + 10,240 cached | Far fewer uncached tokens |

> Measured on two real local sessions (`session-f5bb555c`, `session-edf3c297`). Savings scale with tool count—in 130+ tool setups, raw tool definitions easily exceed 150k characters.

---

## Quick Start (3 Steps)

Requirements: Node.js `>= 22.15.0` (plus any Node.js requirement of DSH), DSH `>= 0.2.3-alpha.3 < 0.5.0`.

### 1. Install the plugin

Replace `web` with your target profile name if different:

```bash
# Recommended: install the release tarball (fast, pinned version)
dsh plugin --profile web add https://github.com/vviLab/dsh-tool-governance/releases/download/v3.4.0/dsh-tool-governance-3.4.0.tgz

# Or install directly from a GitHub tag
dsh plugin --profile web add github:vviLab/dsh-tool-governance#v3.4.0
```

### 2. Restart DSH and verify

Restart DSH, then verify `id: tool-governance` and `id: auxiliary-model-tool-governance-draft` appear in the resolved config:

```bash
dsh --profile web --dump-config
```

### 3. Initialize in Settings

Open **Settings → Tool Governance** in DSH Web. On first open, the **3-step initialization wizard** scans your usage history, proposes a starter policy per preset, and activates as soon as you click **Save** (applied to new sessions).

---

## Key Features

Everything is configured in the graphical Settings UI—no manual JSON editing required:

### Per-Preset Governance Modes

| Mode | Behavior | Best for |
| --- | --- | --- |
| **Off (Passthrough)** | Zero intervention; no cropping, no loader registered | Presets that need every tool untouched |
| **On-demand Disclosure (Recommended)** | Per-tool 4-state control (**Full Resident / Slim Resident / On-demand / Disabled**); works with both native and PTC modes | Main presets with many plugins & MCP tools |
| **Preset-only** | Pins preset-owned tools at the top; manages allow-list via unified cluster toggles and inline prefix rules, blocking all other global tools | Lightweight presets like Chat or Minimal (auto-disabled on PTC roots) |

### Unified Settings Panel

- **Consistent Management & AI Drafting**: Searchable, collapsible cluster tables with bulk cluster toggles across views, plus a one-line summary under each tool name (hover for the full summary and original description); one-click AI batch drafting for slim descriptions and catalog summaries (English recommended by default, switchable to source language or Chinese). When you have not picked a model explicitly, DSH 0.4+ follows DSH's auxiliary model setting; older DSH versions fall back to the profile default model. On DSH 0.4+, you can also open **Tool governance drafting** under DSH **Plugins** to choose this task's own model and reasoning level (lowest by default). If you have saved a fixed drafting route in this plugin's panel, that saved route still takes precedence; reset the panel route to follow the auxiliary model to use the dedicated settings page.
- **Unified Savings Analytics**: Policy and Statistics views share the same estimated token basis (**Net saving** and **With catalog**), list the Top 10 heaviest tools, and show a gentle reminder when resident tools exceed 20.
- **Zero-Friction Integration**: Follows DSH's language (English / Chinese) and light/dark theme, adapts to narrow panes and keyboard navigation, ships with zero external runtime dependencies, never patches DSH source, and degrades safely if a config file is damaged.

---

## Cache-Friendly Design

Unlike per-turn dynamic tool filtering that repeatedly busts prompt caches, this plugin follows three rules:

1. **Frozen startup catalog**: The on-demand catalog is fixed at session start; editing settings never rewrites prefixes of running conversations.
2. **Monotonic within a session**: Once a tool is unlocked, it stays loaded for the rest of the conversation.
3. **Native incremental channel when supported**: On routes supporting incremental tool updates and in-history system prompt updates (such as `DeepSeek-V4.1-Flash`), unlocking avoids invalidating prior prefix cache. On older routes, unlocking still recomputes after the insertion point (see [the investigation report](docs/product-specs/deferred-tool-loading-investigation.md)).

---

## Upgrade & Uninstall

```bash
# Upgrade: replace the version with the latest Release tag, re-run add, and restart DSH
dsh plugin --profile web add https://github.com/vviLab/dsh-tool-governance/releases/download/v3.4.0/dsh-tool-governance-3.4.0.tgz

# Uninstall: remove the plugin and restart DSH to restore defaults
dsh plugin --profile web remove dsh-tool-governance
```

For isolated trial installs and full cleanup, see [docs/install-and-rollback.md](docs/install-and-rollback.md).

---

## Good to Know

- **Changes apply cleanly to new sessions**: Running sessions never unload already-visible tools in order to protect prompt cache.
- **Estimated tokens are for relative comparison**: Panel numbers use an approximate rule (~0.3 tok/char English, ~0.6 tok/char Chinese); actual billing follows model-reported usage.
- **Safe coexistence with managed tools**: Third-party self-managed preset tools (badged *Preset-managed*, e.g. Claude Code) and DSH native MCP loaders are automatically exempted.
- **Dedicated drafting settings need DSH 0.4**: The **Tool governance drafting** entry appears under DSH **Plugins** only on DSH 0.4+; older DSH versions keep the panel route, plugin config, or profile default model.
- **If the config file is damaged**: When DSH starts with a damaged or unreadable config file, tool governance falls back to its uninitialized state (no tool trimming, no catalog injection). Fix or restore the file and restart to recover. If damage is detected while DSH is running, the last valid policy stays in effect and the damaged file is not silently overwritten.
- **Experimental SQLite session store**: If enabled manually in DSH, the wizard's history scan currently reads default JSONL logs only; runtime tool governance is unaffected.

---

## Documentation & License

- [CHANGELOG.md](CHANGELOG.md) — Release history
- [docs/install-and-rollback.md](docs/install-and-rollback.md) — Isolated install, verification, and rollback
- [docs/design.md](docs/design.md) · [docs/spec.md](docs/spec.md) — Architecture, internals, and specification
- [CONTRIBUTING.md](CONTRIBUTING.md) · [AGENTS.md](AGENTS.md) — Local development, testing, and release workflow

Bug reports and feature requests are welcome in [Issues](https://github.com/vviLab/dsh-tool-governance/issues). Licensed under the [MITNC-1.1](LICENSE) source-available license.
