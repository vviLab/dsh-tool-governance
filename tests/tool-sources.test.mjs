import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  collectPluginToolMap,
  extractRegisteredToolNames,
  mcpServerOf,
  resolveToolSource,
  scanModuleForTools,
} from '../src/core/tool-sources.js';

test('mcpServerOf extracts server names from MCP tools and per-server loaders', () => {
  assert.equal(mcpServerOf('mcp__feishu__bitable_search_records'), 'feishu');
  assert.equal(mcpServerOf('mcp__my_server__ping'), 'my_server');
  assert.equal(mcpServerOf('mcp:feishu:tools'), 'feishu');
  assert.equal(mcpServerOf('ask_user_question'), null);
  assert.equal(mcpServerOf(null), null);
});

test('extractRegisteredToolNames handles inline literals, const bindings, and schema defaults', () => {
  const sample = `
    const SKILL_NAME = "skill";
    const Config = z.object({
      toolName: z.string().default("workflow"),
    });
    ctx.tools.register(defineTool({
      name: "ask_user_question",
      description: "Ask user",
    }));
    const skillTool = defineTool({
      name: SKILL_NAME,
      description: "Load skill",
    });
    ctx.tools.register(skillTool);
    ctx.tools.register(defineTool({
      name: toolName,
      description: "Run workflow",
    }));
    ctx.tools.register({
      name: 'plain_registered_tool',
      description: 'Plain object',
    });
    ctx.tools.register({ name: "run_code" });
    ctx.tools.register({ name: "tg_load_tools" });
  `;
  const names = [...extractRegisteredToolNames(sample)].sort();
  assert.deepEqual(names, ['ask_user_question', 'plain_registered_tool', 'skill', 'workflow']);
});

test('scanModuleForTools scans direct files, 1-hop thin barrels, and reuses mtime cache', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tg-tool-sources-'));
  try {
    const directFile = join(dir, 'direct.mjs');
    writeFileSync(directFile, 'export function apply(ctx) { ctx.tools.register(defineTool({ name: "demo_direct" })); }');
    const barrelEntry = join(dir, 'barrel.mjs');
    const implFile = join(dir, 'impl.mjs');
    writeFileSync(implFile, 'export const t = defineTool({ name: "demo_barrel_tool" });');
    writeFileSync(barrelEntry, 'export * from "./impl.mjs";\n');

    const cache = new Map();
    assert.deepEqual([...scanModuleForTools(directFile, undefined, cache)], ['demo_direct']);
    assert.equal(cache.size, 1);
    // Second call hits cache without error.
    assert.deepEqual([...scanModuleForTools(directFile, undefined, cache)], ['demo_direct']);

    // Thin barrel follows 1-hop relative export.
    assert.deepEqual([...scanModuleForTools(barrelEntry, undefined, cache)], ['demo_barrel_tool']);

    // UI bundles and self are skipped.
    assert.deepEqual([...scanModuleForTools('@deepseek-ai/dsh-client-ui-tool', undefined, cache)], []);
    assert.deepEqual([...scanModuleForTools('dsh-tool-governance', undefined, cache)], []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('collectPluginToolMap reads loader entries and preset compositions safely', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tg-plugin-map-'));
  try {
    const globalPlugin = join(dir, 'global-plugin.mjs');
    const presetPlugin = join(dir, 'preset-plugin.mjs');
    writeFileSync(globalPlugin, 'ctx.tools.register(defineTool({ name: "ask_user_question" }));');
    writeFileSync(presetPlugin, 'ctx.tools.register(defineTool({ name: "custom_preset_tool" }));');

    const ctx = {
      get(name) {
        if (name !== 'loader') return undefined;
        return {
          entries() {
            return [
              { disabled: false, options: { group: false, name: globalPlugin } },
              { disabled: true, options: { group: false, name: presetPlugin } },
              { disabled: false, options: { group: true, name: 'group-entry' } },
            ];
          },
        };
      },
    };
    const agentPresets = {
      async compositionInventory() {
        return [{ id: 'ops', rows: [{ moduleName: presetPlugin }] }];
      },
    };

    const cache = new Map();
    const map = await collectPluginToolMap(ctx, agentPresets, cache);
    assert.equal(map.globalOwners.get('ask_user_question'), globalPlugin);
    assert.equal(map.globalOwners.has('custom_preset_tool'), false);
    assert.equal(map.presetOwners.get('ops')?.get('custom_preset_tool'), presetPlugin);

    // Missing services degrade cleanly to empty maps.
    const empty = await collectPluginToolMap(undefined, undefined, cache);
    assert.equal(empty.globalOwners.size, 0);
    assert.equal(empty.presetOwners.size, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('resolveToolSource combines MCP, scanned plugin, and scope layer fallbacks in priority order', () => {
  const pluginMap = {
    globalOwners: new Map([
      ['ask_user_question', '@deepseek-ai/dsh-tool-ask-user'],
      ['office_render', '@deepseek-ai/dsh-office'],
    ]),
    presetOwners: new Map([
      ['ops', new Map([['custom_preset_tool', '@my-org/dsh-preset-ops']])],
    ]),
  };

  assert.deepEqual(
    resolveToolSource({ name: 'ask_user_question', presetId: 'standard', pluginMap }),
    { kind: 'plugin', layer: 'global', mcpServer: null, plugin: '@deepseek-ai/dsh-tool-ask-user' },
  );
  assert.deepEqual(
    resolveToolSource({ name: 'mcp__feishu__bitable_search', presetId: 'standard', pluginMap }),
    { kind: 'mcp', layer: 'global', mcpServer: 'feishu', plugin: null },
  );
  assert.deepEqual(
    resolveToolSource({ name: 'custom_preset_tool', presetId: 'ops', isPresetOwn: true, pluginMap }),
    { kind: 'plugin', layer: 'preset-own', mcpServer: null, plugin: '@my-org/dsh-preset-ops' },
  );
  assert.deepEqual(
    resolveToolSource({ name: 'office_render', presetId: 'standard', upstream: true, pluginMap }),
    { kind: 'plugin', layer: 'upstream', mcpServer: null, plugin: '@deepseek-ai/dsh-office' },
  );
  assert.deepEqual(
    resolveToolSource({ name: 'dynamic_tool', presetId: 'standard', pluginMap }),
    { kind: 'scope', layer: 'global', mcpServer: null, plugin: null },
  );
  assert.deepEqual(
    resolveToolSource({ name: 'agent_only', presetId: 'standard', exempt: true, pluginMap }),
    { kind: 'scope', layer: 'agent-own', mcpServer: null, plugin: null },
  );
  assert.deepEqual(
    resolveToolSource({ name: 'managed_tool', presetId: 'claude-code', presetManaged: true, pluginMap }),
    { kind: 'scope', layer: 'preset-managed', mcpServer: null, plugin: null },
  );
  assert.deepEqual(
    resolveToolSource({ name: 'removed_tool', presetId: 'standard', stale: true, pluginMap }),
    { kind: 'scope', layer: 'stale', mcpServer: null, plugin: null },
  );
});

test('scanModuleForTools handles multi-line barrels, child mtime invalidation, optional-chain register, and disabled composition rows', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'tg-tool-sources-ext-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const barrel = join(dir, 'index.mjs');
  const child = join(dir, 'child.mjs');
  writeFileSync(child, 'export const reg = ctx => ctx.tools?.register(defineTool({ name: "child_v1" }));\n');
  writeFileSync(barrel, 'export {\n  reg,\n} from\n  "./child.mjs";\n');

  const cache = new Map();
  const first = scanModuleForTools(barrel, undefined, cache);
  assert.deepEqual([...first], ['child_v1']);
  // Returning owned Set: mutating caller result must not corrupt cache.
  first.add('injected');
  assert.deepEqual([...scanModuleForTools(barrel, undefined, cache)], ['child_v1']);

  // Updating child file with a newer mtime invalidates the barrel cache entry.
  const { utimesSync } = await import('node:fs');
  writeFileSync(child, 'export const reg = ctx => ctx.tools?.register(defineTool({ name: "child_v2" }));\n');
  const future = new Date(Date.now() + 5000);
  utimesSync(child, future, future);
  assert.deepEqual([...scanModuleForTools(barrel, undefined, cache)], ['child_v2']);

  // collectPluginToolMap skips disabled comp.rows and resolveToolSource prioritizes presetOwners when presetManaged/exempt.
  const activeMod = join(dir, 'active.mjs');
  const disabledMod = join(dir, 'disabled.mjs');
  writeFileSync(activeMod, 'ctx.tools.register({ name: "managed_bash" });');
  writeFileSync(disabledMod, 'ctx.tools.register({ name: "disabled_row_tool" });');
  const map = await collectPluginToolMap(undefined, {
    async compositionInventory() {
      return [{
        id: 'claude-code',
        rows: [
          { moduleName: activeMod, disabled: false },
          { moduleName: disabledMod, disabled: true },
        ],
      }];
    },
  }, cache);
  assert.equal(map.presetOwners.get('claude-code')?.get('managed_bash'), activeMod);
  assert.equal(map.presetOwners.get('claude-code')?.has('disabled_row_tool'), false);

  const src = resolveToolSource({
    name: 'managed_bash',
    presetId: 'claude-code',
    presetManaged: true,
    pluginMap: {
      globalOwners: new Map([['managed_bash', '@deepseek-ai/dsh-tool-bash']]),
      presetOwners: new Map([['claude-code', new Map([['managed_bash', 'dsh-claude-preset']])]]),
    },
  });
  assert.deepEqual(src, { kind: 'plugin', layer: 'preset-managed', mcpServer: null, plugin: 'dsh-claude-preset' });
});
