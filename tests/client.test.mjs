/**
 * The browser module loads through `window.__ModuleLoader__`, registers one
 * settings section, and depends only on the host-provided React.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, '..', 'src', 'client.js'), 'utf8');

function loadClient(globals = {}) {
  let loaded;
  const React = {
    createElement() {
      return {};
    },
    useState() {
      return [undefined, () => {}];
    },
    useEffect() {},
    useMemo(fn) {
      return fn();
    },
  };
  const { window: windowGlobals, ...restGlobals } = globals;
  const context = {
    window: {
      __ModuleLoader__: {
        load(entry) {
          loaded = entry;
        },
      },
      ...(windowGlobals ?? {}),
    },
    console,
    ...restGlobals,
  };
  context.window.window = context.window;
  vm.createContext(context);
  vm.runInContext(source, context);
  assert.ok(loaded !== undefined, 'module was not registered with __ModuleLoader__.load');
  return loaded;
}

test('the client bundle registers under the package id and exports inject/apply', () => {
  const entry = loadClient();
  assert.equal(entry.id, 'dsh-tool-governance');
  const exported = entry.factory(name => {
    if (name === 'react') return { createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() };
    throw new Error(`unexpected require: ${name}`);
  });
  assert.deepEqual(Array.from(exported.inject), ['slots']);
  assert.equal(typeof exported.apply, 'function');
});

test('apply registers exactly one settings.section labelled 工具治理', () => {
  const entry = loadClient();
  const exported = entry.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() }));
  const registrations = [];
  const injections = [];
  const ctx = {
    slots: {
      inject(name, callback) {
        injections.push(name);
        callback();
      },
      register(options, component) {
        registrations.push({ options, component });
        return () => {};
      },
    },
  };
  exported.apply(ctx);
  assert.deepEqual([...injections], ['settings.section']);
  assert.equal(registrations.length, 1);
  const { options, component } = registrations[0];
  assert.equal(options.name, 'settings.section');
  assert.equal(options.id, 'tool-governance');
  assert.equal(options.label(), '工具治理');
  assert.equal(typeof component, 'function');
});

test('summarySavePlan submits only this preset\'s differences against the saved table', () => {
  const entry = loadClient();
  const exported = entry.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() }));
  const { summarySavePlan, summaryDirty } = exported.__test;
  const factoryText = name => (name === 'workflow' ? '运行多代理工作流。' : '');
  // Objects built inside the vm realm do not share Object.prototype.
  const norm = value => JSON.parse(JSON.stringify(value));
  // A table holding this preset's override and another preset's entry.
  const saved = { workflow: '自定义摘要', read_pdf: '解析 PDF' };

  // Untouched override: clean, and the other entry is never resubmitted.
  assert.deepEqual(norm(summarySavePlan(['workflow'], {}, saved, saved, factoryText)), { entries: {}, remove: [] });
  assert.equal(summaryDirty(['workflow'], {}, saved, saved, factoryText), false);

  // A local edit is an upsert for this tool only.
  assert.deepEqual(
    norm(summarySavePlan(['workflow'], { workflow: '新摘要' }, saved, saved, factoryText)),
    { entries: { workflow: '新摘要' }, remove: [] },
  );
  assert.equal(summaryDirty(['workflow'], { workflow: '新摘要' }, saved, saved, factoryText), true);

  // Clearing the override is a delete, not an empty upsert.
  const cleared = { read_pdf: '解析 PDF' };
  assert.deepEqual(norm(summarySavePlan(['workflow'], {}, cleared, saved, factoryText)), { entries: {}, remove: ['workflow'] });
  assert.equal(summaryDirty(['workflow'], {}, cleared, saved, factoryText), true);

  // The code-point helpers do not split surrogate pairs.
  const { codePointLength, truncateCodePoints } = exported.__test;
  assert.equal(codePointLength('😀a'), 2);
  assert.equal(truncateCodePoints('😀ab', 2), '😀a');
  assert.equal(truncateCodePoints('abc', 5), 'abc');

  // The reset message reports the source the route actually fell back to.
  assert.equal(exported.__test.draftRouteLabel('profile'), '跟随 Profile 默认模型');
  assert.equal(exported.__test.draftRouteLabel('config'), '跟随插件配置');
  assert.equal(exported.__test.draftRouteLabel('saved'), '面板保存的模型');
  assert.equal(exported.__test.draftRouteLabel('auxiliary'), '跟随 DSH 辅助模型');
  assert.equal(exported.__test.draftRouteLabel('none'), '暂无可用的起草模型');
  assert.equal(exported.__test.draftRouteLabel(undefined), '暂无可用的起草模型');

  // The tier control reads the host table and falls back without one.
  const { summaryTierPlan } = exported.__test;
  const full = summaryTierPlan({ lengthTier: 'detailed', tiers: [
    { id: 'compact', label: '紧凑', max: 14, batch: 24 },
    { id: 'standard', label: '标准', max: 30, batch: 24 },
    { id: 'detailed', label: '详细', max: 90, batch: 12 },
  ] });
  assert.equal(full.active, 'detailed');
  assert.equal(full.spec.batch, 12);
  assert.equal(full.tiers.length, 3);
  // An older host that omits `tiers` must not blank the control.
  const bare = summaryTierPlan({ lengthTier: undefined });
  assert.equal(bare.active, 'standard');
  assert.equal(bare.spec.max, 30);
  assert.equal(bare.tiers.length, 3);
  // A tier the host does not advertise falls back to standard, never to undefined.
  const odd = summaryTierPlan({ lengthTier: 'verbose', tiers: [{ id: 'standard', label: '标准', max: 30, batch: 24 }] });
  assert.equal(odd.active, 'standard');
  assert.equal(odd.spec.batch, 24);

  // Typing the factory text back also deletes the stored override.
  assert.deepEqual(
    norm(summarySavePlan(['workflow'], { workflow: '运行多代理工作流。' }, saved, saved, factoryText)),
    { entries: {}, remove: ['workflow'] },
  );
});

/**
 * Render the captured settings component once with a deterministic hook
 * runtime and a stubbed `/state` response. Only the panel's own render tree
 * is produced; child components stay inert elements, which is enough to check
 * the controls a row offers.
 */
async function renderPanel(stateData, steps = [], summariesData = {}, requests = [], panelProps = {}, localeService = undefined) {
  // Each step receives the latest render tree and returns true once it acted;
  // the next render happens before the following step is offered.
  const pendingSteps = typeof steps === 'function' ? [steps] : [...steps];
  const entry = loadClient({
    fetch: async (url, init) => {
      const target = String(url)
      requests.push({ url: target, method: init?.method ?? 'GET', body: init?.body })
      const body = target.endsWith('/state')
        ? stateData
        : target.endsWith('/summaries')
          ? summariesData
          : target.endsWith('/slim-descriptions') && stateData?.slim?.entries !== undefined
            ? stateData.slim
            : {};
      return { ok: true, status: 200, text: async () => JSON.stringify(body) };
    },
  });
  let Component;
  const hooks = [];
  const deps = new Map();
  const memos = new Map();
  const cleanups = new Map();
  const effects = [];
  let mounted = false;
  let cursor = 0;
  let dirty = false;

  const React = {
    Fragment: 'fragment',
    createElement(type, props, ...children) {
      return { type, props: { ...(props ?? {}), children: children.flat(Infinity) } };
    },
    useState(initial) {
      const index = cursor++;
      if (!mounted) hooks[index] = { value: typeof initial === 'function' ? initial() : initial };
      const slot = hooks[index];
      return [slot.value, next => {
        const value = typeof next === 'function' ? next(slot.value) : next;
        if (!Object.is(value, slot.value)) {
          slot.value = value;
          dirty = true;
        }
      }];
    },
    useEffect(fn, list) {
      const index = cursor++;
      const previous = deps.get(index);
      const changed = previous === undefined
        || list === undefined
        || list.length !== previous.length
        || list.some((item, position) => !Object.is(item, previous[position]));
      if (changed) {
        deps.set(index, list === undefined ? undefined : [...list]);
        effects.push({ index, fn });
      }
    },
    useMemo(fn, list) {
      const index = cursor++;
      const previous = memos.get(index);
      if (previous === undefined || list === undefined
        || list.length !== previous.list.length
        || list.some((item, position) => !Object.is(item, previous.list[position]))) {
        const value = fn();
        memos.set(index, { list: list === undefined ? [] : [...list], value });
        return value;
      }
      return previous.value;
    },
    useCallback(fn, list) {
      return React.useMemo(() => fn, list);
    },
    useRef(initial) {
      const index = cursor++;
      if (!mounted) hooks[index] = { current: initial };
      return hooks[index];
    },
  };

  const exported = entry.factory(name => {
    if (name === 'react') return React;
    throw new Error(`unexpected require: ${name}`);
  });
  exported.apply({
    slots: {
      inject(name, callback) {
        callback();
      },
      register(options, component) {
        Component = component;
        return () => {};
      },
    },
    // Without a locale service the panel renders its Chinese source text; a
    // test may pass one to render the English UI instead.
    get: name => (name === 'locale' ? localeService : undefined),
    effect: fn => fn(),
  });
  let element;
  for (let round = 0; round < 12; round += 1) {
    cursor = 0;
    element = Component(panelProps);
    mounted = true;
    // Effects queued by this render run after it, like React's commit phase.
    for (const { index, fn } of effects.splice(0)) {
      const prevCleanup = cleanups.get(index);
      if (typeof prevCleanup === 'function') {
        cleanups.delete(index);
        prevCleanup();
      }
      const cleanup = fn();
      if (typeof cleanup === 'function') cleanups.set(index, cleanup);
    }
    // Let the mocked `/state` promise settle before deciding to stop.
    await new Promise(resolve => setTimeout(resolve, 0));
    // A step may return the promise of an async handler so the render loop
    // waits for its state updates before deciding the tree is settled.
    if (pendingSteps.length > 0 && (await pendingSteps[0](element)) === true) {
      pendingSteps.shift();
      dirty = true;
      continue;
    }
    if (!dirty) break;
    dirty = false;
  }
  return element;
}

function collect(node, predicate, found = []) {
  if (node === null || node === undefined || typeof node !== 'object') return found;
  if (Array.isArray(node)) {
    for (const item of node) collect(item, predicate, found);
    return found;
  }
  if (predicate(node)) found.push(node);
  collect(node.props?.children, predicate, found);
  return found;
}

function textOf(node) {
  if (node === null || node === undefined || node === false) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(' ');
  return textOf(node.props?.children);
}

test('an upstream-managed row is wired to a two-option 上游自管 / 屏蔽 control and is not counted as resident', async () => {
  const row = {
    name: 'univer_execute',
    chars: 700,
    state: 'resident',
    configured: false,
    upstream: true,
    reserved: false,
    exempt: false,
    stale: false,
    active: false,
    visibleSessions: 1,
    callSessions: 0,
    rate: 0,
  };
  const element = await renderPanel({
    profile: { policyPath: '/tmp/tool-governance.json' },
    scan: { toolCount: 1, totalChars: 700, sessions: 1 },
    presets: [{
      id: 'standard',
      name: 'Standard',
      broken: false,
      configured: true,
      stalePreset: false,
      mode: 'governance',
      keep: [],
      keepPrefixes: [],
      presetOwn: [],
      warnings: [],
      activeAgents: 0,
      rows: [row],
      tools: [{ id: 'auto:univer', name: '自动归簇 · univer', builtin: false, tools: [row] }],
      metrics: {
        toolCount: 1,
        totalChars: 700,
        residentChars: 0,
        deferredChars: 0,
        disabledChars: 0,
        upstreamChars: 700,
        catalogChars: 0,
        netSaving: 1,
      },
    }],
  });
  const controls = collect(element, node => Array.isArray(node.props?.options)
    && node.props.options.join(',') === 'resident,disabled');
  assert.equal(controls.length, 1);
  assert.equal(controls[0].props.value, 'resident');
  assert.deepEqual([...controls[0].props.options], ['resident', 'disabled']);
  assert.equal(controls[0].props.labels.resident, '内置');
  assert.equal(controls[0].props.labels.disabled, '禁用');
  // No tri-state control survives anywhere in the tree.
  assert.equal(collect(element, node => Array.isArray(node.props?.options) && node.props.options.length === 3).length, 0);
  const inner = controls[0].type(controls[0].props);
  const innerLabels = collect(inner, node => node.type === 'button').map(button => textOf(button));
  assert.deepEqual(innerLabels, ['内置', '禁用']);
  const text = textOf(element).replace(/\s+/g, ' ');
  // v1.35 moves the compact live summary into the sub-view navigation row;
  // the upstream count stays visible without inflating the resident budget.
  assert.ok(text.includes('常驻 0 （0 字） · 净节省 0%'));
  assert.ok(text.includes('按需 0 · 禁用 0 · 内置 1'));
  assert.ok(text.includes('内置自管，由宿主按技能/状态放行'));
});

test('an exempt row keeps the five-column layout with a disabled tri-state control', async () => {
  const row = overrides => ({
    chars: 100,
    state: 'resident',
    configured: false,
    upstream: false,
    reserved: false,
    exempt: false,
    stale: false,
    active: false,
    visibleSessions: 4,
    callSessions: 3,
    rate: 0.75,
    ...overrides,
  });
  const normal = row({ name: 'bash', chars: 816, rate: 0.72 });
  const exempt = row({ name: 'web_fetch', chars: 0, rate: 0.08, exempt: true, visibleSessions: 0, callSessions: 0 });
  const rows = [normal, exempt];
  const element = await renderPanel({
    profile: { policyPath: '/tmp/tool-governance.json' },
    scan: { toolCount: 2, totalChars: 816, sessions: 1 },
    presets: [{
      id: 'standard',
      name: 'Standard',
      broken: false,
      configured: true,
      stalePreset: false,
      mode: 'governance',
      keep: [],
      keepPrefixes: [],
      presetOwn: [],
      warnings: [],
      activeAgents: 0,
      rows,
      tools: [{ id: 'core', name: '核心', builtin: true, tools: rows }],
      metrics: {
        toolCount: 2,
        totalChars: 816,
        residentChars: 816,
        deferredChars: 0,
        disabledChars: 0,
        upstreamChars: 0,
        catalogChars: 0,
        netSaving: 0,
      },
    }],
  });

  const rowNodes = collect(element, node => node.props?.className === 'dsh-tg-tool');
  // The static header is the first row of the same grid.
  assert.equal(rowNodes.length, 2);
  const header = collect(element, node => node.props?.className === 'dsh-tg-tool dsh-tg-tool-head')[0];
  assert.ok(header !== undefined);
  assert.deepEqual(
    collect(header, node => node.props?.className?.includes?.('dsh-tg-col-head')).map(textOf),
    ['工具', 'Tokens', '使用率', '状态', '加载方式'],
  );

  const shapeOf = node => node.props.children.map(child =>
    typeof child.type === 'function' ? child.type.name : (child.props?.className ?? child.type));
  const expectedShape = ['dsh-tg-tool-name-cell', 'dsh-tg-num', 'dsh-tg-num', 'dsh-tg-tool-badges', 'Segmented'];
  // Both rows mount the same five cells in the same order, so no row can drop
  // a cell and shift the following columns.
  assert.deepEqual(shapeOf(rowNodes[0]), expectedShape);
  assert.deepEqual(shapeOf(rowNodes[1]), expectedShape);
  // The strategy column is a fixed track: with `auto` the header label and a
  // missing control would each shrink it and shift every preceding column. The
  // badge track is 86px (was 72px) so two badges wrap instead of clipping the
  // clickable 「待补文案」 marker.
  assert.match(
    source,
    /\.dsh-tg-tool\{[^}]*grid-template-columns:minmax\(0,1fr\) 56px 46px 70px 206px/,
  );

  const [normalControl, exemptControl] = rowNodes.map(node => node.props.children[4]);
  assert.equal(normalControl.props.disabled, undefined);
  assert.equal(exemptControl.type.name, 'Segmented');
  assert.equal(exemptControl.props.disabled, true);
  assert.equal(exemptControl.props.value, 'resident');
  assert.equal(exemptControl.props.title, '豁免：注册在 agent 自有层，不受本插件治理');
  const buttons = collect(exemptControl.type(exemptControl.props), node => node.type === 'button');
  assert.deepEqual(buttons.map(textOf), ['常驻', '按需', '禁用']);
  assert.deepEqual(buttons.map(button => button.props.disabled), [true, true, true]);
  assert.deepEqual(buttons.map(button => button.props['aria-pressed']), [true, false, false]);

  // The reason badge still rides in the status column for exempt rows.
  assert.ok(textOf(rowNodes[1]).includes('豁免'));
  assert.equal(collect(element, node => textOf(node) === '不受治理').length, 0);
});

test('presetStats recomputes resident, deferred, disabled and upstream totals from the draft', () => {
  const entry = loadClient();
  const exported = entry.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() }));
  const { presetStats } = exported.__test;
  const rows = [
    { name: 'bash', chars: 1000, state: 'resident' },
    { name: 'read_pdf', chars: 500, state: 'deferred' },
    { name: 'workflow', chars: 300, state: 'disabled' },
    { name: 'univer_sheet', chars: 200, state: 'resident', upstream: true },
    { name: 'legacy', chars: 999, state: 'deferred', stale: true },
  ];
  const preset = { mode: 'governance', rows, presetOwn: [], keep: [], keepPrefixes: [] };

  const saved = presetStats(preset);
  assert.equal(saved.residentChars, 1000);
  assert.equal(saved.totalChars, 1800);
  assert.equal(saved.deferredCount, 1);
  assert.equal(saved.disabledCount, 1);
  assert.equal(saved.upstreamCount, 1);
  assert.equal(saved.upstreamChars, 200);
  assert.ok(Math.abs(saved.netSaving - (1 - 1000 / 1800)) < 1e-9);

  // Moving a row to deferred and disabling the upstream row must be visible
  // immediately, without waiting for a save/reload cycle.
  const draft = presetStats(preset, { mode: 'governance', tools: { workflow: 'disabled', univer_sheet: 'disabled' } });
  assert.equal(draft.residentChars, 1500);
  assert.equal(draft.deferredCount, 0);
  assert.equal(draft.disabledCount, 2);
  assert.equal(draft.upstreamCount, 0);
  assert.equal(draft.upstreamChars, 0);
  assert.equal(draft.disabledChars, 300 + 200);
  assert.equal(draft.totalChars, 2000);
  assert.equal(draft.budgetChars, 2000, 'budgetChars adds the unblocked upstream part (none here)');
  assert.equal(draft.netSaving, 1 - 1500 / 2000);
  assert.equal(draft.withCatalogSaving, draft.netSaving, 'no catalog text, so both saving fields agree');
  assert.equal(draft.catalogStale, false);
});

test('presetOnlyBlocked expands keepPrefixes and counts each kept name only once', () => {
  const entry = loadClient();
  const exported = entry.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() }));
  const { presetOnlyBlocked } = exported.__test;
  const rows = [
    { name: 'bash', chars: 10 },
    { name: 'read_pdf', chars: 10 },
    { name: 'maid_put', chars: 10 },
    { name: 'maid_audit', chars: 10 },
    { name: 'visualize', chars: 10 },
  ];

  // `bash` is preset-owned, `maid_put` is both kept by name and by prefix;
  // neither may be counted twice or reported as blocked.
  const result = presetOnlyBlocked(rows, ['bash'], {
    keep: ['maid_put', 'read_pdf'],
    keepPrefixes: ['maid_'],
  });
  assert.equal(result.total, 5);
  assert.equal(result.keptCount, 4);
  assert.deepEqual(result.blocked.map(row => row.name), ['visualize']);

  const none = presetOnlyBlocked(rows, ['bash'], { keep: [], keepPrefixes: [] });
  assert.equal(none.keptCount, 1);
  assert.deepEqual(none.blocked.map(row => row.name), ['read_pdf', 'maid_put', 'maid_audit', 'visualize']);
});

test('paneStyle hides the inactive governance pane in both directions', () => {
  const entry = loadClient();
  const exported = entry.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() }));
  const { paneStyle } = exported.__test;
  assert.equal(paneStyle('policy', 'policy').display, 'flex');
  assert.equal(paneStyle('policy', 'summaries').display, 'none');
  assert.equal(paneStyle('summaries', 'policy').display, 'none');
  assert.equal(paneStyle('summaries', 'summaries').display, 'flex');
});

test('presetLabel localizes built-in presets and keeps custom names', () => {
  const entry = loadClient();
  const exported = entry.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() }));
  const { presetLabel } = exported.__test;
  assert.equal(presetLabel({ id: 'standard', name: 'standard' }), '标准模式');
  assert.equal(presetLabel({ id: 'chat' }), '聊天模式');
  assert.equal(presetLabel({ id: 'ptc', name: 'ptc' }), 'PTC 模式');
  assert.equal(presetLabel({ id: 'minimal', name: 'minimal' }), '极简模式');
  assert.equal(presetLabel({ id: 'cordis', name: 'cordis' }), '创造模式');
  assert.equal(presetLabel({ id: 'custom-preset', name: '自定义模式' }), '自定义模式');
  assert.equal(presetLabel({ id: 'custom' }), 'custom');
  assert.equal(presetLabel(undefined), '');
});

test('governance panel splits policy and summary sub-views and drops the redundant 已配置 badge', async () => {
  const row = {
    name: 'read_pdf',
    chars: 500,
    state: 'deferred',
    configured: true,
    upstream: false,
    reserved: false,
    exempt: false,
    stale: false,
    active: true,
    visibleSessions: 1,
    callSessions: 0,
    rate: 0,
  };
  const element = await renderPanel({
    profile: { policyPath: '/tmp/tool-governance.json' },
    config: { updatedAt: '2026-12-04T11:32:00+08:00' },
    scan: { toolCount: 1, totalChars: 500, sessions: 1 },
    presets: [{
      id: 'standard',
      name: 'Standard',
      broken: false,
      configured: true,
      stalePreset: false,
      mode: 'governance',
      keep: [],
      keepPrefixes: [],
      presetOwn: [],
      warnings: [],
      activeAgents: 0,
      rows: [row],
      tools: [{ id: 'pdf', name: 'PDF', builtin: true, tools: [row] }],
      metrics: {
        toolCount: 1,
        totalChars: 500,
        residentChars: 0,
        deferredChars: 500,
        disabledChars: 0,
        upstreamChars: 0,
        catalogChars: 0,
        netSaving: 1,
      },
    }],
  });

  const subtabs = collect(element, node => node.props?.className === 'dsh-tg-subtab');
  assert.equal(subtabs.length, 3);
  assert.ok(textOf(subtabs[0]).includes('工具列表'));
  assert.ok(textOf(subtabs[1]).includes('精简描述（0）'));
  assert.ok(textOf(subtabs[2]).includes('按需目录（1）'));

  const toolRows = collect(element, node => node.props?.className === 'dsh-tg-tool');
  assert.equal(toolRows.length, 1);
  assert.ok(collect(element, node => node.props?.className === 'dsh-tg-cluster-toggle' && node.props?.['aria-expanded'] !== undefined).length === 1);

  // Both panes are mounted, but only the active one is in flow; the policy
  // pane used to stay visible and pushed the summary editor below the fold.
  const panes = collect(element, node => node.props?.['data-pane'] !== undefined);
  assert.equal(panes.length, 3);
  assert.equal(panes[0].props['data-pane'], 'policy');
  assert.equal(panes[0].props.style.display, 'flex');
  assert.equal(panes[1].props['data-pane'], 'slim');
  assert.equal(panes[1].props.style.display, 'none');
  assert.equal(panes[2].props['data-pane'], 'summaries');
  assert.equal(panes[2].props.style.display, 'none');

  const text = textOf(element);
  // No row-level 已配置 badge survives; the text only remains in a filter
  // option label.
  assert.equal(collect(element, node => node.type === 'span' && textOf(node) === '已配置').length, 0);
  assert.ok(text.includes('标准模式'));
  assert.ok(!text.includes('Standard'));
  // Floating save bar stays hidden when there are no unsaved edits.
  assert.equal(collect(element, node => node.props?.className === 'dsh-tg-float-bar').length, 0);
  // The policy path and formatted saved time live in the bottom collapsible summary.
  assert.ok(text.includes('查看配置文件 · /tmp/tool-governance.json'));
  assert.ok(text.includes('已保存 '));
});

test('preset-only renders unified metrics strip, pinned preset-own group, inline prefix bar and binary cluster table', async () => {
  const rows = [
    { name: 'bash', chars: 100, tokens: 30, state: 'resident', configured: false, upstream: false, reserved: false, exempt: false, stale: false },
    { name: 'read_pdf', chars: 100, tokens: 30, state: 'resident', configured: false, upstream: false, reserved: false, exempt: false, stale: false },
    { name: 'maid_put', chars: 100, tokens: 30, state: 'resident', configured: false, upstream: false, reserved: false, exempt: false, stale: false },
    { name: 'maid_audit', chars: 100, tokens: 30, state: 'resident', configured: false, upstream: false, reserved: false, exempt: false, stale: false },
  ];
  const makeState = (presetOverrides = {}) => ({
    profile: { policyPath: '/tmp/tool-governance.json' },
    scan: { toolCount: 4, totalChars: 400, sessions: 1 },
    presets: [{
      id: 'minimal',
      name: 'minimal',
      broken: false,
      configured: true,
      stalePreset: false,
      mode: 'preset-only',
      keep: [],
      keepPrefixes: ['maid_'],
      presetOwn: ['bash'],
      warnings: [],
      activeAgents: 0,
      rows,
      tools: [{ id: 'global', name: '全局', builtin: true, tools: rows }],
      metrics: { toolCount: 4, totalChars: 400, residentChars: 400, deferredChars: 0, disabledChars: 0, upstreamChars: 0, catalogChars: 0, netSaving: 0 },
      ...presetOverrides,
    }],
  });

  const element = await renderPanel(makeState());

  // Unified skeleton: dsh-tg-subnav-metrics + dsh-tg-pane[data-pane="preset-only"].
  assert.equal(collect(element, node => node.props?.className === 'dsh-tg-subnav-metrics').length, 1);
  assert.equal(collect(element, node => node.props?.['data-pane'] === 'preset-only').length, 1);
  assert.equal(collect(element, node => node.props?.className === 'dsh-tg-prefix-bar').length, 1);

  // Prefix allow-list keeps one explicit 添加 button and shows live hit count.
  const addButtons = collect(element, node => node.type === 'button' && textOf(node) === '添加');
  assert.equal(addButtons.length, 1);
  assert.ok(textOf(element).includes('命中 2'));

  // Pinned read-only 预设自带工具 group shows bash locked to kept.
  assert.ok(textOf(element).includes('预设自带工具'));
  const bashSeg = collect(element, node => typeof node.type === 'function' && node.props?.ariaLabel === 'bash 白名单策略（预设自带，不可修改）')[0];
  assert.ok(bashSeg, 'bash has a read-only binary group');
  assert.equal(bashSeg.props.disabled, true);
  assert.equal(bashSeg.props.value, 'kept');

  // Prefix-matched rows are locked to kept with 前缀命中 badge; read_pdf stays blocked.
  const maidSeg = collect(element, node => typeof node.type === 'function' && node.props?.ariaLabel === 'maid_put 白名单策略（由前缀 maid_ 保留）')[0];
  assert.ok(maidSeg, 'maid_put is locked by maid_ prefix');
  assert.equal(maidSeg.props.disabled, true);
  assert.equal(maidSeg.props.value, 'kept');

  const readPdfSeg = collect(element, node => typeof node.type === 'function' && node.props?.ariaLabel === 'read_pdf 白名单策略')[0];
  assert.ok(readPdfSeg, 'read_pdf has an editable binary group');
  assert.equal(readPdfSeg.props.disabled, false);
  assert.equal(readPdfSeg.props.value, 'blocked');

  // Metrics strip reports 1 blocked global tool and 2 prefix-matched tools.
  const flat = textOf(element).replace(/\s+/g, ' ');
  assert.ok(flat.includes('屏蔽 1'));
  assert.ok(flat.includes('前缀命中 2'));
  assert.ok(flat.includes('极简模式'));
  assert.ok(flat.includes('仅自带工具'));

  // Interactive test: toggle read_pdf to kept, then click 清空额外保留 (must keep maid_ prefix).
  const afterToggleAndClear = await renderPanel(makeState(), [
    tree => {
      const seg = collect(tree, node => typeof node.type === 'function' && node.props?.ariaLabel === 'read_pdf 白名单策略')[0];
      if (seg === undefined) return false;
      seg.props.onChange('kept');
      return true;
    },
    tree => {
      const seg = collect(tree, node => typeof node.type === 'function' && node.props?.ariaLabel === 'read_pdf 白名单策略')[0];
      if (seg === undefined) return false;
      assert.equal(seg.props.value, 'kept');
      const clearBtn = collect(tree, node => node.type === 'button' && textOf(node).startsWith('清空额外保留'))[0];
      assert.equal(clearBtn.props.disabled, false);
      clearBtn.props.onClick();
      return true;
    },
  ]);
  const readPdfAfter = collect(afterToggleAndClear, node => typeof node.type === 'function' && node.props?.ariaLabel === 'read_pdf 白名单策略')[0];
  assert.equal(readPdfAfter.props.value, 'blocked');
  assert.ok(textOf(afterToggleAndClear).includes('maid_'), 'clearing extra keep preserves prefix rules');

  // Cluster header bulk toggle keeps editable global tools while skipping prefix-locked ones.
  const afterClusterKeep = await renderPanel(makeState(), [
    tree => {
      const clusterSeg = collect(tree, node => typeof node.type === 'function' && node.props?.ariaLabel === '全局 工具簇白名单策略')[0];
      if (clusterSeg === undefined) return false;
      clusterSeg.props.onChange('kept');
      return true;
    },
  ]);
  const readPdfCluster = collect(afterClusterKeep, node => typeof node.type === 'function' && node.props?.ariaLabel === 'read_pdf 白名单策略')[0];
  assert.equal(readPdfCluster.props.value, 'kept');

  // Chat mode (0 presetOwn) omits the pinned 预设自带工具 group entirely.
  const chatEl = await renderPanel(makeState({ id: 'chat', name: 'chat', presetOwn: [] }));
  assert.equal(collect(chatEl, node => typeof node.props?.className === 'string' && node.props.className.includes('is-pinned')).length, 0);
});

/* ------------------------------------------------------------------ */
/* Settings panel v3: analytics view and the compacted policy header   */
/* ------------------------------------------------------------------ */

function v3Row(overrides) {
  return {
    chars: 100,
    state: 'resident',
    configured: false,
    upstream: false,
    reserved: false,
    exempt: false,
    stale: false,
    active: false,
    visibleSessions: 10,
    callSessions: 5,
    rate: 0.5,
    ...overrides,
  };
}

function v3State() {
  const standardRows = [
    v3Row({ name: 'bash', chars: 1000, rate: 0.6, configured: true }),
    v3Row({ name: 'big_legacy', chars: 1500, rate: 0.03 }),
    v3Row({ name: 'read_pdf', chars: 500, state: 'deferred', rate: 0.5, active: true, configured: true }),
    v3Row({ name: 'univer_sheet', chars: 200, upstream: true, rate: null, visibleSessions: 0, callSessions: 0 }),
  ];
  const cordisRows = [v3Row({ name: 'bash', chars: 1000, rate: 0.6 })]
  const cluster = (id, name, rows) => ({
    id,
    name,
    builtin: id === 'core',
    tools: rows.map(row => ({ ...row })),
  })
  return {
    profile: { policyPath: '/tmp/tool-governance.json' },
    config: { updatedAt: '2026-12-04T11:32:00+08:00' },
    scan: { toolCount: 4, totalChars: 3200, sessions: 2 },
    presets: [
      {
        id: 'standard',
        name: 'standard',
        broken: false,
        configured: true,
        stalePreset: false,
        mode: 'governance',
        keep: [],
        keepPrefixes: [],
        presetOwn: [],
        warnings: [],
        activeAgents: 0,
        rows: standardRows,
        tools: [cluster('core', '核心工具', standardRows.slice(0, 2)), cluster('doc', '文档处理', standardRows.slice(2, 4))],
        catalog: {
          text: [
            '以下工具的完整定义未在本次会话中常驻，需要时再加载。',
            '',
            '- 多代理与工作流 [clusters: multi-agent]: subagent（委派任务）；subagent_fork（继承上下文）',
            '- PDF 解析 [clusters: pdf]: async_parse_pdf（后台提交）',
          ].join('\n'),
          chars: 120,
        },
        metrics: { toolCount: 4, totalChars: 3200, residentChars: 2500, deferredChars: 500, disabledChars: 0, upstreamChars: 200, catalogChars: 120, netSaving: 0.17 },
      },
      {
        id: 'cordis',
        name: 'cordis',
        broken: false,
        configured: true,
        stalePreset: false,
        mode: 'passthrough',
        keep: [],
        keepPrefixes: [],
        presetOwn: [],
        warnings: [],
        activeAgents: 0,
        rows: cordisRows,
        tools: [cluster('core', '核心工具', cordisRows)],
        catalog: { text: '', chars: 0 },
        metrics: { toolCount: 1, totalChars: 1000, residentChars: 1000, deferredChars: 0, disabledChars: 0, upstreamChars: 0, catalogChars: 0, netSaving: 0 },
      },
    ],
  }
}

test('presetStats covers governance, preset-only and passthrough and charges the catalog', () => {
  const entry = loadClient();
  const { presetStats } = entry.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() })).__test;
  const rows = [
    { name: 'bash', chars: 1000, state: 'resident' },
    { name: 'read_pdf', chars: 500, state: 'deferred' },
    { name: 'workflow', chars: 300, state: 'disabled' },
    { name: 'univer_sheet', chars: 200, state: 'resident', upstream: true },
    { name: 'legacy', chars: 999, state: 'deferred', stale: true },
  ];
  const preset = {
    mode: 'governance',
    rows,
    presetOwn: ['bash'],
    keep: [],
    keepPrefixes: [],
    catalog: { chars: 120 },
  };

  const gov = presetStats(preset, {
    mode: 'governance',
    tools: { read_pdf: 'deferred', workflow: 'disabled' },
    keep: [],
    keepPrefixes: [],
  });
  assert.equal(gov.residentChars, 1000);
  assert.equal(gov.deferredChars, 500);
  assert.equal(gov.deferredCount, 1);
  assert.equal(gov.disabledChars, 300);
  assert.equal(gov.upstreamChars, 200);
  assert.equal(gov.upstreamCount, 1);
  assert.equal(gov.totalChars, 1800, 'stale rows stay out of the budget');
  // The catalog itself is charged, so saving incl. catalog is lower than netSaving.
  const expectedWithCatalog = 1 - (gov.residentTokens + gov.catalogTokens) / gov.totalTokens;
  assert.ok(Math.abs(gov.withCatalogSaving - expectedWithCatalog) < 1e-9);
  assert.ok(gov.withCatalogSaving < gov.netSaving);
  assert.equal(gov.catalogStale, false, 'the saved deferred set matches the draft');

  const poi = presetStats({ ...preset, mode: 'preset-only' }, {
    mode: 'preset-only',
    tools: {},
    keep: ['read_pdf'],
    keepPrefixes: [],
  });
  // Upstream-managed rows are denied like any other global name outside the
  // preset view and keep-list (M4): the host's `presetOnlySets` has no upstream
  // exemption, so the preview must not leave them out of the blocked total.
  assert.equal(poi.residentChars, 1500, 'presetOwn ∪ keep stays resident');
  assert.equal(poi.disabledChars, 500, 'workflow (300) + upstream univer_sheet (200)');
  assert.equal(poi.disabledCount, 2);
  assert.equal(poi.upstreamChars, 0, 'preset-only has no upstream bucket');
  assert.equal(poi.catalogChars, 0);
  assert.equal(poi.withCatalogSaving, poi.netSaving);
  assert.equal(poi.catalogStale, false);

  const pass = presetStats({ ...preset, mode: 'passthrough' }, {
    mode: 'passthrough',
    tools: { workflow: 'disabled' },
    keep: [],
    keepPrefixes: [],
  });
  assert.equal(pass.residentChars, 1800, 'passthrough ignores stored tri-state');
  assert.equal(pass.deferredChars, 0);
  assert.equal(pass.disabledChars, 0);
  assert.equal(pass.netSaving, 0);
  assert.equal(pass.withCatalogSaving, 0);
  assert.equal(pass.catalogStale, false);

  const guarded = presetStats({
    mode: 'preset-only',
    rows: [
      { name: 'run_code', chars: 100, state: 'resident', reserved: true },
      { name: 'bash', chars: 500, state: 'resident' },
      { name: 'own_tool', chars: 30, state: 'resident', exempt: true },
    ],
    presetOwn: [],
    keep: [],
    keepPrefixes: [],
    catalog: { chars: 0 },
  }, {
    mode: 'preset-only',
    tools: {},
    keep: [],
    keepPrefixes: [],
  });
  assert.equal(guarded.disabledCount, 1);
  assert.equal(guarded.disabledChars, 500);
  assert.equal(guarded.residentChars, 130, 'reserved and exempt rows remain resident');
  const expectedGuardedSaving = 1 - guarded.residentTokens / guarded.totalTokens;
  assert.ok(Math.abs(guarded.netSaving - expectedGuardedSaving) < 1e-9);
});

test('preset-only keeps characters, item counts and row badges on one population', () => {
  const entry = loadClient();
  const api = entry.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() })).__test;
  const { presetStats, presetOnlyProjection } = api;
  // One kept upstream row is the case Review O2 missed: it used to add its
  // characters to `residentChars` while staying out of `residentCount`, so the
  // KPI numerator and its item count described different tool sets.
  const preset = {
    mode: 'preset-only',
    presetOwn: ['bash'],
    keep: ['kept_upstream'],
    keepPrefixes: [],
    rows: [
      { name: 'bash', chars: 1000, state: 'resident' },
      { name: 'kept_upstream', chars: 400, upstream: true, state: 'resident' },
      { name: 'read_pdf', chars: 300, state: 'resident' },
      { name: 'workflow', chars: 200, state: 'resident' },
    ],
    catalog: { chars: 0 },
  };
  const draft = { mode: 'preset-only', tools: {}, keep: ['kept_upstream'], keepPrefixes: [] };
  const stats = presetStats(preset, draft);
  const projection = presetOnlyProjection(preset, draft);

  assert.equal(projection.blockedCount, 2, 'read_pdf and workflow are cropped');
  assert.equal(projection.keptCount, 2, 'bash and the kept upstream row stay visible');
  // Kept and blocked divide the same croppable set, like `presetOnlyBlocked()`.
  assert.equal(projection.keptCount + projection.blockedCount, projection.total);
  // The projection is the single source of truth for the badge.
  assert.deepEqual(
    projection.rows.filter(row => row.blocked).map(row => row.name).sort(),
    ['read_pdf', 'workflow'],
  );

  // Characters and items now describe the same rows.
  assert.equal(stats.residentChars, 1000, 'a kept upstream row is not resident text');
  assert.equal(stats.residentCount, 1);
  assert.equal(stats.upstreamChars, 400, 'the kept upstream row keeps its own band');
  assert.equal(stats.upstreamCount, 1);
  assert.equal(stats.disabledChars, 500);
  assert.equal(stats.disabledCount, 2);
  // Every row this layer sees lands in exactly one band, so the stacked bar
  // adds up to the budget it divides by.
  assert.equal(
    stats.residentChars + stats.slimSavedChars + stats.deferredChars + stats.disabledChars + stats.upstreamChars,
    stats.budgetChars,
  );

  // Without a draft the saved keep-list must be used, not an empty one.
  const saved = presetStats(preset);
  assert.equal(saved.upstreamChars, 400, 'a draft that omits keep means "unchanged"');
  assert.equal(saved.disabledChars, 500);
});

test('v3 config view uses a preset dropdown, a mode segmented control and one summary strip', async () => {
  const element = await renderPanel(v3State());
  const topTabs = collect(element, node => node.props?.['data-top-tab'] !== undefined);
  assert.deepEqual(topTabs.map(node => node.props['data-top-tab']), ['config', 'stats']);
  assert.equal(topTabs[0].props['aria-selected'], true);
  assert.equal(topTabs[1].props['aria-selected'], false);

  const select = collect(element, node => node.type === 'select'
    && node.props?.['aria-label'] === '选择要配置的 Agent 预设')[0];
  assert.ok(select !== undefined, 'preset dropdown is missing');
  const options = collect(select, node => node.type === 'option');
  assert.equal(options.length, 2);
  assert.equal(textOf(options[0]), '标准模式');
  assert.equal(textOf(options[1]), '创造模式');

  const modeChip = collect(element, node => node.type === 'button' && node.props?.['aria-label'] === '切换工具治理')[0];
  assert.ok(modeChip !== undefined, 'mode toggle chip is missing');
  assert.equal(modeChip.props['data-top-mode'], 'on');
  assert.ok(textOf(modeChip).includes('治理'));

  // The five large KPI cards are gone; the compact summary sits inside the
  // sub-view navigation row, not in a full-width strip above the search box.
  assert.equal(collect(element, node => node.props?.className === 'dsh-tg-kpi').length, 0);
  const subnav = collect(element, node => node.props?.className === 'dsh-tg-subnav')[0];
  assert.ok(subnav !== undefined, 'sub-view navigation row is missing');
  assert.equal(collect(subnav, node => node.props?.className === 'dsh-tg-subnav-metrics').length, 1);
  assert.equal(collect(element, node => node.props?.className === 'dsh-tg-summary-strip').length, 0);
  const text = textOf(element).replace(/\s+/g, ' ');
  assert.ok(text.includes('常驻 825 （2500 字） · 净节省 17%'));
  assert.ok(text.includes('· 含目录'));
  assert.ok(text.includes('· 目录开销'));
  assert.ok(text.includes('按需 1 · 禁用 0 · 内置 1'));
  assert.ok(text.includes('查看统计 →'));
});

test('the scope bar uses compact-b single-row layout and keeps the tooltip hint', async () => {
  const scopeOf = tree => collect(tree, node => node.props?.className === 'dsh-tg-scope-inline')[0]

  const element = await renderPanel(v3State())
  const scope = scopeOf(element)
  assert.ok(scope !== undefined, 'compact inline scope bar is missing')
  assert.equal(scope.props['data-scope-layout'], 'compact-b')
  assert.equal(collect(scope, node => node.type === 'select' && node.props?.['aria-label'] === '选择要配置的 Agent 预设').length, 1)
  assert.equal(collect(scope, node => node.type === 'button' && node.props?.['aria-label'] === '切换工具治理').length, 1)
  assert.equal(collect(scope, node => node.type === 'select' && node.props?.['aria-label'] === '治理方式').length, 1)
  assert.equal(collect(scope, node => node.type === 'select' && node.props?.['aria-label'] === '子代理范围').length, 1)

  // Hint lives inside the compact hover tooltip, keeping vertical height minimal.
  const tip = collect(scope, node => node.props?.className === 'dsh-tg-info-pop')[0]
  assert.ok(tip !== undefined, 'inline info tooltip is missing')
  assert.ok(textOf(tip).includes('主会话与分叉子代理共用策略以保缓存'))

  // The inline scope bar stays single-row even when dirty (`（未保存）`) widens
  // the preset option text: right info tip must not wrap to a second line.
  const css = collect(element, node => node.type === 'style')
    .map(node => (Array.isArray(node.props?.children) ? node.props.children.join('') : String(node.props?.children ?? '')))
    .join('')
  assert.match(css, /\.dsh-tg-scope-inline\{[^}]*flex-wrap:nowrap/)
  assert.match(css, /\.dsh-tg-scope-inline-right\{[^}]*flex-shrink:0/)
  assert.match(css, /\.dsh-tg-ghost-select\.is-preset\{[^}]*flex:0 1 auto/)
  assert.match(css, /\.dsh-tg-info-pop\{[^}]*visibility:hidden/)

  // A stale preset cannot be configured, so it hides the toggle chip and selectors.
  const stale = v3State()
  stale.presets[0].stalePreset = true
  const staleElement = await renderPanel(stale)
  assert.equal(collect(staleElement, node => node.type === 'button' && node.props?.['aria-label'] === '切换工具治理').length, 0)
})

test('the second row follows the mode and hides the subagent field outside on-demand governance', async () => {
  const passthrough = await renderPanel(v3State(), [
    tree => {
      const chip = collect(tree, node => node.type === 'button' && node.props?.['aria-label'] === '切换工具治理')[0]
      if (chip === undefined) return false
      chip.props.onClick()
      return true
    },
  ])
  const passthroughChip = collect(passthrough, node => node.type === 'button' && node.props?.['aria-label'] === '切换工具治理')[0]
  assert.equal(passthroughChip.props['data-top-mode'], 'off')
  const passthroughTip = collect(passthrough, node => node.props?.className === 'dsh-tg-info-pop')[0]
  assert.ok(textOf(passthroughTip).includes('已直通：全量加载所有工具'))
  assert.equal(collect(passthrough, node => node.type === 'select' && node.props?.['aria-label'] === '治理方式').length, 0)
  assert.equal(collect(passthrough, node => node.type === 'select' && node.props?.['aria-label'] === '子代理范围').length, 0)

  const presetOnly = await renderPanel(v3State(), [
    tree => {
      const select = collect(tree, node => node.type === 'select' && node.props?.['aria-label'] === '治理方式')[0]
      if (select === undefined) return false
      select.props.onChange({ target: { value: 'preset-only' } })
      return true
    },
  ])
  assert.equal(collect(presetOnly, node => node.type === 'select' && node.props?.['aria-label'] === '治理方式').length, 1)
  assert.equal(collect(presetOnly, node => node.type === 'select' && node.props?.['aria-label'] === '子代理范围').length, 0)
})

test('the top level is two-state and governance remembers its strategy and draft', async () => {
  const modeChipOf = tree =>
    collect(tree, node => node.type === 'button' && node.props?.['aria-label'] === '切换工具治理')[0]
  const toggleMode = tree => {
    const chip = modeChipOf(tree)
    if (chip === undefined) return false
    chip.props.onClick()
    return true
  }
  const strategySelect = tree =>
    collect(tree, node => node.type === 'select' && node.props?.['aria-label'] === '治理方式')[0]

  const element = await renderPanel(v3State(), [
    // 开启 → 关闭: the strategy control and the governance sub-views disappear.
    tree => toggleMode(tree),
    tree => {
      assert.ok(textOf(tree).includes('直通模式不注册装载器'));
      assert.equal(collect(tree, node => node.props?.['data-gov-strategy'] !== undefined).length, 0);
      return toggleMode(tree);
    },
    // Back in governance, the draft (read_pdf deferred) is intact, then pick
    // the other strategy from the inline scope bar.
    tree => {
      assert.ok(textOf(tree).replace(/\s+/g, ' ').includes('按需 1'));
      const select = strategySelect(tree);
      if (select === undefined) return false;
      select.props.onChange({ target: { value: 'preset-only' } });
      return true;
    },
    tree => {
      assert.equal(collect(tree, node => node.props?.['data-pane'] === 'preset-only').length, 1);
      assert.equal(strategySelect(tree).props.value, 'preset-only');
      return toggleMode(tree);
    },
    tree => toggleMode(tree),
  ]);

  // A round trip restores preset-only rather than defaulting to on-demand.
  const text = textOf(element);
  assert.equal(collect(element, node => node.props?.['data-pane'] === 'preset-only').length, 1);
  assert.ok(text.includes('仅自带工具'));
  const chip = modeChipOf(element);
  assert.equal(chip.props['data-top-mode'], 'on');
});

test('a PTC root hides preset-only and converges a legacy preset-only record', async () => {
  const ptcState = v3State();
  ptcState.presets[0] = {
    ...ptcState.presets[0],
    mode: 'governance',
    presetUnsupported: true,
    view: 'ptc',
  };
  const converged = await renderPanel(ptcState);
  assert.ok(textOf(converged).includes('PTC 预设不支持仅自带工具隔离'));
  assert.equal(collect(converged, node => node.props?.['data-gov-strategy'] === 'preset-only').length, 0);

  // A record written before v1.32 still gets the downgrade note and a
  // one-click way back to on-demand disclosure.
  const legacyState = v3State();
  legacyState.presets[0] = {
    ...legacyState.presets[0],
    mode: 'preset-only',
    presetUnsupported: true,
    view: 'ptc',
  };
  const element = await renderPanel(legacyState, [
    tree => {
      const fix = collect(tree, node => node.type === 'button'
        && node.props?.['data-gov-strategy'] === 'governance')[0];
      if (fix === undefined) return false;
      fix.props.onClick();
      return true;
    },
  ]);
  const text = textOf(element);
  assert.ok(!text.includes('预设自带工具（只读）'));
  assert.ok(text.includes('工具列表'));
  assert.ok(text.includes('PTC 预设不支持仅自带工具隔离'));
});

test('saving after a strategy switch keeps the three-value schema and the draft tools', async () => {
  const state = v3State();
  const requests = [];
  const element = await renderPanel(state, [
    tree => {
      const select = collect(tree, node => node.type === 'select'
        && node.props?.['aria-label'] === '治理方式')[0];
      if (select === undefined) return false;
      select.props.onChange({ target: { value: 'preset-only' } });
      return true;
    },
    async tree => {
      const button = collect(tree, node => node.type === 'button'
        && textOf(node) === '保存')[0];
      if (button === undefined) return false;
      // The host now stores what the UI just sent; the save refresh reads it.
      state.presets[0].mode = 'preset-only';
      await button.props.onClick();
      return true;
    },
  ], {}, requests);
  assert.ok(element !== undefined);
  const put = requests.find(entry => entry.method === 'PUT'
    && entry.url.endsWith('/presets/standard'));
  assert.ok(put !== undefined, 'expected a PUT to /presets/standard');
  const body = JSON.parse(put.body);
  assert.equal(body.mode, 'preset-only');
  assert.deepEqual(body.tools, { read_pdf: 'deferred' });
  assert.deepEqual(body.keep, []);
  assert.deepEqual(body.keepPrefixes, []);
});

test('the governance subagent scope is a draft control, saved with the policy', async () => {
  const state = v3State();
  state.presets[0].subagents = 'fork-only';
  const requests = [];
  const selectOf = tree => collect(tree, node => node.type === 'select'
    && node.props?.['aria-label'] === '子代理范围')[0];
  const element = await renderPanel(state, [
    tree => {
      const select = selectOf(tree);
      if (select === undefined) return false;
      assert.equal(select.props.value, 'fork-only');
      assert.deepEqual(
        collect(select, node => node.type === 'option').map(option => textOf(option)),
        ['含分叉子代理', '含全部子代理'],
      );
      assert.ok(textOf(tree).includes('主会话与分叉子代理共用策略以保缓存'));
      select.props.onChange({ target: { value: 'all' } });
      return true;
    },
    async tree => {
      assert.equal(selectOf(tree).props.value, 'all');
      assert.ok(textOf(tree).includes('主会话与所有子代理共用本页策略'));
      assert.ok(textOf(tree).includes('策略未保存'));
      const save = collect(tree, node => node.type === 'button' && textOf(node) === '保存')[0];
      if (save === undefined) return false;
      // The host now stores what the UI just sent; the save refresh reads it.
      state.presets[0].subagents = 'all';
      await save.props.onClick();
      return true;
    },
  ], {}, requests);
  const put = requests.find(entry => entry.method === 'PUT' && entry.url.endsWith('/presets/standard'));
  assert.ok(put !== undefined, 'expected a PUT to /presets/standard');
  assert.equal(JSON.parse(put.body).subagents, 'all');
  assert.equal(selectOf(element).props.value, 'all');
});

test('the subagent scope hides outside on-demand governance and defaults to fork-only', async () => {
  const selectOf = tree => collect(tree, node => node.type === 'select'
    && node.props?.['aria-label'] === '子代理范围')[0];

  // `preset-only` already isolates every subagent, so the choice is not offered.
  const presetOnly = v3State();
  presetOnly.presets[0].mode = 'preset-only';
  const poElement = await renderPanel(presetOnly);
  assert.equal(selectOf(poElement), undefined);

  // Passthrough mode does nothing at all.
  const passthrough = v3State();
  passthrough.presets[0].mode = 'passthrough';
  const passElement = await renderPanel(passthrough);
  assert.equal(selectOf(passElement), undefined);

  // A governance preset without the field defaults to `fork-only`.
  const legacy = v3State();
  const legacyElement = await renderPanel(legacy);
  const select = selectOf(legacyElement);
  assert.ok(select !== undefined, 'the subagent scope is missing under governance');
  assert.equal(select.props.value, 'fork-only');
  assert.ok(textOf(legacyElement).includes('主会话与分叉子代理共用策略以保缓存'));
});

test('a governance round trip and 放弃改动 keep the subagent scope draft coherent', async () => {
  const state = v3State();
  state.presets[0].subagents = 'fork-only';
  const selectOf = tree => collect(tree, node => node.type === 'select'
    && node.props?.['aria-label'] === '子代理范围')[0];
  const element = await renderPanel(state, [
    tree => {
      const select = selectOf(tree);
      if (select === undefined) return false;
      select.props.onChange({ target: { value: 'all' } });
      return true;
    },
    tree => {
      assert.equal(selectOf(tree).props.value, 'all');
      // Switching to passthrough unmounts the field; the draft keeps `all`.
      const off = collect(tree, node => node.type === 'button' && node.props?.['aria-label'] === '切换工具治理')[0];
      if (off === undefined) return false;
      off.props.onClick();
      return true;
    },
    tree => {
      assert.equal(selectOf(tree), undefined);
      const on = collect(tree, node => node.type === 'button' && node.props?.['aria-label'] === '切换工具治理')[0];
      if (on === undefined) return false;
      on.props.onClick();
      return true;
    },
    tree => {
      assert.equal(selectOf(tree).props.value, 'all');
      assert.ok(textOf(tree).includes('策略未保存'));
      const discard = collect(tree, node => node.type === 'button' && textOf(node) === '撤销')[0];
      if (discard === undefined) return false;
      discard.props.onClick();
      return true;
    },
  ]);
  // Discard restores the saved snapshot, scope included, and hides the floating save bar.
  assert.equal(selectOf(element).props.value, 'fork-only');
  assert.equal(collect(element, node => node.props?.className === 'dsh-tg-float-bar').length, 0);
});

test('presetCanIsolate and defaultGovStrategy derive capability instead of preset ids', () => {
  // The label tables are functions so they re-translate after `apply` rebinds
  // `t`; evaluate them here.
  const { presetCanIsolate, defaultGovStrategy, topModeLabels, modeLabels, strategyLabels } =
    loadClient().factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() })).__test;
  assert.deepEqual(JSON.parse(JSON.stringify(topModeLabels())), { passthrough: '直通', governance: '治理' });
  assert.deepEqual(JSON.parse(JSON.stringify(modeLabels())), {
    passthrough: '直通',
    governance: '按需披露',
    'preset-only': '仅自带工具',
  });
  assert.equal(strategyLabels()['preset-only'], '仅自带工具（禁用其余扩展工具）');

  assert.equal(presetCanIsolate({}), true);
  assert.equal(presetCanIsolate({ presetUnsupported: true }), false);
  assert.equal(presetCanIsolate({ view: 'ptc' }), false);
  assert.equal(presetCanIsolate(undefined), false);

  assert.equal(defaultGovStrategy({ mode: 'governance', id: 'standard' }), 'governance');
  assert.equal(defaultGovStrategy({ mode: 'preset-only', id: 'minimal' }), 'preset-only');
  assert.equal(defaultGovStrategy({ mode: 'passthrough', id: 'minimal' }), 'preset-only');
  assert.equal(defaultGovStrategy({ mode: 'passthrough', id: 'cordis' }), 'governance');
  assert.equal(defaultGovStrategy(undefined), 'governance');
});

test('v3 analytics tab compares every active preset and can drill into one', async () => {
  const element = await renderPanel(v3State(), [
    // 1. Open 数据统计.
    tree => {
      const button = collect(tree, node => node.props?.['data-top-tab'] === 'stats')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
  ]);
  const select = collect(element, node => node.type === 'select'
    && node.props?.['aria-label'] === '选择统计分析的 Agent 预设')[0];
  assert.ok(select !== undefined, 'analytics scope selector is missing');
  const options = collect(select, node => node.type === 'option');
  assert.equal(options.length, 3);
  assert.ok(textOf(options[0]).includes('全部预设对比（2）'));

  let text = textOf(element);
  assert.ok(text.includes('活跃预设'));
  assert.ok(text.includes('已启用裁剪'));
  assert.ok(text.includes('1 / 2'));
  assert.ok(text.includes('最高含目录节省'));
  assert.ok(text.includes('（标准模式）'));
  assert.ok(text.includes('Agent 预设'));
  assert.ok(text.includes('目录开销'));
  assert.ok(text.includes('节省'));
  assert.ok(text.includes('分析'));
});

test('the analytics comparison uses the unified 直通 / 按需披露 / 仅自带工具 labels', async () => {
  const state = v3State();
  state.presets.push({
    ...state.presets[1],
    id: 'minimal',
    name: 'Minimal',
    mode: 'preset-only',
    presetOwn: ['bash'],
  });
  const element = await renderPanel(state, [
    tree => {
      const button = collect(tree, node => node.props?.['data-top-tab'] === 'stats')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
  ]);
  const text = textOf(element).replace(/\s+/g, ' ');
  assert.ok(text.includes('按需披露'));
  assert.ok(text.includes('仅自带工具'));
  assert.ok(text.includes('直通'));
  // The mode selector in the statistics view opts into the same vocabulary.
  const select = collect(element, node => node.type === 'select'
    && node.props?.['aria-label'] === '选择统计分析的 Agent 预设')[0];
  const options = collect(select, node => node.type === 'option');
  assert.ok(textOf(options[1]).includes('标准模式 · 按需披露'));
  assert.ok(options.some(option => textOf(option).includes('极简模式 · 仅自带工具')));
});

test('v3 single-preset analytics shows budget, diagnostics, clusters and Top 10', async () => {
  const element = await renderPanel(v3State(), [
    tree => {
      const button = collect(tree, node => node.props?.['data-top-tab'] === 'stats')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
    tree => {
      const button = collect(tree, node => node.props?.['aria-label'] === '分析 标准模式')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
  ]);

  const text = textOf(element).replace(/\s+/g, ' ');
  assert.ok(text.includes('常驻 Tokens'));
  assert.ok(text.includes('目录开销'));
  assert.ok(text.includes('· 净节省'), 'the metric strip carries the net saving');
  assert.ok(text.includes('· 含目录'), 'the metric strip carries the saving incl. catalog');
  assert.ok(collect(element, node => String(node.props?.['data-tg-tip'] ?? '').startsWith('分母为可治理估算 tokens')).length > 0,
    'the strip names its denominator in the tooltip');
  assert.ok(text.includes('可治理') && text.includes('内置自管'), 'the stacked bar splits the two populations');
  assert.ok(text.includes('内置自管 1 项 66'), 'the strip keeps the upstream band count and tokens');
  const stack = collect(element, node => node.props?.role === 'img'
    && String(node.props?.['aria-label'] ?? '').includes('占比条'))[0];
  assert.ok(stack !== undefined, 'stacked budget bar is missing');
  assert.ok(text.includes('big_legacy'));
  assert.ok(text.includes('切为按需'));
  assert.ok(text.includes('read_pdf'));
  assert.ok(text.includes('切为常驻'));
  assert.ok(text.includes('按工具簇分布'));
  assert.ok(text.includes('Top 10 最占 Tokens 工具'));
  assert.ok(text.includes('配置该预设 →'));
  assert.ok(!text.includes('当前图表基于「策略」中的未保存草稿实时计算'));
  const tipWithNativeChild = collect(element, node => typeof node.props?.['data-tg-tip'] === 'string'
    && collect(node, child => typeof child.props?.title === 'string').length > 0);
  assert.equal(tipWithNativeChild.length, 0, 'a data-tg-tip node must not wrap a child with its own native title tooltip');
});

test('the analytics view wears the policy view skeleton: tabpanel, scope bar, metric strip, pane', async () => {
  // The regression this guards: the analytics tabpanel used to be a bare
  // `role="tabpanel"` div, so its blocks sat flush against each other while
  // the policy view spaced them by 10px, and the metrics were a KPI card grid
  // the policy view does not have.
  const element = await renderPanel(v3State(), [
    tree => {
      const button = collect(tree, node => node.props?.['data-top-tab'] === 'stats')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
  ]);
  const panel = collect(element, node => node.props?.id === 'dsh-tg-panel-stats')[0];
  assert.ok(panel !== undefined, 'the analytics tabpanel is missing');
  assert.equal(panel.props.className, 'dsh-tg-tabpanel',
    'the analytics tabpanel must carry the same flex/gap container as the policy view');

  // Same three layers, same order: scope bar -> metric strip -> pane.
  const layers = collect(panel, node => ['dsh-tg-scope-inline', 'dsh-tg-subnav', 'dsh-tg-pane']
    .includes(node.props?.className)).map(node => node.props.className);
  assert.deepEqual([...new Set(layers)], ['dsh-tg-scope-inline', 'dsh-tg-subnav', 'dsh-tg-pane']);

  // No sub-tab row: analytics has nothing to switch between.
  assert.equal(collect(panel, node => node.props?.className === 'dsh-tg-subtabs').length, 0);
  assert.equal(collect(panel, node => node.props?.className === 'dsh-tg-subnav-metrics').length, 1);

  // The KPI card grid is gone.
  assert.equal(collect(element, node => node.props?.className === 'dsh-tg-stats-kpis').length, 0);
  assert.equal(collect(element, node => node.props?.className === 'dsh-tg-stat').length, 0);

  // The action button and the caveat bubble share the policy view's right-hand
  // slot instead of sitting loose next to the selector.
  const scope = collect(panel, node => node.props?.className === 'dsh-tg-scope-inline')[0];
  const right = collect(scope, node => node.props?.className === 'dsh-tg-scope-inline-right')[0];
  assert.ok(right !== undefined, 'the scope bar must keep a right-hand action slot');
  assert.equal(collect(right, node => node.props?.className === 'dsh-tg-info-tip').length, 1);
});

test('a diagnostics fix writes a draft and the analytics view says so', async () => {
  const element = await renderPanel(v3State(), [
    tree => {
      const button = collect(tree, node => node.props?.['data-top-tab'] === 'stats')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
    tree => {
      const button = collect(tree, node => node.props?.['aria-label'] === '分析 标准模式')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
    tree => {
      const button = collect(tree, node => node.type === 'button' && textOf(node) === '切为按需')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
  ]);
  const text = textOf(element).replace(/\s+/g, ' ');
  assert.ok(text.includes('当前图表基于「策略」中的未保存草稿实时计算'));
  // Back on 策略, the top tab must carry the unsaved dot.
  const dots = collect(element, node => node.props?.['data-top-tab'] === 'config');
  assert.equal(dots.length, 1);
});

test('a stale on-demand catalog shows a pending-save badge in the analytics views', async () => {
  const changeDraft = [
    tree => {
      const button = collect(tree, node => node.props?.['data-top-tab'] === 'stats')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
    tree => {
      const button = collect(tree, node => node.props?.['aria-label'] === '分析 标准模式')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
    tree => {
      const button = collect(tree, node => node.type === 'button' && textOf(node) === '切为按需')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
  ];

  // Single-preset view: both saving numbers plus the pending-save badge.
  const single = await renderPanel(v3State(), changeDraft);
  const singleText = textOf(single).replace(/\s+/g, ' ');
  assert.ok(singleText.includes('· 净节省'));
  assert.ok(singleText.includes('· 含目录'));
  assert.ok(singleText.includes('待保存'));

  // All-presets comparison: the stale cell and the top KPI carry the badge.
  const all = await renderPanel(v3State(), [
    ...changeDraft,
    tree => {
      const select = collect(tree, node => node.type === 'select'
        && node.props?.['aria-label'] === '选择统计分析的 Agent 预设')[0];
      if (select === undefined) return false;
      select.props.onChange({ target: { value: 'all' } });
      return true;
    },
  ]);
  const allText = textOf(all).replace(/\s+/g, ' ');
  assert.ok(allText.includes('最高含目录节省'), 'a mixed catalog/passthrough comparison uses the catalog-aware KPI label');
  assert.ok(allText.includes('待保存'), 'the stale comparison row marks the saved catalog value as pending');
  assert.match(allText, /\d+% \/ \d+%/, 'the single saving column carries both percentages');

  // A no-catalog preset that wins on saving incl. catalog must not be labelled
  // as the best net saving when another preset has a higher net saving.
  const mixed = v3State();
  const standardPreset = mixed.presets.find(item => item.id === 'standard');
  mixed.presets.push({
    ...standardPreset,
    id: 'lean',
    name: 'minimal',
    mode: 'preset-only',
    presetOwn: ['keep'],
    keep: [],
    keepPrefixes: [],
    catalog: { text: '', chars: 0 },
    rows: [
      v3Row({ name: 'keep', chars: 2640 }),
      v3Row({ name: 'blocked', chars: 360 }),
    ],
  });
  const mixedElement = await renderPanel(mixed, [
    tree => {
      const button = collect(tree, node => node.props?.['data-top-tab'] === 'stats')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
  ]);
  const mixedText = textOf(mixedElement).replace(/\s+/g, ' ');
  assert.ok(mixedText.includes('最高含目录节省'), 'the KPI stays catalog-aware even when the winner has no catalog');
  assert.ok(!mixedText.includes('最高净节省'));

  // Saved catalog=0 with a draft that adds on-demand tools: the catalog value
  // is unknown, so every surface shows "—" plus the pending-save marker.
  const emptyState = v3State();
  const emptyStandard = emptyState.presets.find(item => item.id === 'standard');
  emptyStandard.rows = emptyStandard.rows.map(row => row.name === 'read_pdf'
    ? { ...row, state: 'resident' }
    : row);
  emptyStandard.catalog = { text: '', chars: 0 };
  const emptySingle = await renderPanel(emptyState, changeDraft);
  assert.ok(textOf(emptySingle).replace(/\s+/g, ' ').includes('—'));
  assert.ok(textOf(emptySingle).includes('待保存'));
  const emptyAll = await renderPanel(emptyState, [
    ...changeDraft,
    tree => {
      const select = collect(tree, node => node.type === 'select'
        && node.props?.['aria-label'] === '选择统计分析的 Agent 预设')[0];
      if (select === undefined) return false;
      select.props.onChange({ target: { value: 'all' } });
      return true;
    },
  ]);
  const emptyAllText = textOf(emptyAll).replace(/\s+/g, ' ');
  assert.match(emptyAllText, /最高含目录节省\s*—/, 'the KPI uses a dash when the saved catalog is empty and stale');
  assert.ok(emptyAllText.includes('待保存'));

  // With no catalog anywhere, the label drops back to the single metric name.
  const passthroughState = v3State();
  passthroughState.presets = passthroughState.presets.filter(item => item.id === 'cordis');
  const passthrough = await renderPanel(passthroughState, [
    tree => {
      const button = collect(tree, node => node.props?.['data-top-tab'] === 'stats')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
  ]);
  const passthroughText = textOf(passthrough).replace(/\s+/g, ' ');
  assert.ok(passthroughText.includes('最高净节省'), 'no catalog means the net-saving label');
  assert.ok(!passthroughText.includes('最高含目录节省'));
});

test('a toast carries a close button that dismisses it', async () => {
  const element = await renderPanel(v3State(), [
    tree => {
      const button = collect(tree, node => node.type === 'button' && textOf(node) === '扫描工具')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
    tree => {
      const button = collect(tree, node => node.type === 'button'
        && node.props?.['aria-label'] === '关闭提示')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
  ]);
  const text = textOf(element).replace(/\s+/g, ' ');
  assert.ok(!text.includes('环境已重新扫描'), 'toast should be gone after closing');
  assert.equal(collect(element, node => node.props?.['aria-label'] === '关闭提示').length, 0);
});


test('filled primary controls use the host on-color label instead of a hard-coded white', async () => {
  const element = await renderPanel(v3State());
  const css = collect(element, node => node.type === 'style').map(node => node.props?.children?.join?.('') ?? '').join('');
  const primary = css.match(/\.dsh-tg-btn-primary\{[^}]*\}/)?.[0] ?? '';
  const pressed = css.match(/\.dsh-tg-seg-btn\[aria-pressed="true"\]\{[^}]*\}/)?.[0] ?? '';
  for (const rule of [primary, pressed]) {
    assert.ok(rule.includes('--dsw-alias-button-primary-fill'), 'filled control should fill with the button brand token');
    assert.ok(rule.includes('--dsw-alias-label-primary-foreground'), 'filled control should take the on-color label token');
    assert.ok(!rule.includes('color:#fff'), 'hard-coded white is invisible when the brand token is near-white');
  }
});

test('an unsaved profile says so in the footer instead of claiming parity with a saved policy', async () => {
  const state = v3State();
  state.config = { ...state.config, exists: false, updatedAt: null };
  const element = await renderPanel(state, [
    tree => {
      const skip = collect(tree, node => node.type === 'button'
        && textOf(node).includes('跳过'))[0];
      if (skip === undefined) return false;
      skip.props.onClick();
      return true;
    },
  ]);
  const text = textOf(element).replace(/\s+/g, ' ');
  assert.ok(text.includes('尚未保存配置'));
  assert.ok(!text.includes('与已保存策略一致'));
});

function renderableClient() {
  const entry = loadClient();
  const React = {
    Fragment: 'fragment',
    createElement(type, props, ...children) {
      return { type, props: { ...(props ?? {}), children: children.flat(Infinity) } };
    },
    useState(initial) { return [initial, () => {}]; },
    useEffect() {},
    useMemo(fn) { return fn(); },
    useCallback(fn) { return fn; },
    useRef(value) { return { current: value }; },
  };
  const exported = entry.factory(name => {
    if (name === 'react') return React;
    throw new Error(`unexpected require: ${name}`);
  });
  return exported.__test;
}

const SAMPLE_CATALOG = [
  '以下工具的完整定义未在本次会话中常驻，需要时再加载。',
  '',
  '- 多代理与工作流 [clusters: multi-agent]: subagent（委派任务）；subagent_fork（继承上下文）',
  '- PDF 解析 [clusters: pdf]: async_parse_pdf（后台提交）',
].join('\n');

test('catalog preview renders markdown and falls back to raw text', () => {
  const { CatalogPreview } = renderableClient();

  const raw = CatalogPreview({ text: SAMPLE_CATALOG, mode: 'raw' });
  assert.equal(raw.type, 'pre');
  assert.ok(textOf(raw).includes('- 多代理与工作流'));

  const markdown = CatalogPreview({ text: SAMPLE_CATALOG, mode: 'markdown' });
  assert.equal(markdown.props['data-preview-mode'], 'markdown');
  assert.equal(collect(markdown, node => node.type === 'ul').length, 1);
  assert.equal(collect(markdown, node => node.type === 'li').length, 2);
  assert.equal(collect(markdown, node => node.type === 'code').length, 2, 'cluster tags render as code');
  const text = textOf(markdown).replace(/\s+/g, ' ');
  assert.ok(text.includes('多代理与工作流'));
  assert.ok(text.includes('[clusters: multi-agent]'));
  assert.ok(!text.includes('- 多代理'), 'bullet marker should be consumed');
  assert.equal(CatalogPreview({ text: '', mode: 'markdown' }).type, 'p');
});

test('markdown rendering handles headings, inline spans and paragraphs', () => {
  const { renderMarkdown } = renderableClient();
  const blocks = renderMarkdown('## 标题\n\n正文 **加粗** 与 `code`\n\n- 一\n- 二');
  const flat = blocks.map(block => textOf(block)).join(' ');
  assert.ok(flat.includes('标题'));
  assert.ok(flat.includes('加粗'));
  assert.ok(flat.includes('code'));
  assert.equal(blocks.filter(block => block.type === 'div').length, 1, 'heading block');
  assert.equal(blocks.filter(block => block.type === 'p').length, 1, 'paragraph block');
  assert.equal(blocks.filter(block => block.type === 'ul').length, 1);
  assert.equal(collect(blocks, node => node.type === 'li').length, 2);
});

test('tool rows carry a labelled column header, number tooltips and a badge column', async () => {
  const element = await renderPanel(v3State());
  assert.equal(element.props?.['data-tg-scope'], '', 'the panel root carries the tooltip scope');

  const header = collect(element, node => String(node.props?.className ?? '').includes('dsh-tg-tool-head'))[0];
  assert.ok(header !== undefined, 'column header is missing');
  const heads = collect(header, node => String(node.props?.className ?? '').includes('dsh-tg-col-head'));
  assert.deepEqual(heads.map(node => textOf(node)), ['工具', 'Tokens', '使用率', '状态', '加载方式']);
  const tokensHead = heads.find(node => textOf(node) === 'Tokens');
  assert.ok(tokensHead.props?.['data-tg-tip']?.includes('工具定义估算 tokens'));
  assert.equal(tokensHead.props.title, undefined, 'Tokens header must not also trigger the native title tooltip');
  assert.ok(heads.every(node => typeof node.props?.['data-tg-tip'] === 'string' && node.props['data-tg-tip'].length > 0),
    'every tool-table header uses the custom tooltip');
  assert.equal(heads.filter(node => node.props.title !== undefined).length, 0,
    'no header keeps a native title alongside the custom tooltip');
  const usageHead = heads.find(node => textOf(node) === '使用率');
  assert.ok(usageHead.props?.['data-tg-tip']?.includes('可见或调用过该工具'));
  assert.match(source, /\.dsh-tg-tool-head\{[^}]*position:sticky/);

  const numbers = collect(element, node => node.props?.className === 'dsh-tg-num');
  assert.ok(numbers.some(node => String(node.props['data-tg-tip']).includes('工具定义约')));
  const usageCell = numbers.find(node => String(node.props?.['data-tg-tip']).includes('使用率：'));
  assert.ok(usageCell !== undefined, 'usage-rate cells use the custom tooltip');
  assert.equal(usageCell.props.title, undefined, 'usage-rate cells must not keep the native title');
  assert.ok(usageCell.props['data-tg-tip'].includes('个会话可见或调用过'));

  const nameCell = collect(element, node => node.props?.className === 'dsh-tg-tool-name-cell')[0];
  assert.equal(collect(nameCell, node => node.props?.className === 'dsh-tg-tool-badges').length, 0,
    'badges must not sit inside the name cell');

  const upstreamRow = collect(element, node => node.props?.className === 'dsh-tg-tool')
    .find(row => textOf(row).includes('univer_sheet'));
  assert.ok(upstreamRow !== undefined);
  const upstreamBadges = collect(upstreamRow, node => node.props?.className === 'dsh-tg-tool-badges');
  assert.equal(upstreamBadges.length, 1, 'badge column should still occupy its grid slot');
  assert.equal(textOf(upstreamBadges[0]), '自管', 'upstream rows carry the 自管 badge');
  assert.equal(
    collect(upstreamBadges[0], node => node.props?.key === 'upstream')[0].props.title,
    '自管：上游自管，由宿主按技能/状态放行，不受本插件按需折叠治理',
  );
});

test('floating tooltips position inside the viewport and no longer use a clipped pseudo-element', () => {
  const { floatingTipPosition } = renderableClient();
  const rect = { left: 400, right: 480, top: 100, bottom: 120 };
  const tip = { width: 278, height: 60 };
  const viewport = { width: 800, height: 600 };
  const assertPlace = (actual, expected, message) => {
    assert.equal(actual.left, expected.left, message);
    assert.equal(actual.top, expected.top, message);
  };
  assertPlace(floatingTipPosition(rect, tip, viewport), { left: 202, top: 32 });
  assertPlace(floatingTipPosition(rect, tip, viewport, 'left'), { left: 400, top: 32 });
  assertPlace(floatingTipPosition(rect, tip, viewport, 'below'), { left: 202, top: 128 });
  assertPlace(
    floatingTipPosition({ left: -100, right: -20, top: 10, bottom: 30 }, tip, viewport, 'left below'),
    { left: 8, top: 38 },
    'the bubble is clamped to the viewport and flips back below when there is no room above',
  );
  assertPlace(
    floatingTipPosition({ left: 500, right: 600, top: 570, bottom: 590 }, tip, viewport, 'below'),
    { left: 322, top: 502 },
    'a bubble without room below flips above the trigger',
  );
  assert.ok(!source.includes('[data-tg-tip]::after'), 'the clipping CSS pseudo-element is gone');
  assert.ok(source.includes('.dsh-tg-floating-tip{position:fixed'), 'tooltips use a fixed body-level layer');
});

test('floating tooltip layer follows pointer events, live text updates and removes itself', () => {
  const documentListeners = new Map();
  const windowListeners = new Map();
  const addListener = (store, type, fn) => {
    const list = store.get(type) ?? [];
    list.push(fn);
    store.set(type, list);
  };
  const removeListener = (store, type, fn) => {
    const list = store.get(type) ?? [];
    const index = list.indexOf(fn);
    if (index >= 0) list.splice(index, 1);
    if (list.length === 0) store.delete(type);
  };
  let observerCallback = null;
  class FakeMutationObserver {
    constructor(callback) {
      this.callback = callback;
    }

    observe(target) {
      this.target = target;
      observerCallback = this.callback;
    }

    disconnect() {
      if (observerCallback === this.callback) observerCallback = null;
    }
  }
  const makeNode = tag => ({
    tagName: tag.toUpperCase(),
    id: '',
    className: '',
    textContent: '',
    style: {},
    attributes: {},
    children: [],
    parentNode: null,
    parentElement: null,
    isConnected: false,
    offsetWidth: 100,
    offsetHeight: 40,
    setAttribute(name, value) { this.attributes[name] = String(value); },
    getAttribute(name) { return this.attributes[name] ?? null; },
    removeAttribute(name) { delete this.attributes[name]; },
    appendChild(child) {
      child.parentNode = this;
      child.parentElement = this;
      child.isConnected = true;
      this.children.push(child);
      return child;
    },
    remove() {
      if (this.parentNode !== null) {
        const index = this.parentNode.children.indexOf(this);
        if (index >= 0) this.parentNode.children.splice(index, 1);
      }
      this.parentNode = null;
      this.parentElement = null;
      this.isConnected = false;
    },
    getBoundingClientRect() { return { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }; },
  });
  const body = makeNode('body');
  const document = {
    body,
    getElementById(id) { return this.body.children.find(node => node.id === id) ?? null; },
    createElement: makeNode,
    addEventListener: (type, fn) => addListener(documentListeners, type, fn),
    removeEventListener: (type, fn) => removeListener(documentListeners, type, fn),
  };
  const window = {
    innerWidth: 800,
    innerHeight: 600,
    addEventListener: (type, fn) => addListener(windowListeners, type, fn),
    removeEventListener: (type, fn) => removeListener(windowListeners, type, fn),
  };
  const entry = loadClient({ window, document, MutationObserver: FakeMutationObserver });
  const React = {
    createElement() { return {}; },
    useState(value) { return [value, () => {}]; },
    useEffect() {},
    useMemo(fn) { return fn(); },
    useCallback(fn) { return fn; },
    useRef(value) { return { current: value }; },
  };
  const exported = entry.factory(name => {
    if (name === 'react') return React;
    throw new Error(`unexpected require: ${name}`);
  });
  const trigger = {
    isConnected: true,
    attributes: { 'data-tg-tip': '旧提示', 'data-tg-tip-pos': 'below' },
    getAttribute(name) { return this.attributes[name] ?? null; },
    setAttribute(name, value) { this.attributes[name] = String(value); },
    removeAttribute(name) { delete this.attributes[name]; },
    closest(selector) {
      if (selector === '[data-tg-tip]') return this;
      if (selector === '[data-tg-scope]') return {};
      return null;
    },
    matches() { return true; },
    contains() { return false; },
    getBoundingClientRect() { return { left: 100, right: 140, top: 100, bottom: 120, width: 40, height: 20 }; },
  };
  const emit = (store, type, event) => {
    for (const fn of [...(store.get(type) ?? [])]) fn(event);
  };
  const handle = exported.__test.installFloatingTips();
  const tip = document.getElementById('dsh-tg-floating-tip');
  assert.ok(tip !== null, 'the tooltip layer is mounted on body');
  assert.equal(tip.parentNode, body);
  assert.equal(tip.getAttribute('role'), 'tooltip');

  emit(documentListeners, 'pointerover', { target: trigger });
  assert.equal(tip.style.visibility, 'visible');
  assert.equal(tip.textContent, '旧提示');
  assert.equal(tip.style.left, '40px');
  assert.equal(tip.style.top, '128px');
  assert.ok(String(trigger.attributes['aria-describedby']).includes('dsh-tg-floating-tip'));

  trigger.attributes['data-tg-tip'] = '新提示';
  assert.equal(typeof observerCallback, 'function', 'the visible tooltip watches its trigger text');
  observerCallback();
  assert.equal(tip.textContent, '新提示');

  emit(documentListeners, 'pointerout', { target: trigger, relatedTarget: null });
  assert.equal(tip.style.visibility, 'hidden');
  assert.equal(trigger.attributes['aria-describedby'], undefined);
  assert.equal(observerCallback, null);

  emit(documentListeners, 'pointerover', { target: trigger });
  trigger.isConnected = false;
  emit(windowListeners, 'scroll', {});
  assert.equal(tip.style.visibility, 'hidden', 'a removed trigger does not strand the bubble in the viewport corner');

  handle.dispose();
  assert.equal(document.getElementById('dsh-tg-floating-tip'), null);
  assert.equal(documentListeners.size, 0);
  assert.equal(windowListeners.size, 0);
});

test('analytics usage tooltips sit inside the scope root and use the custom layer', async () => {
  const element = await renderPanel(v3State(), [
    tree => {
      const tab = collect(tree, node => node.props?.['data-top-tab'] === 'stats')[0];
      if (tab === undefined) return false;
      tab.props.onClick();
      return true;
    },
    tree => {
      const select = collect(tree, node => node.type === 'select'
        && node.props?.['aria-label'] === '选择统计分析的 Agent 预设')[0];
      if (select === undefined) return false;
      select.props.onChange({ target: { value: 'standard' } });
      return true;
    },
  ]);
  assert.equal(element.props?.['data-tg-scope'], '');
  const headers = collect(element, node => node.type === 'th'
    && String(node.props?.['data-tg-tip']).startsWith('使用率 ='));
  const cells = collect(element, node => node.type === 'td'
    && String(node.props?.['data-tg-tip']).startsWith('使用率：'));
  assert.ok(headers.length > 0, 'analytics usage headers use data-tg-tip');
  assert.ok(cells.length > 0, 'analytics usage cells use data-tg-tip');
  assert.ok([...headers, ...cells].every(node => node.props.title === undefined),
    'analytics usage tips do not duplicate the native title');
});

test('the status column renders only 豁免 and 自管, never session-level loaded or stale badges', async () => {
  const rows = [
    // Deferred and unlocked by some other live session: the panel cannot
    // attribute that to any one conversation, so no badge may appear.
    v3Row({ name: 'read_pdf', chars: 500, state: 'deferred', active: true, configured: true, loaded: true }),
    // A configured name the registry no longer has: surfaced by 清理失效（N）.
    v3Row({ name: 'gone', chars: 0, state: 'deferred', configured: true, stale: true }),
    v3Row({ name: 'univer_sheet', chars: 200, upstream: true, rate: null, visibleSessions: 0, callSessions: 0 }),
    v3Row({ name: 'own_tool', chars: 100, exempt: true }),
  ];
  const element = await renderPanel({
    profile: { policyPath: '/tmp/tool-governance.json' },
    config: { updatedAt: '2026-12-06T19:00:00+08:00' },
    scan: { toolCount: 4, totalChars: 800, sessions: 2 },
    presets: [{
      id: 'standard',
      name: 'standard',
      broken: false,
      configured: true,
      stalePreset: false,
      mode: 'governance',
      keep: [],
      keepPrefixes: [],
      presetOwn: [],
      warnings: [],
      activeAgents: 2,
      rows,
      tools: [{ id: 'mixed', name: '混合', builtin: false, tools: rows.map(row => ({ ...row })) }],
      catalog: { text: '', chars: 0 },
      metrics: { toolCount: 4, totalChars: 800, residentChars: 0, deferredChars: 500, disabledChars: 0, upstreamChars: 200, catalogChars: 0, netSaving: 1 },
    }],
  });

  const badgeCells = collect(element, node => node.props?.className === 'dsh-tg-tool-badges');
  // Stale rows (e.g. `gone`) are hidden from the active tool list; only live
  // rows remain (`read_pdf`, `univer_sheet`, `own_tool`).
  assert.equal(badgeCells.length, 3);
  assert.equal(textOf(badgeCells[0]), '');
  assert.equal(textOf(badgeCells[1]), '自管');
  const exemptTrigger = collect(badgeCells[2], node => node.props?.className === 'dsh-tg-tip-trigger')[0];
  const exemptPopover = collect(badgeCells[2], node => node.props?.role === 'tooltip')[0];
  assert.equal(textOf(exemptTrigger), '豁免');
  assert.ok(textOf(exemptPopover).includes('自有层，实际常驻'));
  assert.ok(textOf(exemptPopover).includes('豁免：注册在 agent 自有层，不受本插件治理'));
  assert.equal(collect(element, node => node.props?.className === 'dsh-tg-tool-name' && textOf(node) === 'gone').length, 0);
  assert.equal(collect(element, node => textOf(node) === '已加载').length, 0);
  assert.equal(collect(element, node => textOf(node) === '已失效').length, 0);

  const heads = collect(element, node => String(node.props?.className ?? '').includes('dsh-tg-col-head'));
  assert.equal(heads.find(node => textOf(node) === '工具').props['data-tg-tip'], '工具名；右侧标签标注豁免 / 自管');
  assert.equal(heads.find(node => textOf(node) === '工具').props.title, undefined);
  assert.equal(
    heads.find(node => textOf(node) === '状态').props['data-tg-tip'],
    '豁免：agent 自有层，不受本插件治理；自管：上游自管，由宿主按技能/状态放行',
  );
  // The stale row stays discoverable through the bulk action, its count, and its hover popover.
  assert.ok(textOf(element).includes('清理失效（1）'));
  assert.ok(textOf(element).includes('gone'));
});

/**
 * Render the summary editor in isolation. The panel harness stops at child
 * components, so the editor's own controls need their own hook runtime.
 */
async function renderStudio(summariesData, rows) {
  let cursor = 0;
  let mounted = false;
  let dirty = false;
  const slots = [];
  const deps = new Map();
  const memos = new Map();
  const effects = [];
  const entry = loadClient({
    fetch: async url => {
      const target = String(url)
      const body = target.endsWith('/summaries') ? summariesData : {};
      return { ok: true, status: 200, text: async () => JSON.stringify(body) };
    },
  });
  const React = {
    Fragment: 'fragment',
    createElement(type, props, ...children) {
      return { type, props: { ...(props ?? {}), children: children.flat(Infinity) } };
    },
    useState(initial) {
      const index = cursor++;
      if (!mounted) slots[index] = { value: typeof initial === 'function' ? initial() : initial };
      const slot = slots[index];
      return [slot.value, next => {
        const value = typeof next === 'function' ? next(slot.value) : next;
        if (!Object.is(value, slot.value)) {
          slot.value = value;
          dirty = true;
        }
      }];
    },
    useEffect(fn, list) {
      const index = cursor++;
      const previous = deps.get(index);
      const changed = previous === undefined
        || list === undefined
        || list.length !== previous.length
        || list.some((item, position) => !Object.is(item, previous[position]));
      if (changed) {
        deps.set(index, list === undefined ? undefined : [...list]);
        effects.push({ index, fn });
      }
    },
    useMemo(fn, list) {
      const index = cursor++;
      const previous = memos.get(index);
      const changed = previous === undefined || list === undefined
        || list.length !== previous.list.length
        || list.some((item, position) => !Object.is(item, previous.list[position]));
      if (!changed) return previous.value;
      const value = fn();
      memos.set(index, { value, list: list === undefined ? [] : [...list] });
      return value;
    },
    useCallback(fn, list) {
      return React.useMemo(() => fn, list);
    },
    useRef(initial) {
      const index = cursor++;
      if (!mounted) slots[index] = { current: initial };
      return slots[index];
    },
  };
  const exported = entry.factory(name => {
    if (name === 'react') return React;
    throw new Error(`unexpected require: ${name}`);
  });
  const Studio = exported.__test.SummaryStudio;
  let element;
  for (let round = 0; round < 12; round += 1) {
    cursor = 0;
    element = Studio({
      preset: { id: 'standard', catalog: { chars: 120 } },
      rows,
      catalog: { chars: 120, text: '' },
      onDirtyChange() {},
      onSaved() {},
      actionsRef: { current: null },
    });
    mounted = true;
    for (const { fn } of effects.splice(0)) fn();
    await new Promise(resolve => setTimeout(resolve, 0));
    if (!dirty) break;
    dirty = false;
  }
  return element;
}

test('the summary editor shows the tier switch and a per-row re-draft', async () => {
  const rows = [{
    name: 'read_pdf',
    chars: 500,
    state: 'deferred',
    configured: true,
    upstream: false,
    reserved: false,
    exempt: false,
    stale: false,
    summary: '按页分块读取 PDF 正文',
  }];
  const tiers = [
    { id: 'compact', label: '紧凑', max: 14, batch: 24, maxTokens: 1200, descriptionChars: 600 },
    { id: 'standard', label: '标准', max: 30, batch: 24, maxTokens: 1600, descriptionChars: 900 },
    { id: 'detailed', label: '详细', max: 90, batch: 12, maxTokens: 3200, descriptionChars: 1200 },
  ];
  const element = await renderStudio({
    entries: {},
    draft: { enabled: true, provider: 'deepseek', model: 'deepseek-chat', source: 'profile', lengthTier: 'detailed', tiers },
  }, rows);

  const buttons = collect(element, node => node.type === 'button');
  const tierButtons = buttons.filter(button => ['紧凑', '标准', '详细'].includes(textOf(button)));
  assert.deepEqual(tierButtons.map(textOf), ['紧凑', '标准', '详细']);
  assert.equal(tierButtons[0].props['aria-pressed'], false);
  assert.equal(tierButtons[2].props['aria-pressed'], true);
  // The numbers come from the active tier, not from a hardcoded 24.
  assert.ok(textOf(element).includes('90 字以内 · 12 条/批'));

  // The auxiliary-model source is labelled explicitly in the selector.
  const auxiliary = await renderStudio({
    entries: {},
    draft: { enabled: true, provider: 'deepseek', model: 'deepseek-chat', source: 'auxiliary', lengthTier: 'standard', tiers },
  }, rows);
  assert.equal(
    collect(auxiliary, node => node.type === 'option' && textOf(node) === '跟随 DSH 辅助模型（deepseek / deepseek-chat）').length,
    1,
    'the selector shows when the drafting route comes from the DSH auxiliary model',
  );

  const redrafts = buttons.filter(button => textOf(button) === '重起草');
  assert.equal(redrafts.length, 1);
  assert.equal(redrafts[0].props.disabled, false);
  assert.match(String(redrafts[0].props.title), /deepseek/u);

  // Without a usable route the row button is inert instead of failing silently.
  const inert = await renderStudio({
    entries: {},
    draft: { enabled: false, source: 'none', reason: 'llm service unavailable', lengthTier: 'standard', tiers },
  }, rows);
  const inertRedraft = collect(inert, node => node.type === 'button' && textOf(node) === '重起草');
  assert.equal(inertRedraft.length, 1);
  assert.equal(inertRedraft[0].props.disabled, true);
});

function initState({ exists = false, scanned = false } = {}) {
  const row = (name, chars, extra = {}) => ({
    name,
    chars,
    state: 'resident',
    configured: false,
    upstream: false,
    reserved: false,
    exempt: false,
    stale: false,
    active: false,
    visibleSessions: 2,
    callSessions: 1,
    rate: 0.5,
    ...extra,
  });
  const preset = (id, name, extra = {}) => ({
    id,
    name,
    broken: false,
    configured: exists,
    stalePreset: false,
    mode: 'passthrough',
    keep: [],
    keepPrefixes: [],
    presetOwn: [],
    warnings: [],
    activeAgents: 0,
    rows: [],
    tools: [],
    catalog: { text: '', chars: 0 },
    metrics: {
      toolCount: 0, totalChars: 0, residentChars: 0, deferredChars: 0,
      disabledChars: 0, upstreamChars: 0, catalogChars: 0, netSaving: 0,
    },
    ...extra,
  });
  const standardRows = [
    row('bash', 900),
    row('workflow', 1200),
    row('tiny', 80),
    row('univer_exec', 700, { upstream: true }),
    row('agent_own', 500, { exempt: true }),
    row('gone', 400, { stale: true }),
  ];
  return {
    profile: { policyPath: '/tmp/tool-governance.json' },
    config: { schemaVersion: 1, updatedAt: null, exists, corrupt: false },
    policy: { schemaVersion: 1, presets: {} },
    scan: {
      scanned,
      at: scanned ? '2026-12-04T00:00:00.000Z' : null,
      available: true,
      sessions: scanned ? 400 : 0,
      toolCount: scanned ? 8 : 0,
      totalChars: scanned ? 3780 : 0,
    },
    warnings: [],
    presets: [
      preset('standard', 'Standard', { rows: standardRows }),
      preset('minimal', 'Minimal', { presetOwn: ['bash'], rows: standardRows }),
      preset('cordis', 'Cordis', { rows: standardRows }),
    ],
  };
}

test('the wizard recommends governance only for known presets, deferring tools above the baseline', () => {
  const exported = loadClient().factory(name => {
    if (name === 'react') return { createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() };
    throw new Error(`unexpected require: ${name}`);
  });
  const { recommendedPolicy, RECOMMENDED_DEFERRED_CHARS, RECOMMENDED_MODES } = exported.__test;
  const norm = value => JSON.parse(JSON.stringify(value));
  assert.equal(RECOMMENDED_DEFERRED_CHARS, 300);
  assert.deepEqual(norm(RECOMMENDED_MODES), { standard: 'governance', 'claude-code': 'governance', ptc: 'governance', chat: 'preset-only', minimal: 'preset-only' });

  const state = initState({ scanned: true });
  const rows = state.presets[0].rows;
  const governed = recommendedPolicy({ id: 'standard', rows });
  assert.equal(governed.mode, 'governance');
  // Only the two ordinary rows at or above 300 characters are deferred:
  // upstream-managed, exempt, stale and small tools are left alone.
  assert.deepEqual(norm(governed.tools), { bash: 'deferred', workflow: 'deferred' });

  assert.deepEqual(norm(recommendedPolicy({ id: 'chat', rows })), { mode: 'preset-only', tools: {} });
  assert.deepEqual(norm(recommendedPolicy({ id: 'minimal', rows })), { mode: 'preset-only', tools: {} });
  assert.deepEqual(norm(recommendedPolicy({ id: 'cordis', rows })), { mode: 'passthrough', tools: {} });
  assert.deepEqual(norm(recommendedPolicy({ id: 'custom-preset', rows })), { mode: 'passthrough', tools: {} });
  assert.deepEqual(norm(recommendedPolicy(undefined)), { mode: 'passthrough', tools: {} });
});

test('recommendedPolicy prioritizes usage frequency when visibleSessions >= 3 and falls back to chars < 3', () => {
  const exported = loadClient().factory(name => {
    if (name === 'react') return { createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() };
    throw new Error(`unexpected require: ${name}`);
  });
  const {
    recommendedPolicy,
    RECOMMENDED_MIN_VISIBLE_SESSIONS,
    RECOMMENDED_RESIDENT_MIN_RATE,
  } = exported.__test;
  const norm = value => JSON.parse(JSON.stringify(value));
  assert.equal(RECOMMENDED_MIN_VISIBLE_SESSIONS, 3);
  assert.equal(RECOMMENDED_RESIDENT_MIN_RATE, 0.2);

  const makeRow = (name, chars, extra = {}) => ({
    name,
    chars,
    state: 'resident',
    upstream: false,
    reserved: false,
    exempt: false,
    stale: false,
    visibleSessions: null,
    callSessions: null,
    rate: null,
    ...extra,
  });

  const rows = [
    // High sample + high frequency long tool -> stays resident.
    makeRow('frequent_long', 2400, { visibleSessions: 10, callSessions: 6, rate: 0.6 }),
    // Boundary: exactly 3 sessions & rate === 0.2 -> stays resident.
    makeRow('boundary_resident', 1200, { visibleSessions: 3, callSessions: 1, rate: 0.2 }),
    // High sample + low frequency short tool (< 300 chars) -> deferred to reduce sparse-model noise.
    makeRow('rare_short', 120, { visibleSessions: 5, callSessions: 0, rate: 0 }),
    // Boundary: 3 sessions & rate < 0.2 -> deferred.
    makeRow('boundary_deferred', 180, { visibleSessions: 3, callSessions: 0, rate: 0.19 }),
    // Low sample (< 3) -> falls back to chars >= 300.
    makeRow('low_sample_long', 500, { visibleSessions: 2, callSessions: 2, rate: 1 }),
    makeRow('low_sample_short', 150, { visibleSessions: 2, callSessions: 0, rate: 0 }),
    // Missing sample (null) -> falls back to chars >= 300.
    makeRow('no_sample_long', 300, { visibleSessions: null, rate: null }),
    makeRow('no_sample_short', 299, { visibleSessions: null, rate: null }),
    // Exempt / reserved / upstream / stale -> never deferred even with high sample & rate 0.
    makeRow('reserved_tool', 1000, { reserved: true, visibleSessions: 10, rate: 0 }),
    makeRow('exempt_tool', 1000, { exempt: true, visibleSessions: 10, rate: 0 }),
    makeRow('upstream_tool', 1000, { upstream: true, visibleSessions: 10, rate: 0 }),
    makeRow('stale_tool', 1000, { stale: true, visibleSessions: 10, rate: 0 }),
  ];

  const governed = recommendedPolicy({ id: 'standard', rows });
  assert.equal(governed.mode, 'governance');
  assert.deepEqual(norm(governed.tools), {
    rare_short: 'deferred',
    boundary_deferred: 'deferred',
    low_sample_long: 'deferred',
    no_sample_long: 'deferred',
  });
});

test('the wizard payload omits passthrough presets and keeps the recommendation otherwise', () => {
  const exported = loadClient().factory(name => {
    if (name === 'react') return { createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() };
    throw new Error(`unexpected require: ${name}`);
  });
  const { initializePayload } = exported.__test;
  const norm = value => JSON.parse(JSON.stringify(value));
  const state = initState({ scanned: true });
  const drafts = {
    standard: { mode: 'governance', tools: { workflow: 'deferred' } },
    minimal: { mode: 'preset-only', tools: {} },
    cordis: { mode: 'passthrough', tools: {} },
  };
  assert.deepEqual(norm(initializePayload(state.presets, item => drafts[item.id])), {
    presets: {
      standard: { mode: 'governance', tools: { workflow: 'deferred' } },
      minimal: { mode: 'preset-only' },
    },
  });
  // All-passthrough is the empty object the host reads as "initialized but
  // cropping nothing", not an omission that leaves the file absent.
  assert.deepEqual(
    norm(initializePayload(state.presets, () => ({ mode: 'passthrough', tools: {} }))),
    { presets: {} },
  );
});

test('the preset-only card counts the tools it really blocks, and says so when there are none', async () => {
  const state = initState({ scanned: true });
  const step2 = async tree => {
    const button = collect(tree, node => node.type === 'button' && textOf(node) === '下一步：选择初始策略 →')[0];
    if (button === undefined) return false;
    button.props.onClick();
    return true;
  };

  const blocked = textOf(await renderPanel(state, [step2], {}, [])).replace(/\s+/g, ' ');
  // bash stays (preset own); workflow, tiny and the upstream-managed univer_exec
  // are the three blockable rows — the host denies an upstream global name like
  // any other (M4). agent_own is exempt and gone is stale, so neither counts.
  assert.ok(blocked.includes('屏蔽其余 3 项全局工具'));
  assert.ok(blocked.includes('仅保留预设自带 bash'));

  // Nothing outside the preset view at all: the card says so instead of
  // claiming a block. (An upstream-managed row *is* denied by `presetOnlySets`
  // — M4 — so it no longer qualifies for this branch; see the next case.)
  const nothingOutside = initState({ scanned: true });
  nothingOutside.presets[1] = {
    ...nothingOutside.presets[1],
    rows: [
      { ...nothingOutside.presets[1].rows[0], name: 'bash', upstream: false },
    ],
  };
  const none = textOf(await renderPanel(nothingOutside, [step2], {}, [])).replace(/\s+/g, ' ');
  assert.ok(none.includes('其余全局工具均由内置自管，本层无需屏蔽'));
  assert.ok(!none.includes('屏蔽其余'));

  // M4: an upstream-managed global row is blocked by the host like any other
  // name outside the preset view; the preview counts it so the number matches
  // the applied mask.
  const upstreamOnly = initState({ scanned: true });
  upstreamOnly.presets[1] = {
    ...upstreamOnly.presets[1],
    rows: [
      { ...upstreamOnly.presets[1].rows[0], name: 'bash', upstream: false },
      { ...upstreamOnly.presets[1].rows[3], name: 'univer_exec', upstream: true },
    ],
  };
  const upstreamText = textOf(await renderPanel(upstreamOnly, [step2], {}, [])).replace(/\s+/g, ' ');
  assert.ok(upstreamText.includes('屏蔽其余 1 项全局工具'));
});

test('the initialize payload keeps the saved keep lists so re-entry cannot widen the deny set', () => {
  const exported = loadClient().factory(name => {
    if (name === 'react') return { createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() };
    throw new Error(`unexpected require: ${name}`);
  });
  const { initializePayload } = exported.__test;
  const norm = value => JSON.parse(JSON.stringify(value));
  const presets = [{ id: 'minimal' }, { id: 'standard' }, { id: 'cordis' }];
  const payload = initializePayload(presets, item => ({
    'minimal': { mode: 'preset-only', keep: ['job_list'], keepPrefixes: ['univer_'] },
    'standard': { mode: 'governance', subagents: 'fork-only', tools: { workflow: 'deferred' }, keep: ['web_fetch'], keepPrefixes: [] },
    'cordis': { mode: 'passthrough', keep: ['x'] },
  })[item.id]);
  assert.deepEqual(norm(payload), {
    presets: {
      minimal: { mode: 'preset-only', keep: ['job_list'], keepPrefixes: ['univer_'] },
      standard: { mode: 'governance', tools: { workflow: 'deferred' }, subagents: 'fork-only', keep: ['web_fetch'] },
    },
  });
  // Re-entry must not reset the scope: a saved `all` survives the wizard even
  // when the draft carries nothing else.
  const all = initializePayload([{ id: 'standard' }], () => ({ mode: 'governance', subagents: 'all' }));
  assert.deepEqual(norm(all), { presets: { standard: { mode: 'governance', tools: {}, subagents: 'all' } } });
  // §2.8 keeps the field on every mode, so a `preset-only` record carries the
  // scope a later switch back to governance reuses.
  const isolated = initializePayload([{ id: 'minimal' }], () => ({ mode: 'preset-only', subagents: 'fork-only' }));
  assert.deepEqual(norm(isolated), { presets: { minimal: { mode: 'preset-only', subagents: 'fork-only' } } });
});

test('the wizard never offers a stale or broken preset, which the host would reject as a batch', async () => {
  const state = initState({ scanned: true });
  state.presets.push({
    ...state.presets[0],
    id: 'ghost',
    name: 'Ghost',
    stalePreset: true,
    mode: 'governance',
    rows: [{ ...state.presets[0].rows[0], name: 'old_tool', state: 'deferred' }],
  });
  state.presets.push({ ...state.presets[0], id: 'broken', name: 'Broken', broken: true, mode: 'governance' });
  const requests = [];
  const element = await renderPanel(state, [
    tree => {
      const next = collect(tree, node => node.type === 'button' && textOf(node).includes('下一步'))[0];
      if (next === undefined) return false;
      next.props.onClick();
      return true;
    },
    tree => {
      const next = collect(tree, node => node.type === 'button' && textOf(node).includes('下一步'))[0];
      if (next === undefined) return false;
      next.props.onClick();
      return true;
    },
    tree => {
      const save = collect(tree, node => node.type === 'button' && textOf(node).includes('初始化并启用'))[0];
      if (save === undefined) return false;
      return save.props.onClick();
    },
  ], {}, requests);
  assert.ok(element !== undefined, 'the panel should render after submitting');
  const initialize = requests.find(entry => entry.url.endsWith('/initialize'));
  assert.ok(initialize !== undefined, 'the wizard should submit the initialize request');
  const body = JSON.parse(initialize.body);
  assert.equal(Object.hasOwn(body.presets, 'ghost'), false);
  assert.equal(Object.hasOwn(body.presets, 'broken'), false);
});

test('an uninitialized profile opens straight into the wizard, with no regular tabs', async () => {
  const element = await renderPanel(initState());
  const text = textOf(element).replace(/\s+/g, ' ');
  assert.ok(text.includes('工具治理 · 初始化向导'));
  assert.ok(text.includes('当前状态：未初始化（零干预）'));
  assert.ok(text.includes('开始环境扫描'));
  assert.ok(text.includes('跳过，直接进入高级配置'));
  assert.equal(collect(element, node => node.props?.['data-top-tab'] !== undefined).length, 0);
  assert.equal(collect(element, node => node.props?.['data-pane'] !== undefined).length, 0);
});

test('the wizard walks from inventory to the confirmation step without writing anything', async () => {
  const state = initState({ scanned: true });
  const requests = [];
  const element = await renderPanel(state, [
    tree => {
      const button = collect(tree, node => node.type === 'button' && textOf(node) === '下一步：选择初始策略 →')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
    tree => {
      const text = textOf(tree).replace(/\s+/g, ' ');
      assert.ok(text.includes('推荐：按需披露'));
      assert.ok(text.includes('推荐：仅自带工具'));
      assert.ok(text.includes('推荐：直通'));
      assert.ok(text.includes('套用保守推荐'));
      assert.ok(text.includes('全部设为直通'));
      const button = collect(tree, node => node.type === 'button' && textOf(node) === '下一步：确认生效 →')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
  ], {}, requests);

  const text = textOf(element).replace(/\s+/g, ' ');
  assert.ok(text.includes('第 3 / 3 步') === false, 'footer switches to the previous-step button');
  assert.ok(text.includes('目标模式'));
  assert.ok(text.includes('零干预（不写裁剪项）'));
  assert.ok(text.includes('按需目录衔接（零等待生效）'));
  assert.ok(text.includes('启用后自动跳转至「按需目录」页'));
  assert.ok(text.includes('查看将要原子写入的配置预览'));
  assert.ok(text.includes('初始化并启用'));
  assert.equal(requests.filter(entry => entry.url.endsWith('/initialize')).length, 0);
});

test('the wizard top summary marks a stale catalog as pending save', async () => {
  const nextStep = tree => {
    const button = collect(tree, node => node.type === 'button' && textOf(node) === '下一步：选择初始策略 →')[0];
    if (button === undefined) return false;
    button.props.onClick();
    return true;
  };

  // An uninitialized profile recommends governance for the standard preset,
  // while the saved state is still passthrough and has no catalog text.
  const pending = await renderPanel(initState({ scanned: true }), [nextStep]);
  const pendingSummary = collect(pending, node => node.props?.className === 'dsh-tg-wiz-save')[0];
  assert.ok(pendingSummary !== undefined, 'the wizard summary strip renders');
  assert.ok(textOf(pendingSummary).includes('待保存'), 'a stale draft catalog marks the top summary as pending save');
  assert.ok(pendingSummary.props.title.includes('保存后更新'), 'the title explains why the number is pending');

  // A saved governance preset whose catalog already matches the draft stays clean.
  const saved = initState({ scanned: true });
  const standard = saved.presets.find(item => item.id === 'standard');
  standard.mode = 'governance';
  standard.rows = standard.rows.map(row => row.name === 'bash' || row.name === 'workflow'
    ? { ...row, state: 'deferred' }
    : row);
  standard.catalog = { text: '目录', chars: 2 };
  const clean = await renderPanel(saved, [nextStep]);
  const cleanSummary = collect(clean, node => node.props?.className === 'dsh-tg-wiz-save')[0];
  assert.ok(cleanSummary !== undefined, 'the wizard summary strip renders');
  assert.ok(!textOf(cleanSummary).includes('待保存'), 'a matching saved catalog needs no pending-save marker');
});

test('re-entering the wizard keeps the pending-save marker for unsaved summary edits', async () => {
  const state = initState({ exists: true, scanned: true });
  const standard = state.presets.find(item => item.id === 'standard');
  standard.mode = 'governance';
  standard.rows = standard.rows.map(row => row.name === 'bash' || row.name === 'workflow'
    ? { ...row, state: 'deferred' }
    : row);
  standard.catalog = { text: '目录', chars: 2 };

  const element = await renderPanel(state, [
    tree => {
      const studio = collect(tree, node => typeof node.props?.onDirtyChange === 'function')[0];
      if (studio === undefined) return false;
      studio.props.onDirtyChange(true);
      return true;
    },
    tree => {
      const more = collect(tree, node => node.type === 'button' && node.props?.['aria-label'] === '更多操作')[0];
      if (more === undefined) return false;
      more.props.onClick();
      return true;
    },
    tree => {
      const button = collect(tree, node => node.type === 'button' && textOf(node) === '重新运行初始化向导')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
  ]);

  const summary = collect(element, node => node.props?.className === 'dsh-tg-wiz-save')[0];
  assert.ok(summary !== undefined, 'the re-entered wizard summary strip renders');
  assert.ok(
    textOf(summary).includes('待保存'),
    'unsaved summary edits must mark the wizard top summary as pending save even when the saved catalog matches',
  );
  assert.ok(summary.props.title.includes('保存后更新'), 'the title explains why the number is pending');
});

test('re-entering the wizard and applying recommendations keeps the saved subagent scope', async () => {
  const state = initState({ exists: true, scanned: true });
  state.presets[0].mode = 'governance';
  state.presets[0].subagents = 'fork-only';
  state.presets.find(preset => preset.id === 'minimal').subagents = 'all';
  const requests = [];
  await renderPanel(state, [
    // 1. Open more menu, then re-open the wizard from the regular panel.
    tree => {
      const more = collect(tree, node => node.type === 'button' && node.props?.['aria-label'] === '更多操作')[0];
      if (more === undefined) return false;
      more.props.onClick();
      return true;
    },
    tree => {
      const button = collect(tree, node => node.type === 'button' && textOf(node) === '重新运行初始化向导')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
    // 2. A recommendation reset must not drop the saved scope.
    tree => {
      const button = collect(tree, node => node.type === 'button' && textOf(node) === '套用保守推荐')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
    tree => {
      const button = collect(tree, node => node.type === 'button' && textOf(node) === '下一步：确认生效 →')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
    async tree => {
      // A fresh install shows 「初始化并启用」; re-entry over an existing file
      // shows 「保存并更新配置」.
      const button = collect(tree, node => node.type === 'button'
        && ['初始化并启用', '保存并更新配置'].includes(textOf(node)))[0];
      if (button === undefined) return false;
      state.config = { ...state.config, exists: true, updatedAt: '2026-12-04T22:40:00.000Z' };
      await button.props.onClick();
      return true;
    },
  ], {}, requests);
  const initialize = requests.find(entry => entry.url.endsWith('/initialize'));
  assert.ok(initialize !== undefined, 'expected a POST /initialize');
  const body = JSON.parse(initialize.body);
  assert.equal(body.presets.standard.subagents, 'fork-only');
  // The field is valid on `preset-only` too (§2.8).
  assert.equal(body.presets.minimal.mode, 'preset-only');
  assert.equal(body.presets.minimal.subagents, 'all');
});

test('confirming the wizard posts one initialize request and lands in the regular panel', async () => {
  const state = initState({ scanned: true });
  const requests = [];
  const element = await renderPanel(state, [
    tree => {
      const button = collect(tree, node => node.type === 'button' && textOf(node) === '下一步：选择初始策略 →')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
    tree => {
      const button = collect(tree, node => node.type === 'button' && textOf(node) === '下一步：确认生效 →')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
    async tree => {
      // A fresh install shows 「初始化并启用」; re-entry over an existing file
      // shows 「保存并更新配置」.
      const button = collect(tree, node => node.type === 'button'
        && ['初始化并启用', '保存并更新配置'].includes(textOf(node)))[0];
      if (button === undefined) return false;
      // The host would now report an initialized profile.
      state.config = { ...state.config, exists: true, updatedAt: '2026-12-04T12:00:00.000Z' };
      await button.props.onClick();
      return true;
    },
  ], {}, requests);

  const initialize = requests.filter(entry => entry.url.endsWith('/initialize'));
  assert.equal(initialize.length, 1);
  assert.equal(initialize[0].method, 'POST');
  const body = JSON.parse(initialize[0].body);
  assert.deepEqual(Object.keys(body.presets).sort(), ['minimal', 'standard']);
  assert.equal(body.presets.standard.mode, 'governance');
  assert.deepEqual(body.presets.standard.tools, { bash: 'deferred', workflow: 'deferred' });
  assert.deepEqual(body.presets.minimal, { mode: 'preset-only' });

  const text = textOf(element).replace(/\s+/g, ' ');
  // The toast is a child component, so its text lives on the element's props.
  const toast = collect(element, node => node.props?.message !== undefined)[0];
  assert.ok(toast !== undefined, 'success toast is missing');
  assert.ok(toast.props.message.text.includes('初始化已生效'));
  assert.equal(collect(element, node => node.props?.['data-top-tab'] !== undefined).length, 2);
});

test('the wizard uses the two-state top level and nests the governance strategy', async () => {
  const state = initState({ scanned: true });
  state.presets.push({
    ...state.presets[0],
    id: 'ptc',
    name: 'PTC 模式',
    presetUnsupported: true,
    view: 'ptc',
    rows: state.presets[0].rows.map(row => ({ ...row })),
  });
  const requests = [];
  const buttonBy = (tree, attribute, value) =>
    collect(tree, node => node.type === 'button' && node.props?.[attribute] === value)[0];

  const element = await renderPanel(state, [
    tree => {
      const next = collect(tree, node => node.type === 'button' && textOf(node) === '下一步：选择初始策略 →')[0];
      if (next === undefined) return false;
      next.props.onClick();
      return true;
    },
    tree => {
      const text = textOf(tree).replace(/\s+/g, ' ');
      assert.ok(text.includes('推荐：按需披露'));
      assert.ok(text.includes('推荐：仅自带工具'));
      assert.ok(text.includes('推荐：直通'));
      // Two-state control per card (four cards), not the old three-way picker.
      assert.equal(collect(tree, node => node.props?.['data-wiz-top'] !== undefined).length, 8);
      assert.equal(buttonBy(tree, 'data-wiz-strat', 'minimal:preset-only').props['aria-pressed'], true);
      // A PTC root never offers the preset-only option.
      assert.equal(buttonBy(tree, 'data-wiz-strat', 'ptc:preset-only'), undefined);
      assert.ok(text.includes('PTC 预设不支持预设隔离'));
      buttonBy(tree, 'data-wiz-top', 'minimal:off').props.onClick();
      return true;
    },
    tree => {
      assert.ok(textOf(tree).includes('保持直通'));
      buttonBy(tree, 'data-wiz-top', 'minimal:on').props.onClick();
      return true;
    },
    tree => {
      // The round trip restores the strategy chosen before passthrough.
      assert.equal(buttonBy(tree, 'data-wiz-strat', 'minimal:preset-only').props['aria-pressed'], true);
      const next = collect(tree, node => node.type === 'button' && textOf(node) === '下一步：确认生效 →')[0];
      if (next === undefined) return false;
      next.props.onClick();
      return true;
    },
    async tree => {
      const save = collect(tree, node => node.type === 'button' && textOf(node) === '初始化并启用')[0];
      if (save === undefined) return false;
      state.config = { ...state.config, exists: true, updatedAt: '2026-12-04T12:00:00.000Z' };
      await save.props.onClick();
      return true;
    },
  ], {}, requests);

  assert.ok(element !== undefined);
  const initialize = requests.filter(entry => entry.url.endsWith('/initialize'));
  assert.equal(initialize.length, 1);
  const body = JSON.parse(initialize[0].body);
  // The wire format keeps the same three-value enum as v1.31.
  assert.equal(body.presets.minimal.mode, 'preset-only');
  assert.equal(body.presets.ptc.mode, 'governance');
  assert.equal(body.presets.cordis, undefined);
});

test('skipping an unscanned wizard runs exactly one scan and still writes nothing', async () => {
  const state = initState({ scanned: false });
  const requests = [];
  const element = await renderPanel(state, [
    async tree => {
      const button = collect(tree, node => node.type === 'button' && textOf(node) === '跳过，直接进入高级配置')[0];
      if (button === undefined) return false;
      await button.props.onClick();
      return true;
    },
  ], {}, requests);

  // The regular panel needs a scan to draw itself, so skipping triggers one.
  assert.equal(requests.filter(entry => entry.url.endsWith('/rescan')).length, 1);
  assert.equal(requests.filter(entry => entry.url.endsWith('/initialize')).length, 0);
  const text = textOf(element).replace(/\s+/g, ' ');
  assert.ok(text.includes('已跳过初始化且尚未保存配置'));
});

test('checking the summary hand-off opens the summaries pane after initializing', async () => {
  const state = initState({ scanned: true });
  const requests = [];
  const element = await renderPanel(state, [
    tree => {
      const button = collect(tree, node => node.type === 'button' && textOf(node) === '下一步：选择初始策略 →')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
    tree => {
      const button = collect(tree, node => node.type === 'button' && textOf(node) === '下一步：确认生效 →')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
    tree => {
      const checkbox = collect(tree, node => node.type === 'input' && node.props?.type === 'checkbox')[0];
      if (checkbox === undefined) return false;
      checkbox.props.onChange({ target: { checked: true } });
      return true;
    },
    async tree => {
      // A fresh install shows 「初始化并启用」; re-entry over an existing file
      // shows 「保存并更新配置」.
      const button = collect(tree, node => node.type === 'button'
        && ['初始化并启用', '保存并更新配置'].includes(textOf(node)))[0];
      if (button === undefined) return false;
      // The host would now report an initialized profile whose first preset is governed.
      state.config = { ...state.config, exists: true, updatedAt: '2026-12-04T12:00:00.000Z' };
      state.presets = state.presets.map((item, index) => (index === 0 ? { ...item, configured: true, mode: 'governance' } : item));
      await button.props.onClick();
      return true;
    },
  ], {}, requests);

  assert.equal(requests.filter(entry => entry.url.endsWith('/initialize')).length, 1);
  const panes = collect(element, node => node.props?.['data-pane'] !== undefined);
  const byPane = Object.fromEntries(panes.map(pane => [pane.props['data-pane'], pane.props.style.display]));
  assert.equal(byPane.policy, 'none');
  assert.equal(byPane.summaries, 'flex');
});

test('re-entering the wizard prefills the saved policy and cancelling changes nothing', async () => {
  const state = initState({ exists: true, scanned: true });
  const requests = [];
  const element = await renderPanel(state, [
    tree => {
      const more = collect(tree, node => node.type === 'button' && node.props?.['aria-label'] === '更多操作')[0];
      if (more === undefined) return false;
      more.props.onClick();
      return true;
    },
    tree => {
      const button = collect(tree, node => node.type === 'button' && textOf(node) === '重新运行初始化向导')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
    tree => {
      const text = textOf(tree).replace(/\s+/g, ' ');
      assert.ok(text.includes('工具治理 · 重新运行初始化向导'));
      assert.ok(text.includes('已按当前保存策略预填'));
      const button = collect(tree, node => node.type === 'button' && textOf(node) === '取消并返回')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
  ], {}, requests);

  assert.equal(requests.filter(entry => entry.url.endsWith('/initialize')).length, 0);
  const text = textOf(element).replace(/\s+/g, ' ');
  assert.ok(text.includes('策略'));
  assert.equal(collect(element, node => node.props?.['data-top-tab'] !== undefined).length, 2);
});

test('skipping the wizard opens the regular panel and writes nothing', async () => {
  const state = initState({ scanned: true });
  const requests = [];
  const element = await renderPanel(state, [
    tree => {
      const button = collect(tree, node => node.type === 'button' && textOf(node) === '跳过，直接进入高级配置')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
  ], {}, requests);

  const text = textOf(element).replace(/\s+/g, ' ');
  assert.ok(text.includes('策略'));
  assert.ok(text.includes('已跳过初始化且尚未保存配置'));
  assert.ok(text.includes('启动向导'));
  assert.equal(requests.filter(entry => entry.url.endsWith('/initialize')).length, 0);
  assert.equal(requests.filter(entry => entry.url.endsWith('/rescan')).length, 0);
});

test('cancelling and reopening the wizard clears the remembered governance strategy', async () => {
  const state = initState({ exists: true, scanned: true });
  const buttonBy = (tree, attribute, value) =>
    collect(tree, node => node.type === 'button' && node.props?.[attribute] === value)[0];
  const clickText = (tree, text) => {
    const button = collect(tree, node => node.type === 'button' && textOf(node) === text)[0];
    if (button === undefined) return false;
    button.props.onClick();
    return true;
  };
  const openMore = tree => {
    const more = collect(tree, node => node.type === 'button' && node.props?.['aria-label'] === '更多操作')[0];
    if (more === undefined) return false;
    more.props.onClick();
    return true;
  };

  const element = await renderPanel(state, [
    tree => openMore(tree),
    tree => clickText(tree, '重新运行初始化向导'),
    tree => clickText(tree, '下一步：选择初始策略 →'),
    tree => {
      const on = buttonBy(tree, 'data-wiz-top', 'standard:on');
      if (on === undefined) return false;
      on.props.onClick();
      return true;
    },
    tree => {
      const strategy = buttonBy(tree, 'data-wiz-strat', 'standard:preset-only');
      if (strategy === undefined) return false;
      strategy.props.onClick();
      return true;
    },
    tree => clickText(tree, '取消并返回'),
    tree => openMore(tree),
    tree => clickText(tree, '重新运行初始化向导'),
    tree => clickText(tree, '下一步：选择初始策略 →'),
    tree => {
      const on = buttonBy(tree, 'data-wiz-top', 'standard:on');
      if (on === undefined) return false;
      on.props.onClick();
      return true;
    },
    tree => {
      // Without the reset, the previous preset-only choice would be restored.
      const strategy = buttonBy(tree, 'data-wiz-strat', 'standard:preset-only');
      assert.ok(strategy !== undefined);
      assert.equal(strategy.props['aria-pressed'], false);
      const governance = buttonBy(tree, 'data-wiz-strat', 'standard:governance');
      assert.equal(governance.props['aria-pressed'], true);
      return true;
    },
  ], {}, []);

  assert.ok(element !== undefined);
});

test('Panel renders safely without crashing when presets list is empty', async () => {
  const state = v3State();
  state.presets = [];
  const element = await renderPanel(state);
  const text = textOf(element).replace(/\s+/g, ' ');
  assert.ok(text.includes('没有可用的预设。'));
});

test('applying recommended baseline keeps tools sparse and preserves unsaved upstream edits', async () => {
  const state = v3State();
  const requests = [];
  const element = await renderPanel(state, [
    tree => {
      // Disable the upstream row in the draft first.
      const row = collect(tree, node => node.props?.className === 'dsh-tg-tool' && textOf(node).includes('univer_sheet'))[0];
      if (row === undefined) return false;
      const seg = collect(row, node => typeof node.props?.onChange === 'function' && Array.isArray(node.props?.options))[0];
      if (seg === undefined) return false;
      seg.props.onChange('disabled');
      return true;
    },
    tree => {
      const btn = collect(tree, node => node.type === 'button' && textOf(node) === '套用推荐')[0];
      if (btn === undefined) return false;
      btn.props.onClick();
      return true;
    },
    tree => {
      const saveBtn = collect(tree, node => node.type === 'button' && textOf(node) === '保存')[0];
      if (saveBtn === undefined || saveBtn.props.disabled) return false;
      saveBtn.props.onClick();
      return true;
    },
  ], {}, requests);

  const put = requests.find(entry => entry.method === 'PUT' && entry.url.includes('/presets/standard'));
  assert.ok(put !== undefined, 'expected PUT /presets/standard');
  const body = JSON.parse(put.body);
  assert.equal(body.tools.univer_sheet, 'disabled', 'unsaved upstream disabled choice must survive recommended baseline');
  for (const [name, value] of Object.entries(body.tools)) {
    assert.notEqual(value, 'resident', `sparse policy must omit resident tool ${name}`);
  }
  assert.ok(element !== undefined);
});

test('summary drafts survive switching to analytics tab and back', async () => {
  const state = v3State();
  const element = await renderPanel(state, [
    tree => {
      const studio = collect(tree, node => typeof node.props?.onUpdateDrafts === 'function')[0];
      if (studio === undefined) return false;
      studio.props.onUpdateDrafts({ read_pdf: '读取 PDF 文档内容' });
      studio.props.onUpdateResets({ workflow: true });
      return true;
    },
    tree => {
      const statsTab = collect(tree, node => node.props?.['data-top-tab'] === 'stats')[0];
      if (statsTab === undefined) return false;
      statsTab.props.onClick();
      return true;
    },
    tree => {
      const configTab = collect(tree, node => node.props?.['data-top-tab'] === 'config')[0];
      if (configTab === undefined) return false;
      configTab.props.onClick();
      return true;
    },
    tree => {
      const tab = collect(tree, node => node.type === 'button' && textOf(node).startsWith('按需目录'))[0];
      if (tab === undefined) return false;
      tab.props.onClick();
      return true;
    },
    tree => {
      const studio = collect(tree, node => typeof node.props?.onBusyChange === 'function')[0];
      if (studio === undefined) return false;
      studio.props.onDirtyChange(true);
      studio.props.onBusyChange(true);
      return true;
    },
  ]);

  const studio = collect(element, node => typeof node.props?.onUpdateDrafts === 'function')[0];
  assert.ok(studio !== undefined);
  assert.equal(studio.props.drafts.read_pdf, '读取 PDF 文档内容');
  assert.equal(studio.props.resets.workflow, true);
  const saveBtn = collect(element, node => node.type === 'button' && textOf(node) === '保存中…')[0];
  assert.ok(saveBtn !== undefined && saveBtn.props.disabled === true, 'footer save button must reflect SummaryStudio busy state');
});

test('analytics diagnostics exclude exempt tools from defer suggestions', async () => {
  const state = v3State();
  state.presets[0].rows.push({
    name: 'exempt_heavy',
    chars: 1800,
    state: 'resident',
    reserved: false,
    exempt: true,
    upstream: false,
    stale: false,
    configured: false,
    active: false,
    rate: 0.01,
  });
  const element = await renderPanel(state, [
    tree => {
      const statsTab = collect(tree, node => node.props?.['data-top-tab'] === 'stats')[0];
      if (statsTab === undefined) return false;
      statsTab.props.onClick();
      return true;
    },
    tree => {
      const btn = collect(tree, node => node.props?.['aria-label'] === '分析 标准模式')[0];
      if (btn === undefined) return false;
      btn.props.onClick();
      return true;
    },
  ]);

  const deferButtons = collect(element, node => node.type === 'button' && textOf(node) === '切为按需');
  // Only big_legacy should get a 切为按需 button, never exempt_heavy.
  assert.equal(deferButtons.length, 1);
});

test('wizard re-entry applyRecommendations preserves saved keep lists', async () => {
  const state = initState({ exists: true, scanned: true });
  const minimal = state.presets.find(item => item.id === 'minimal');
  minimal.mode = 'preset-only';
  minimal.keep = ['web_search'];
  minimal.keepPrefixes = ['mcp__github__'];
  const requests = [];
  const clickText = (tree, text) => {
    const button = collect(tree, node => node.type === 'button' && textOf(node) === text)[0];
    if (button === undefined) return false;
    button.props.onClick();
    return true;
  };

  await renderPanel(state, [
    tree => {
      const more = collect(tree, node => node.type === 'button' && node.props?.['aria-label'] === '更多操作')[0];
      if (more === undefined) return false;
      more.props.onClick();
      return true;
    },
    tree => clickText(tree, '重新运行初始化向导'),
    tree => clickText(tree, '套用保守推荐'),
    tree => clickText(tree, '下一步：确认生效 →'),
    async tree => {
      const button = collect(tree, node => node.type === 'button'
        && ['初始化并启用', '保存并更新配置'].includes(textOf(node)))[0];
      if (button === undefined) return false;
      await button.props.onClick();
      return true;
    },
  ], {}, requests);

  const initReq = requests.find(entry => entry.url.endsWith('/initialize'));
  assert.ok(initReq !== undefined);
  const payload = JSON.parse(initReq.body);
  assert.deepEqual(payload.presets.minimal.keep, ['web_search']);
  assert.deepEqual(payload.presets.minimal.keepPrefixes, ['mcp__github__']);
});

test('formatSavedAt formats valid ISO timestamps and degrades safely on invalid input', () => {
  const { formatSavedAt } = loadClient().factory(() => ({
    createElement() {},
    useState() {},
    useEffect() {},
    useMemo: fn => fn(),
  })).__test;
  assert.match(formatSavedAt('2026-12-04T15:19:48.844Z'), /^\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.equal(formatSavedAt('not-a-date'), 'not-a-date');
  assert.equal(formatSavedAt(''), '');
  assert.equal(formatSavedAt(undefined), '');
});

test('more menu triggers refresh and conditionally invokes close, closing after each action', async () => {
  const state = v3State();
  const requests = [];
  let closed = 0;
  const element = await renderPanel(state, [
    tree => {
      const more = collect(tree, node => node.type === 'button' && node.props?.['aria-label'] === '更多操作')[0];
      if (more === undefined) return false;
      assert.equal(more.props['aria-haspopup'], 'menu');
      more.props.onClick();
      return true;
    },
    async tree => {
      const refresh = collect(tree, node => node.type === 'button' && textOf(node) === '刷新状态')[0];
      if (refresh === undefined) return false;
      await refresh.props.onClick();
      return true;
    },
    tree => {
      // Menu collapses after choosing 刷新状态.
      assert.equal(collect(tree, node => node.props?.role === 'menu').length, 0);
      const more = collect(tree, node => node.type === 'button' && node.props?.['aria-label'] === '更多操作')[0];
      if (more === undefined) return false;
      more.props.onClick();
      return true;
    },
    tree => {
      const closeBtn = collect(tree, node => node.type === 'button' && textOf(node) === '关闭面板')[0];
      if (closeBtn === undefined) return false;
      closeBtn.props.onClick();
      return true;
    },
  ], {}, requests, { close: () => { closed++; } });

  assert.ok(requests.filter(r => r.url.endsWith('/state')).length >= 2);
  assert.equal(closed, 1);
  assert.equal(collect(element, node => node.props?.role === 'menu').length, 0);
});

test('floating bar switches to summary actions when the summary sub-view is dirty', async () => {
  const state = v3State();
  let savedCalls = 0;
  let discardedCalls = 0;
  const element = await renderPanel(state, [
    tree => {
      const tab = collect(tree, node => node.type === 'button' && textOf(node).startsWith('按需目录'))[0];
      if (tab === undefined) return false;
      tab.props.onClick();
      return true;
    },
    tree => {
      const studio = collect(tree, node => typeof node.props?.onDirtyChange === 'function')[0];
      if (studio === undefined) return false;
      studio.props.actionsRef.current = {
        save: () => { savedCalls++; },
        discard: () => { discardedCalls++; },
      };
      studio.props.onDirtyChange(true);
      return true;
    },
    tree => {
      const bar = collect(tree, node => node.props?.className === 'dsh-tg-float-bar')[0];
      assert.ok(bar !== undefined, 'floating bar should appear when summary sub-view is dirty');
      assert.ok(textOf(bar).includes('目录未保存'));
      const saveBtn = collect(bar, node => node.type === 'button' && textOf(node) === '保存目录')[0];
      const undoBtn = collect(bar, node => node.type === 'button' && textOf(node) === '撤销')[0];
      assert.ok(saveBtn !== undefined && undoBtn !== undefined);
      saveBtn.props.onClick();
      undoBtn.props.onClick();
      return true;
    },
  ]);

  assert.ok(element !== undefined);
  assert.equal(savedCalls, 1);
  assert.equal(discardedCalls, 1);
});

test('unsaved catalog summary edits mark the catalog-derived saving as pending save', async () => {
  let policyText = '';
  const element = await renderPanel(v3State(), [
    tree => {
      const studio = collect(tree, node => typeof node.props?.onDirtyChange === 'function')[0];
      if (studio === undefined) return false;
      studio.props.onDirtyChange(true);
      return true;
    },
    tree => {
      policyText = textOf(tree).replace(/\s+/g, ' ');
      const button = collect(tree, node => node.props?.['data-top-tab'] === 'stats')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
  ]);

  assert.ok(policyText.includes('待保存'), 'the policy strip marks unsaved summary/intro edits as pending save');
  assert.ok(textOf(element).includes('待保存'), 'the analytics view keeps the pending-save marker after a top-tab switch');
});

test('unsaved summary edits do not leave a stranded dirty marker after saving passthrough', async () => {
  const state = v3State();
  const element = await renderPanel(state, [
    tree => {
      const studio = collect(tree, node => typeof node.props?.onDirtyChange === 'function')[0];
      if (studio === undefined) return false;
      studio.props.onDirtyChange(true);
      return true;
    },
    tree => {
      const chip = collect(tree, node => node.type === 'button' && node.props?.['aria-label'] === '切换工具治理')[0];
      if (chip === undefined) return false;
      chip.props.onClick();
      return true;
    },
    async tree => {
      // The next /state read reflects the just-saved passthrough mode.
      state.presets.find(item => item.id === 'standard').mode = 'passthrough';
      const bar = collect(tree, node => node.props?.className === 'dsh-tg-float-bar')[0];
      const save = collect(bar, node => node.type === 'button' && textOf(node) === '保存')[0];
      if (save === undefined) return false;
      await save.props.onClick();
      return true;
    },
  ]);

  const select = collect(element, node => node.type === 'select' && node.props?.['aria-label'] === '选择要配置的 Agent 预设')[0];
  const standardOption = select.props.children.find(node => node.props?.value === 'standard');
  assert.ok(!textOf(standardOption).includes('*'), 'the saved passthrough preset must not keep a summary dirty star');
  assert.equal(collect(element, node => node.props?.className === 'dsh-tg-float-bar').length, 0, 'no unsaved bar without an open summary editor');
  assert.ok(!textOf(element).includes('另有'), 'no other-preset unsaved notice should point at hidden summary drafts');
});

test('clusterHintSavePlan computes per-cluster diffs and removals against the saved table', () => {
  const entry = loadClient();
  const exported = entry.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() }));
  const { clusterHintSavePlan, clusterHintDirty } = exported.__test;
  const defaults = id => ({ schedule: '默认定时导语', 'mcp:gh': '' }[id] ?? '');
  const saved = { schedule: '旧定时导语', 'mcp:gh': '旧 GH 导语' };
  assert.equal(clusterHintDirty(['schedule', 'mcp:gh'], {}, saved, saved, defaults), false);

  const plan = clusterHintSavePlan(
    ['schedule', 'mcp:gh'],
    { schedule: '默认定时导语', 'mcp:gh': '新 GH 导语' },
    saved,
    saved,
    defaults,
  );
  assert.deepEqual(JSON.parse(JSON.stringify(plan.clusters)), { 'mcp:gh': '新 GH 导语' });
  assert.deepEqual(JSON.parse(JSON.stringify(plan.removeClusters)), ['schedule']);
  assert.equal(clusterHintDirty(['schedule', 'mcp:gh'], { 'mcp:gh': '新 GH 导语' }, saved, saved, defaults), true);

  // M1 regression: clearing a built-in cluster input that has no saved override on disk is a no-op.
  const untouched = clusterHintSavePlan(['schedule'], { schedule: '' }, {}, {}, defaults);
  assert.deepEqual(JSON.parse(JSON.stringify(untouched)), { clusters: {}, removeClusters: [] });
  assert.equal(clusterHintDirty(['schedule'], { schedule: '' }, {}, {}, defaults), false);
});

test('summary editor groups deferred tools by cluster, edits cluster hints for multi-tool clusters, and saves clusters via PUT /summaries', async () => {
  const rows = [
    {
      name: 'workflow',
      chars: 500,
      state: 'deferred',
      configured: true,
      upstream: false,
      reserved: false,
      exempt: false,
      stale: false,
      summary: '用 JS 编排多代理',
    },
    {
      name: 'subagent',
      chars: 500,
      state: 'deferred',
      configured: true,
      upstream: false,
      reserved: false,
      exempt: false,
      stale: false,
      summary: '派生子代理',
    },
  ];
  const preset = {
    id: 'standard',
    catalog: { chars: 120, text: '' },
    // Matches `/state`: the host exposes clusters on `preset.tools`.
    tools: [{
      id: 'multi-agent',
      name: '多代理与工作流',
      builtin: true,
      hint: '',
      tools: [{ name: 'workflow' }, { name: 'subagent' }],
    }],
  };
  assert.equal(/--dsw-alias-bg-(primary|secondary|hover)\b/.test(source), false, 'must use real DSH --dsw-alias-bg-layer-* tokens');
  const requests = [];
  const slots = [];
  const memos = new Map();
  const deps = new Map();
  const effects = [];
  let cursor = 0;
  let dirty = false;
  let mounted = false;
  const React = {
    Fragment: 'fragment',
    createElement(type, props, ...children) {
      return { type, props: { ...(props ?? {}), children: children.flat(Infinity) } };
    },
    useState(initial) {
      const index = cursor++;
      if (!mounted) slots[index] = { value: typeof initial === 'function' ? initial() : initial };
      const slot = slots[index];
      return [slot.value, next => {
        const value = typeof next === 'function' ? next(slot.value) : next;
        if (!Object.is(value, slot.value)) {
          slot.value = value;
          dirty = true;
        }
      }];
    },
    useRef(initial) {
      const index = cursor++;
      if (!mounted) slots[index] = { current: initial };
      return slots[index];
    },
    useMemo(fn, list) {
      const index = cursor++;
      const previous = memos.get(index);
      const changed = previous === undefined || list === undefined || list.length === 0
        || list.some((item, position) => !Object.is(item, previous.list[position]));
      if (!changed) return previous.value;
      const value = fn();
      memos.set(index, { value, list: list ?? [] });
      return value;
    },
    useCallback(fn, list) {
      return React.useMemo(() => fn, list);
    },
    useEffect(fn, list) {
      const index = cursor++;
      const previous = deps.get(index);
      const changed = previous === undefined || list === undefined
        || list.length !== previous.length
        || list.some((item, position) => !Object.is(item, previous[position]));
      if (changed) {
        deps.set(index, list === undefined ? undefined : [...list]);
        effects.push(fn);
      }
    },
  };
  const jsonRes = payload => ({
    ok: true,
    status: 200,
    headers: { get: name => (String(name).toLowerCase() === 'content-type' ? 'application/json' : null) },
    text: async () => JSON.stringify(payload),
    json: async () => payload,
  });
  const entry = loadClient({
    fetch: async (url, init = {}) => {
      requests.push({ url, method: init.method ?? 'GET', body: init.body });
      if (url.endsWith('/summaries') && (init.method ?? 'GET') === 'GET') {
        return jsonRes({
          entries: {},
          clusters: {},
          draft: { enabled: true, provider: 'deepseek', model: 'deepseek-chat', source: 'profile', lengthTier: 'standard' },
        });
      }
      if (url.endsWith('/summaries') && init.method === 'PUT') {
        const parsed = JSON.parse(init.body);
        return jsonRes({ ok: true, entries: parsed.entries ?? {}, clusters: parsed.clusters ?? {} });
      }
      return jsonRes({});
    },
  });
  const exported = entry.factory(name => {
    if (name === 'react') return React;
    throw new Error(`unexpected require: ${name}`);
  });
  const Studio = exported.__test.SummaryStudio;
  const actionsRef = { current: null };
  let reportedDirty = false;
  let element;
  const pump = async () => {
    for (let round = 0; round < 10; round += 1) {
      cursor = 0;
      element = Studio({
        preset,
        rows,
        catalog: preset.catalog,
        onDirtyChange: value => { reportedDirty = value; },
        onSaved() {},
        actionsRef,
      });
      mounted = true;
      for (const effect of effects.splice(0)) effect();
      await new Promise(resolve => setTimeout(resolve, 0));
      if (!dirty) break;
      dirty = false;
    }
  };
  await pump();
  assert.equal(collect(element, node => node.props?.['data-summary-cluster'] === 'multi-agent').length, 1);
  const input = collect(element, node => node.type === 'input' && node.props?.['aria-label'] === '多代理与工作流 的簇级导语')[0];
  assert.ok(input !== undefined, 'should render cluster hint input');
  assert.equal(input.props.value, '');

  input.props.onChange({ target: { value: '自定义多代理簇导语' } });
  await pump();
  assert.equal(reportedDirty, true);

  await actionsRef.current.save();
  await pump();
  const put = requests.find(r => r.method === 'PUT' && r.url.endsWith('/summaries'));
  assert.ok(put !== undefined, 'should submit PUT /summaries');
  assert.deepEqual(JSON.parse(put.body).clusters, { 'multi-agent': '自定义多代理簇导语' });
});

test('presetStats computes residentCount and activeTotalCount across all three modes', () => {
  const exported = loadClient().factory(name => {
    if (name === 'react') return { createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() };
    throw new Error(`unexpected require: ${name}`);
  });
  const { presetStats, SPARSE_MODEL_RESIDENT_SOFT_CAP } = exported.__test;
  assert.equal(SPARSE_MODEL_RESIDENT_SOFT_CAP, 20);

  const rows = [
    { name: 'run_code', chars: 500, state: 'resident', reserved: true, exempt: false, upstream: false, stale: false },
    { name: 'agent_own', chars: 400, state: 'resident', reserved: false, exempt: true, upstream: false, stale: false },
    { name: 'read_file', chars: 600, state: 'resident', reserved: false, exempt: false, upstream: false, stale: false },
    { name: 'browser_open', chars: 800, state: 'deferred', reserved: false, exempt: false, upstream: false, stale: false },
    { name: 'legacy_tool', chars: 300, state: 'disabled', reserved: false, exempt: false, upstream: false, stale: false },
    { name: 'mcp_foo', chars: 350, state: 'resident', reserved: false, exempt: false, upstream: false, stale: false },
    { name: 'skill_sheet', chars: 700, state: 'resident', reserved: false, exempt: false, upstream: true, stale: false },
    { name: 'gone_tool', chars: 250, state: 'deferred', reserved: false, exempt: false, upstream: false, stale: true },
  ];
  const preset = {
    id: 'standard',
    mode: 'governance',
    presetOwn: ['read_file'],
    keep: [],
    keepPrefixes: ['mcp_'],
    rows,
    catalog: { text: 'cat', chars: 100 },
  };

  // Governance: activeTotal = 6 (excludes upstream & stale); resident = run_code, agent_own, read_file, mcp_foo (4).
  const gov = presetStats(preset, { mode: 'governance', tools: { browser_open: 'deferred', legacy_tool: 'disabled' } });
  assert.equal(gov.activeTotalCount, 6);
  assert.equal(gov.residentCount, 4);
  // Passthrough: all 6 active non-upstream tools are resident.
  const pass = presetStats(preset, { mode: 'passthrough', tools: {} });
  assert.equal(pass.activeTotalCount, 6);
  assert.equal(pass.residentCount, 6);

  // Preset-only: reserved (run_code), exempt (agent_own), presetOwn (read_file), keepPrefixes (mcp_foo) => 4 resident.
  const po = presetStats(preset, { mode: 'preset-only', keep: [], keepPrefixes: ['mcp_'] });
  assert.equal(po.activeTotalCount, 6);
  assert.equal(po.residentCount, 4);
});

test('governance panel shows non-blocking resident soft-cap warning only when governance residentCount > 20', async () => {
  const makeRows = count => Array.from({ length: count }, (_, i) => ({
    name: `tool_${String(i + 1).padStart(2, '0')}`,
    chars: 400,
    state: 'resident',
    configured: false,
    upstream: false,
    reserved: false,
    exempt: false,
    stale: false,
    active: false,
    visibleSessions: 5,
    callSessions: 3,
    rate: 0.6,
  }));

  const buildState = (mode, count) => {
    const rows = makeRows(count);
    return {
      profile: { policyPath: '/tmp/tool-governance.json' },
      config: { schemaVersion: 1, updatedAt: '2026-12-07T00:00:00.000Z', exists: true, corrupt: false },
      policy: { schemaVersion: 1, presets: { standard: { mode, tools: {} } } },
      scan: { scanned: true, at: '2026-12-07T00:00:00.000Z', available: true, sessions: 5, toolCount: count, totalChars: count * 400 },
      warnings: [],
      presets: [{
        id: 'standard',
        name: 'Standard',
        broken: false,
        configured: true,
        stalePreset: false,
        mode,
        keep: [],
        keepPrefixes: [],
        presetOwn: [],
        warnings: [],
        activeAgents: 0,
        rows,
        tools: [{ id: 'core', label: 'Core', tools: rows }],
        catalog: { text: '', chars: 0 },
        metrics: {
          toolCount: count, totalChars: count * 400, residentChars: count * 400, deferredChars: 0,
          disabledChars: 0, upstreamChars: 0, catalogChars: 0, netSaving: 0,
        },
      }],
    };
  };

  // > 20 in governance: shows soft-cap notice, renders residentCount, and can be dismissed manually.
  const overTree = await renderPanel(buildState('governance', 21));
  const noticeOver = collect(overTree, node => node.props?.['data-resident-soft-cap'] === 'true');
  assert.equal(noticeOver.length, 1);
  assert.ok(textOf(overTree).includes('21 / 21 项'));
  const dismissedTree = await renderPanel(buildState('governance', 21), [
    tree => {
      const notice = collect(tree, node => node.props?.['data-resident-soft-cap'] === 'true')[0];
      const closeBtn = notice && collect(notice, node => node.type === 'button' && node.props?.className === 'dsh-tg-alert-close')[0];
      if (!closeBtn) return false;
      closeBtn.props.onClick();
      return true;
    },
  ]);
  assert.equal(collect(dismissedTree, node => node.props?.['data-resident-soft-cap'] === 'true').length, 0);

  // With 22 tools, changing subagent scope marks draft dirty while 22 resident > 20 -> save button must remain enabled.
  const overDirtyTree = await renderPanel(buildState('governance', 22), [
    tree => {
      const sel = collect(tree, node => node.type === 'select' && node.props?.['aria-label'] === '子代理范围')[0];
      if (!sel) return false;
      sel.props.onChange({ target: { value: 'all' } });
      return true;
    },
  ]);
  assert.equal(collect(overDirtyTree, node => node.props?.['data-resident-soft-cap'] === 'true').length, 1);
  const saveBtn = collect(overDirtyTree, node => node.type === 'button' && textOf(node) === '保存')[0];
  assert.ok(saveBtn !== undefined, 'save button should be present');
  assert.notEqual(saveBtn.props.disabled, true, 'soft-cap warning must not disable save');

  // <= 20 in governance: no soft-cap notice.
  const atCapTree = await renderPanel(buildState('governance', 20));
  assert.equal(collect(atCapTree, node => node.props?.['data-resident-soft-cap'] === 'true').length, 0);

  // > 20 in passthrough: no soft-cap notice.
  const passTree = await renderPanel(buildState('passthrough', 25));
  assert.equal(collect(passTree, node => node.props?.['data-resident-soft-cap'] === 'true').length, 0);

  // Analytics overview renders 常驻工具数 column and value.
  const statsTree = await renderPanel(buildState('governance', 21), [
    tree => {
      const tab = collect(tree, node => node.props?.['data-top-tab'] === 'stats')[0];
      if (!tab) return false;
      tab.props.onClick();
      return true;
    },
  ]);
  const statsText = textOf(statsTree);
  assert.ok(statsText.includes('常驻工具数'));
  assert.ok(statsText.includes('21 / 21'));
});

test('regular panel 套用推荐 button applies v2.0.0 frequency-first recommendation while preserving upstream/stale edits', async () => {
  const rows = [
    { name: 'freq_long', chars: 1800, state: 'deferred', configured: true, upstream: false, reserved: false, exempt: false, stale: false, visibleSessions: 10, callSessions: 6, rate: 0.6 },
    { name: 'rare_short', chars: 150, state: 'resident', configured: false, upstream: false, reserved: false, exempt: false, stale: false, visibleSessions: 10, callSessions: 1, rate: 0.1 },
    { name: 'low_sample_long', chars: 450, state: 'resident', configured: false, upstream: false, reserved: false, exempt: false, stale: false, visibleSessions: 2, callSessions: 2, rate: 1 },
    { name: 'up_tool', chars: 900, state: 'disabled', configured: true, upstream: true, reserved: false, exempt: false, stale: false, visibleSessions: 10, callSessions: 0, rate: 0 },
  ];
  const state = {
    profile: { policyPath: '/tmp/tool-governance.json' },
    config: { schemaVersion: 1, updatedAt: '2026-12-07T00:00:00.000Z', exists: true, corrupt: false },
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { freq_long: 'deferred', up_tool: 'disabled' } } } },
    scan: { scanned: true, at: '2026-12-07T00:00:00.000Z', available: true, sessions: 10, toolCount: 4, totalChars: 3300 },
    warnings: [],
    presets: [{
      id: 'standard',
      name: 'Standard',
      broken: false,
      configured: true,
      stalePreset: false,
      mode: 'governance',
      keep: [],
      keepPrefixes: [],
      presetOwn: [],
      warnings: [],
      activeAgents: 0,
      rows,
      tools: [{ id: 'core', label: 'Core', tools: rows }],
      catalog: { text: '', chars: 0 },
      metrics: { toolCount: 4, totalChars: 3300, residentChars: 600, deferredChars: 1800, disabledChars: 900, upstreamChars: 0, catalogChars: 0, netSaving: 0 },
    }],
  };
  const requests = [];
  await renderPanel(state, [
    tree => {
      const btn = collect(tree, node => node.type === 'button' && textOf(node) === '套用推荐')[0];
      if (!btn) return false;
      btn.props.onClick();
      return true;
    },
    async tree => {
      const saveBtn = collect(tree, node => node.type === 'button' && textOf(node) === '保存')[0];
      if (!saveBtn) return false;
      await saveBtn.props.onClick();
      return true;
    },
  ], {}, requests);

  const put = requests.find(r => r.method === 'PUT' && r.url.endsWith('/presets/standard'));
  assert.ok(put !== undefined, 'should submit PUT /presets/standard after 套用推荐');
  const body = JSON.parse(put.body);
  // freq_long (high sample, rate 0.6) restored to resident (omitted from sparse tools);
  // rare_short (<300 chars, rate 0.1) deferred; low_sample_long (>=300 fallback) deferred;
  // up_tool disabled state preserved.
  assert.deepEqual(body.tools, {
    rare_short: 'deferred',
    low_sample_long: 'deferred',
    up_tool: 'disabled',
  });
});

test('four-state governance rows gate slim on ready descriptions and deduct slimSavedChars from residentChars', async () => {
  const entry = loadClient();
  const exported = entry.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() }));
  const { presetStats } = exported.__test;
  const rows = [
    { name: 'read_file', chars: 1800, descriptionChars: 1100, state: 'slim', slimEligible: true, slimStatus: 'ready', slimChars: 100, slimSavedChars: 1000, upstream: false, reserved: false, exempt: false, stale: false, configured: true },
    { name: 'edit_file', chars: 2000, descriptionChars: 1300, state: 'resident', slimEligible: true, slimStatus: 'missing', slimChars: null, slimSavedChars: 0, upstream: false, reserved: false, exempt: false, stale: false, configured: false },
    { name: 'dyn_tool', chars: 1200, descriptionChars: 800, state: 'resident', slimEligible: false, slimIneligibleReason: 'dynamic-description', slimStatus: 'missing', slimChars: null, slimSavedChars: 0, upstream: false, reserved: false, exempt: false, stale: false, configured: false },
    { name: 'job_list', chars: 1000, descriptionChars: 600, state: 'deferred', slimEligible: true, slimStatus: 'missing', slimChars: null, slimSavedChars: 0, upstream: false, reserved: false, exempt: false, stale: false, configured: true },
  ];
  const ps = presetStats({ mode: 'governance', rows, catalog: { chars: 200 } }, { mode: 'governance', tools: { read_file: 'slim', job_list: 'deferred' }, keep: [], keepPrefixes: [] });
  assert.equal(ps.residentCount, 3);
  assert.equal(ps.slimCount, 1);
  assert.equal(ps.slimSavedChars, 1000);
  assert.equal(ps.residentChars, 4000);
  assert.equal(ps.totalChars, 6000);

  const element = await renderPanel({
    profile: { policyPath: '/tmp/tool-governance.json' },
    config: { exists: true, updatedAt: '2026-12-07T00:00:00Z' },
    slim: { maxLength: 400, minLength: 80, maxAllowedLength: 1200, recommendMinDesc: 600, entries: { read_file: { description: '精简读文件', sourceHash: 'a'.repeat(64) } }, staleNames: [], warnings: [] },
    scan: { scanned: true, toolCount: 4, totalChars: 6000, sessions: 5 },
    presets: [{
      id: 'standard',
      name: 'Standard',
      broken: false,
      configured: true,
      stalePreset: false,
      mode: 'governance',
      keep: [],
      keepPrefixes: [],
      presetOwn: [],
      warnings: [],
      activeAgents: 0,
      rows,
      tools: [{ id: 'core', name: '核心', builtin: true, tools: rows }],
      metrics: { toolCount: 4, totalChars: 6000, residentChars: 4000, slimCount: 1, slimSavedChars: 1000, deferredChars: 1000, disabledChars: 0, upstreamChars: 0, catalogChars: 200, netSaving: 0.33 },
    }],
  });

  const segGroups = collect(element, node => typeof node.type === 'function' && node.props?.ariaLabel !== undefined);
  const readSeg = segGroups.find(node => node.props?.ariaLabel === 'read_file 策略');
  const editSeg = segGroups.find(node => node.props?.ariaLabel === 'edit_file 策略');
  const dynSeg = segGroups.find(node => node.props?.ariaLabel === 'dyn_tool 策略');
  const findSlimBtn = seg => collect(seg.type(seg.props), n => n.type === 'button' && textOf(n) === '精简')[0];

  assert.deepEqual([...readSeg.props.options], ['resident', 'slim', 'deferred', 'disabled']);
  assert.equal(findSlimBtn(readSeg).props.disabled, false);
  // Proposal A: eligible tools without slim copy stay clickable in draft mode;
  // only truly ineligible tools (dynamic-description / exempt / reserved) stay disabled.
  assert.equal(findSlimBtn(editSeg).props.disabled, false);
  assert.match(findSlimBtn(editSeg).props.title, /精简描述/);
  assert.equal(findSlimBtn(dynSeg).props.disabled, true);
  assert.match(findSlimBtn(dynSeg).props.title, /运行期动态生成/);

  const clusterSeg = segGroups.find(node => node.props?.ariaLabel === '核心 工具簇策略');
  assert.deepEqual([...clusterSeg.props.options], ['resident', 'slim', 'deferred', 'disabled']);

  const slimPane = collect(element, node => node.props?.['data-pane'] === 'slim')[0];
  assert.ok(slimPane !== undefined, 'slim descriptions pane must be rendered');
  const limitInput = collect(slimPane, node => node.type === 'input' && node.props?.['aria-label'] === '精简描述单条上限')[0];
  assert.equal(limitInput.props.value, '400');
  const slimSearch = collect(slimPane, node => node.type === 'input' && node.props?.['aria-label'] === '搜索精简描述工具')[0];
  assert.ok(slimSearch !== undefined, 'slim pane must expose search input');
  const slimRows = collect(slimPane, node => node.props?.['data-slim-row'] !== undefined);
  assert.deepEqual(slimRows.map(n => n.props['data-slim-row']), ['read_file'], 'only tools selected as slim appear in the slim descriptions sub-view');
  const slimSelect = collect(slimPane, node => node.type === 'select' && node.props?.['aria-label'] === '按精简状态筛选')[0];
  assert.ok(slimSelect !== undefined, 'slim pane must expose status filter select');
  const pendingOpt = collect(slimSelect, node => node.type === 'option' && node.props?.value === 'pending')[0];
  assert.ok(pendingOpt !== undefined && textOf(pendingOpt).startsWith('待补齐'), 'slim filter select must include 待补齐 option');
});

test('Proposal A: selecting slim on unready tools gates policy save and exposes batch pending-slim CTA', async () => {
  const rows = [
    { name: 'bash', chars: 900, descriptionChars: 650, state: 'resident', slimEligible: true, slimStatus: 'missing', slimChars: null, slimSavedChars: 0, upstream: false, reserved: false, exempt: false, stale: false, configured: false },
    { name: 'edit', chars: 1100, descriptionChars: 750, state: 'resident', slimEligible: true, slimStatus: 'stale', slimChars: null, slimSavedChars: 0, upstream: false, reserved: false, exempt: false, stale: false, configured: false },
    { name: 'dyn_tool', chars: 1200, descriptionChars: 800, state: 'resident', slimEligible: false, slimIneligibleReason: 'dynamic-description', slimStatus: 'missing', slimChars: null, slimSavedChars: 0, upstream: false, reserved: false, exempt: false, stale: false, configured: false },
  ];
  const statePayload = {
    profile: { policyPath: '/tmp/tool-governance.json' },
    config: { exists: true, updatedAt: '2026-12-07T00:00:00Z' },
    slim: { maxLength: 400, minLength: 80, maxAllowedLength: 1200, recommendMinDesc: 600, entries: { edit: { description: '旧版编辑描述', sourceHash: '0'.repeat(64) } }, staleNames: ['edit'], warnings: [] },
    scan: { scanned: true, toolCount: 3, totalChars: 3200, sessions: 5 },
    presets: [{
      id: 'standard',
      name: 'Standard',
      broken: false,
      configured: true,
      stalePreset: false,
      mode: 'governance',
      keep: [],
      keepPrefixes: [],
      presetOwn: [],
      warnings: [],
      activeAgents: 0,
      rows,
      tools: [{ id: 'core', name: '核心', builtin: true, tools: rows }],
      metrics: { toolCount: 3, totalChars: 3200, residentChars: 3200, slimCount: 0, slimSavedChars: 0, deferredChars: 0, disabledChars: 0, upstreamChars: 0, catalogChars: 0, netSaving: 0 },
    }],
  };

  const requests = [];
  let sawPendingBadges = 0;
  let sawSaveDisabled = false;
  let sawPendingCards = [];

  await renderPanel(statePayload, [
    // Step 1: batch-select slim via cluster header
    tree => {
      const clusterSeg = collect(tree, node => typeof node.type === 'function' && node.props?.ariaLabel === '核心 工具簇策略')[0];
      if (!clusterSeg) return false;
      clusterSeg.props.onChange('slim');
      return true;
    },
    // Step 2: verify badges + save gate + click one-click jump CTA
    tree => {
      const pendingBadges = collect(tree, node => node.type === 'button' && textOf(node) === '待补文案 →');
      sawPendingBadges = pendingBadges.length;
      const floatBar = collect(tree, node => node.props?.className === 'dsh-tg-float-bar')[0];
      if (!floatBar) return false;
      const saveBtn = collect(floatBar, node => node.type === 'button' && textOf(node) === '保存')[0];
      sawSaveDisabled = saveBtn?.props?.disabled === true;
      const gotoPendingBtn = collect(floatBar, node => node.type === 'button' && textOf(node).includes('去补齐 2 条精简文案'))[0];
      if (!gotoPendingBtn) return false;
      gotoPendingBtn.props.onClick();
      return true;
    },
    // Step 3: verify pending filter shows only bash & edit, fill bash textarea (edit already has text)
    tree => {
      const slimPane = collect(tree, node => node.props?.['data-pane'] === 'slim')[0];
      if (!slimPane || slimPane.props.style?.display === 'none') return false;
      const pendingCards = collect(slimPane, node => node.props?.['data-slim-row'] !== undefined);
      sawPendingCards = pendingCards.map(c => c.props['data-slim-row']);
      const bashInput = collect(slimPane, node => node.type === 'textarea' && node.props?.['aria-label'] === 'bash 精简描述')[0];
      if (!bashInput) return false;
      bashInput.props.onChange({ target: { value: '执行 shell 命令并返回输出。' } });
      return true;
    },
    // Step 4: click "保存文案并生效策略" to batch-save slim descriptions and commit policy
    tree => {
      const slimPane = collect(tree, node => node.props?.['data-pane'] === 'slim')[0];
      const commitBtn = collect(slimPane, node => node.type === 'button' && textOf(node) === '保存文案并生效策略')[0];
      if (!commitBtn || commitBtn.props.disabled) return false;
      commitBtn.props.onClick();
      return true;
    },
  ], {}, requests);

  assert.equal(sawPendingBadges, 2, 'bash and edit should show clickable 待补文案 → badge while dyn_tool is skipped');
  assert.equal(sawSaveDisabled, true, 'policy save button must be disabled while pending slim descriptions exist');
  assert.deepEqual(sawPendingCards, ['bash', 'edit']);

  const slimPut = requests.find(r => r.method === 'PUT' && r.url.endsWith('/slim-descriptions'));
  assert.ok(slimPut !== undefined, 'must submit batch PUT /slim-descriptions');
  assert.equal(typeof slimPut.body, 'string', 'PUT /slim-descriptions body must be JSON-stringified');
  const slimPayload = JSON.parse(slimPut.body);
  assert.equal(slimPayload.entries.bash, '执行 shell 命令并返回输出。');
  assert.equal(slimPayload.entries.edit, '旧版编辑描述');

  const presetPut = requests.find(r => r.method === 'PUT' && r.url.endsWith('/presets/standard'));
  assert.ok(presetPut !== undefined, 'must commit preset policy after saving slim descriptions');
  const presetPayload = JSON.parse(presetPut.body);
  assert.equal(presetPayload.tools.bash, 'slim');
  assert.equal(presetPayload.tools.edit, 'slim');
  assert.equal(presetPayload.tools.dyn_tool, undefined, 'ineligible dynamic-description tool must not be marked slim');
});

test('Proposal A review regressions: single slim save preserves dirty policy draft, stale rows disable slim, and AI draft chunks > 8 tools', async () => {
  const manyRows = Array.from({ length: 10 }, (_, idx) => ({
    name: `tool_${idx}`,
    chars: 900,
    descriptionChars: 700,
    state: idx < 2 ? 'resident' : 'slim',
    slimEligible: true,
    slimStatus: 'missing',
    slimChars: null,
    slimSavedChars: 0,
    upstream: false,
    reserved: false,
    exempt: false,
    stale: false,
    configured: idx >= 2,
  }));
  manyRows.push({
    name: 'ghost_tool',
    chars: 500,
    descriptionChars: 400,
    state: 'deferred',
    slimEligible: true,
    slimStatus: 'missing',
    slimChars: null,
    slimSavedChars: 0,
    upstream: false,
    reserved: false,
    exempt: false,
    stale: true,
    configured: true,
  });

  const statePayload = {
    profile: { policyPath: '/tmp/tool-governance.json' },
    config: { exists: true, updatedAt: '2026-12-07T00:00:00Z' },
    slim: { maxLength: 400, minLength: 80, maxAllowedLength: 1200, recommendMinDesc: 600, entries: {}, staleNames: [], warnings: [] },
    scan: { scanned: true, toolCount: 11, totalChars: 9500, sessions: 5 },
    presets: [{
      id: 'standard',
      name: 'Standard',
      broken: false,
      configured: true,
      stalePreset: false,
      mode: 'governance',
      keep: [],
      keepPrefixes: [],
      presetOwn: [],
      warnings: [],
      activeAgents: 0,
      rows: manyRows,
      tools: [{ id: 'core', name: '核心', builtin: true, tools: manyRows }],
      metrics: { toolCount: 11, totalChars: 9500, residentChars: 9000, slimCount: 0, slimSavedChars: 0, deferredChars: 500, disabledChars: 0, upstreamChars: 0, catalogChars: 0, netSaving: 0 },
    }],
  };

  const requests = [];
  let ghostHiddenInList = false;
  let dirtyPreservedAfterSingleSave = false;

  await renderPanel(statePayload, [
    // Step 1: verify stale row is hidden from the tool list; mark tool_0 and tool_1 as slim in draft
    tree => {
      const ghostSeg = collect(tree, node => typeof node.type === 'function' && node.props?.ariaLabel === 'ghost_tool 策略')[0];
      ghostHiddenInList = ghostSeg === undefined;
      const t0Seg = collect(tree, node => typeof node.type === 'function' && node.props?.ariaLabel === 'tool_0 策略')[0];
      if (!t0Seg) return false;
      t0Seg.props.onChange('slim');
      return true;
    },
    tree => {
      const t1Seg = collect(tree, node => typeof node.type === 'function' && node.props?.ariaLabel === 'tool_1 策略')[0];
      t1Seg.props.onChange('slim');
      return true;
    },
    // Step 2: switch to slim tab (recommend filter shows all 10 eligible tools) and trigger batch AI draft (>8 chunking)
    tree => {
      const slimTab = collect(tree, node => node.type === 'button' && node.props?.role === 'tab' && textOf(node).startsWith('精简描述'))[0];
      slimTab.props.onClick();
      return true;
    },
    tree => {
      const slimPane = collect(tree, node => node.props?.['data-pane'] === 'slim')[0];
      const filterSelect = collect(slimPane, node => node.type === 'select' && node.props?.['aria-label'] === '按精简状态筛选')[0];
      filterSelect.props.onChange({ target: { value: 'all' } });
      return true;
    },
    tree => {
      const slimPane = collect(tree, node => node.props?.['data-pane'] === 'slim')[0];
      const batchAiBtn = collect(slimPane, node => node.type === 'button' && textOf(node).startsWith('批量 AI 起草'))[0];
      batchAiBtn.props.onClick();
      return true;
    },
    // Step 3: expand tool_0 inline editor, edit text, and click single-row 保存文案; verify dirty policy draft (tool_1 still pending) is preserved
    tree => {
      const slimPane = collect(tree, node => node.props?.['data-pane'] === 'slim')[0];
      const t0Row = collect(slimPane, node => node.props?.['data-slim-row'] === 'tool_0')[0];
      const editBtn = collect(t0Row, node => node.type === 'button' && textOf(node) === '编辑')[0];
      editBtn.props.onClick();
      return true;
    },
    tree => {
      const slimPane = collect(tree, node => node.props?.['data-pane'] === 'slim')[0];
      const t0Input = collect(slimPane, node => node.type === 'textarea' && node.props?.['aria-label'] === 'tool_0 精简描述')[0];
      t0Input.props.onChange({ target: { value: '精简后的 tool_0 描述' } });
      return true;
    },
    tree => {
      const slimPane = collect(tree, node => node.props?.['data-pane'] === 'slim')[0];
      const t0Card = collect(slimPane, node => node.props?.['data-slim-row'] === 'tool_0')[0];
      const saveOneBtn = collect(t0Card, node => node.type === 'button' && textOf(node) === '保存文案')[0];
      saveOneBtn.props.onClick();
      return true;
    },
    tree => {
      const floatBar = collect(tree, node => node.props?.className === 'dsh-tg-float-bar')[0];
      dirtyPreservedAfterSingleSave = floatBar !== undefined && textOf(floatBar).includes('策略未保存');
      return true;
    },
  ], {}, requests);

  assert.equal(ghostHiddenInList, true, 'stale tool row must be hidden from the active tool list');
  assert.equal(dirtyPreservedAfterSingleSave, true, 'saving a single slim description must preserve unsaved policy draft');

  const draftPosts = requests.filter(r => r.method === 'POST' && r.url.endsWith('/slim-descriptions/draft'));
  assert.equal(draftPosts.length, 2, '10 tools must be chunked into 2 POST /slim-descriptions/draft calls (8 + 2)');
  assert.equal(JSON.parse(draftPosts[0].body).names.length, 8);
  assert.equal(JSON.parse(draftPosts[1].body).names.length, 2);
});

test('presetManaged exempt rows render 预设自管 badge and inline hint when configured deferred', async () => {
  const rows = [
    v3Row({
      name: 'bash',
      chars: 300,
      state: 'resident',
      configuredState: 'deferred',
      configured: true,
      exempt: true,
      presetManaged: true,
      exemptReason: '该预设会在 agent.ctx 重注册同名工具说明，治理不会对其精简或折叠',
    }),
    v3Row({
      name: 'workflow',
      chars: 200,
      state: 'deferred',
      configured: true,
    }),
  ];
  const element = await renderPanel({
    profile: { policyPath: '/tmp/tool-governance.json' },
    config: { updatedAt: '2026-12-08T09:00:00+08:00' },
    scan: { toolCount: 2, totalChars: 500, sessions: 1 },
    policy: { schemaVersion: 1, presets: { 'claude-code': { mode: 'governance', tools: { bash: 'deferred', workflow: 'deferred' } } } },
    presets: [{
      id: 'claude-code',
      name: 'Claude Code',
      broken: false,
      configured: true,
      stalePreset: false,
      mode: 'governance',
      keep: [],
      keepPrefixes: [],
      presetOwn: [],
      presetManaged: ['bash'],
      recommendPassthrough: false,
      catalogReachable: true,
      warnings: [],
      activeAgents: 1,
      rows,
      tools: [{ id: 'mixed', name: '混合', builtin: false, tools: rows.map(row => ({ ...row })) }],
      catalog: { text: '', chars: 0 },
      metrics: { toolCount: 2, totalChars: 500, residentChars: 300, deferredChars: 200, disabledChars: 0, upstreamChars: 0, catalogChars: 0, netSaving: 0.4 },
    }],
  });

  const badgeCells = collect(element, node => node.props?.className === 'dsh-tg-tool-badges');
  const nameCells = collect(element, node => node.props?.className === 'dsh-tg-tool-name-cell');
  const badgeTrigger = collect(badgeCells[0], node => node.props?.className === 'dsh-tg-tip-trigger')[0];
  const badgePopover = collect(badgeCells[0], node => node.props?.role === 'tooltip')[0];
  const nameTrigger = collect(nameCells[0], node => node.props?.className === 'dsh-tg-tool-name dsh-tg-tip-trigger')[0];
  const namePopover = collect(nameCells[0], node => node.props?.role === 'tooltip')[0];
  assert.equal(textOf(badgeTrigger), '预设自管');
  assert.equal(textOf(nameTrigger), 'bash', 'tool name stays uncluttered without inline resident note');
  assert.ok(textOf(badgePopover).includes('预设自管，实际常驻'));
  assert.ok(textOf(badgePopover).includes('已保存配置对该工具不生效，当前会话实际常驻'));
  assert.ok(textOf(namePopover).includes('bash'));
  assert.ok(textOf(namePopover).includes('预设自管，实际常驻'));
});

test('recommendedPolicy keeps presets with recommendPassthrough=true at passthrough', () => {
  const exported = loadClient({}).factory(name => {
    if (name === 'react') {
      return {
        Fragment: 'fragment',
        createElement: (type, props, ...children) => ({ type, props: { ...(props ?? {}), children } }),
        useState: init => [typeof init === 'function' ? init() : init, () => {}],
        useEffect() {},
        useMemo: fn => fn(),
        useCallback: fn => fn,
        useRef: init => ({ current: init }),
      };
    }
    throw new Error(`unexpected require: ${name}`);
  });
  const recommended = exported.__test.recommendedPolicy({
    id: 'liangshen',
    recommendPassthrough: true,
    rows: [{ name: 'heavy', chars: 2000, reserved: false, exempt: false, upstream: false, stale: false }],
  });
  assert.equal(recommended.mode, 'passthrough');
  assert.deepEqual(Object.keys(recommended.tools), []);
});

test('unified Plan A slim pane supports search by name/cluster/copy, clear button, cluster auto-expand, and inline toggle', async () => {
  const rows = [
    { name: 'read_file', chars: 1800, descriptionChars: 900, state: 'slim', slimEligible: true, slimStatus: 'ready', slimChars: 40, slimSavedChars: 860, upstream: false, reserved: false, exempt: false, stale: false, configured: true },
    { name: 'feishu_doc', chars: 2200, descriptionChars: 1100, state: 'slim', slimEligible: true, slimStatus: 'missing', slimChars: null, slimSavedChars: 0, upstream: false, reserved: false, exempt: false, stale: false, configured: true },
  ];
  const statePayload = {
    profile: { policyPath: '/tmp/tool-governance.json' },
    config: { exists: true, updatedAt: '2026-12-08T00:00:00Z' },
    slim: { maxLength: 400, minLength: 80, maxAllowedLength: 1200, recommendMinDesc: 600, entries: { read_file: { description: '按行读取本地文档', sourceHash: 'a'.repeat(64) } }, staleNames: [], warnings: [] },
    scan: { scanned: true, toolCount: 2, totalChars: 4000, sessions: 5 },
    presets: [{
      id: 'standard',
      name: 'Standard',
      broken: false,
      configured: true,
      stalePreset: false,
      mode: 'governance',
      keep: [],
      keepPrefixes: [],
      presetOwn: [],
      warnings: [],
      activeAgents: 0,
      rows,
      tools: [
        { id: 'core', name: '核心工具', builtin: true, tools: [rows[0]] },
        { id: 'mcp-feishu', name: '飞书扩展', builtin: false, tools: [rows[1]] },
      ],
      metrics: { toolCount: 2, totalChars: 4000, residentChars: 3140, slimCount: 1, slimSavedChars: 860, deferredChars: 0, disabledChars: 0, upstreamChars: 0, catalogChars: 0, netSaving: 0.21 },
    }],
  };

  let matchedByCopy = [];
  let matchedByCluster = [];
  let clearRestoredCount = 0;
  let expandedTextareaVisible = false;

  await renderPanel(statePayload, [
    tree => {
      const slimTab = collect(tree, node => node.type === 'button' && node.props?.role === 'tab' && textOf(node).startsWith('精简描述'))[0];
      if (!slimTab) return false;
      slimTab.props.onClick();
      return true;
    },
    // Collapse mcp-feishu cluster first to verify search auto-expands it
    tree => {
      const slimPane = collect(tree, node => node.props?.['data-pane'] === 'slim')[0];
      const feishuToggle = collect(slimPane, node => node.type === 'button' && node.props?.className === 'dsh-tg-cluster-toggle' && textOf(node).includes('飞书扩展'))[0];
      feishuToggle.props.onClick();
      return true;
    },
    // Search by slim copy text ("本地文档")
    tree => {
      const slimPane = collect(tree, node => node.props?.['data-pane'] === 'slim')[0];
      const search = collect(slimPane, node => node.type === 'input' && node.props?.['aria-label'] === '搜索精简描述工具')[0];
      search.props.onChange({ target: { value: '本地文档' } });
      return true;
    },
    tree => {
      const slimPane = collect(tree, node => node.props?.['data-pane'] === 'slim')[0];
      matchedByCopy = collect(slimPane, node => node.props?.['data-slim-row'] !== undefined).map(n => n.props['data-slim-row']);
      const search = collect(slimPane, node => node.type === 'input' && node.props?.['aria-label'] === '搜索精简描述工具')[0];
      search.props.onChange({ target: { value: '飞书扩展' } });
      return true;
    },
    tree => {
      const slimPane = collect(tree, node => node.props?.['data-pane'] === 'slim')[0];
      matchedByCluster = collect(slimPane, node => node.props?.['data-slim-row'] !== undefined).map(n => n.props['data-slim-row']);
      const clearBtn = collect(slimPane, node => node.type === 'button' && node.props?.['aria-label'] === '清除搜索')[0];
      clearBtn.props.onClick();
      return true;
    },
    tree => {
      const slimPane = collect(tree, node => node.props?.['data-pane'] === 'slim')[0];
      clearRestoredCount = collect(slimPane, node => node.props?.['data-slim-row'] !== undefined).length;
      const expandAllBtn = collect(slimPane, node => node.type === 'button' && textOf(node) === '全部展开')[0];
      expandAllBtn.props.onClick();
      return true;
    },
    tree => {
      const slimPane = collect(tree, node => node.props?.['data-pane'] === 'slim')[0];
      expandedTextareaVisible = collect(slimPane, node => node.type === 'textarea').length >= 1;
      return true;
    },
  ]);

  assert.deepEqual(matchedByCopy, ['read_file']);
  assert.deepEqual(matchedByCluster, ['feishu_doc'], 'searching cluster name must match and auto-expand collapsed cluster');
  assert.equal(clearRestoredCount, 1, 'clearing search restores previous collapsed cluster state');
  assert.equal(expandedTextareaVisible, true, '全部展开 must reveal inline slim textareas');
});

test('unified Plan A SummaryStudio supports search, status filter, preview toggle, and inline row editing', async () => {
  const rows = [
    { name: 'browser_open', chars: 800, state: 'deferred', configured: true, upstream: false, reserved: false, exempt: false, stale: false, summary: '打开网页链接' },
    { name: 'github_prs', chars: 900, state: 'deferred', configured: true, upstream: false, reserved: false, exempt: false, stale: false, summary: '列出仓库拉取请求' },
  ];
  const preset = {
    id: 'standard',
    catalog: { chars: 120, text: '## 浏览器\n- browser_open: 打开网页链接' },
    tools: [
      { id: 'browser', name: '浏览器', builtin: true, hint: '访问网页时加载', tools: [rows[0]] },
      { id: 'github', name: 'GitHub', builtin: false, hint: '查询代码仓时加载', tools: [rows[1]] },
    ],
  };

  let states = [];
  let cursor = 0;
  let dirty = false;
  const effects = [];
  const deps = new Map();
  let effectCursor = 0;
  const React = {
    Fragment: 'fragment',
    createElement: (type, props, ...children) => ({ type, props: { ...(props ?? {}), children } }),
    useState: init => {
      const idx = cursor++;
      if (idx >= states.length) states.push(typeof init === 'function' ? init() : init);
      const set = next => {
        const prev = states[idx];
        states[idx] = typeof next === 'function' ? next(prev) : next;
        dirty = true;
      };
      return [states[idx], set];
    },
    useEffect: (fn, list) => {
      const index = effectCursor++;
      const previous = deps.get(index);
      const changed = previous === undefined || list === undefined
        || list.length !== previous.length
        || (list.length > 0 && list.some((item, position) => !Object.is(item, previous[position])));
      if (changed) {
        deps.set(index, list ?? []);
        effects.push(fn);
      }
    },
    useMemo: fn => fn(),
    useCallback: fn => fn,
    useRef: init => ({ current: init }),
  };

  const jsonRes = payload => ({
    ok: true,
    status: 200,
    headers: { get: name => (String(name).toLowerCase() === 'content-type' ? 'application/json' : null) },
    text: async () => JSON.stringify(payload),
    json: async () => payload,
  });
  const exported = loadClient({
    fetch: async (url, init = {}) => {
      if (url.endsWith('/summaries') && (init.method ?? 'GET') === 'GET') {
        return jsonRes({
          entries: { browser_open: '自定义打开网页摘要' },
          clusters: {},
          draft: { enabled: true, provider: 'deepseek', model: 'deepseek-chat', source: 'profile', lengthTier: 'standard' },
          warnings: [],
        });
      }
      return jsonRes({});
    },
  }).factory(name => {
    if (name === 'react') return React;
    throw new Error(`unexpected require: ${name}`);
  });
  const Studio = exported.__test.SummaryStudio;
  let element;
  const pump = async () => {
    for (let round = 0; round < 8; round += 1) {
      cursor = 0;
      effectCursor = 0;
      element = Studio({ preset, rows, catalog: preset.catalog, onDirtyChange() {}, onSaved() {}, actionsRef: { current: null } });
      for (const effect of effects.splice(0)) effect();
      await new Promise(resolve => setTimeout(resolve, 0));
      if (!dirty) break;
      dirty = false;
    }
  };
  await pump();

  // Default compact rows hide textareas until expanded
  assert.equal(collect(element, node => node.type === 'textarea').length, 0);
  assert.equal(collect(element, node => node.props?.['data-summary-row'] !== undefined).length, 2);

  // Filter to overridden only -> browser_open
  const statusSelect = collect(element, node => node.type === 'select' && node.props?.['aria-label'] === '按目录状态筛选')[0];
  statusSelect.props.onChange({ target: { value: 'overridden' } });
  await pump();
  assert.deepEqual(
    collect(element, node => node.props?.['data-summary-row'] !== undefined).map(n => n.props['data-summary-row']),
    ['browser_open'],
  );

  // Reset filter to all, search by summary text ("拉取请求") -> github_prs
  const statusSelect2 = collect(element, node => node.type === 'select' && node.props?.['aria-label'] === '按目录状态筛选')[0];
  statusSelect2.props.onChange({ target: { value: 'all' } });
  await pump();
  const searchInput = collect(element, node => node.type === 'input' && node.props?.['aria-label'] === '搜索按需目录工具')[0];
  searchInput.props.onChange({ target: { value: '拉取请求' } });
  await pump();
  assert.deepEqual(
    collect(element, node => node.props?.['data-summary-row'] !== undefined).map(n => n.props['data-summary-row']),
    ['github_prs'],
  );

  // Click 编辑 to expand inline textarea, edit text so it no longer matches "拉取请求", and verify row stays mounted (no focus drop)
  const editBtn = collect(element, node => node.type === 'button' && textOf(node) === '编辑')[0];
  editBtn.props.onClick();
  const previewBtn = collect(element, node => node.type === 'button' && textOf(node).startsWith('目录预览'))[0];
  previewBtn.props.onClick();
  await pump();
  const ghInput = collect(element, node => node.type === 'textarea' && node.props?.['aria-label'] === 'github_prs 的按需目录摘要')[0];
  assert.ok(ghInput !== undefined);
  assert.ok(textOf(element).includes('收起预览'));
  ghInput.props.onChange({ target: { value: '自定义 GitHub 变更摘要' } });
  await pump();
  assert.equal(
    collect(element, node => node.type === 'textarea' && node.props?.['aria-label'] === 'github_prs 的按需目录摘要').length,
    1,
    'expanded row must stay mounted while editing even when text stops matching search query',
  );

  // Clear search, click 恢复出厂, verify dirty filter & count include reset of saved override (browser_open)
  const clearSearch = collect(element, node => node.type === 'button' && node.props?.['aria-label'] === '清除搜索')[0];
  clearSearch.props.onClick();
  const resetBtn = collect(element, node => node.type === 'button' && textOf(node) === '恢复出厂')[0];
  resetBtn.props.onClick();
  await pump();
  const dirtyOpt = collect(element, node => node.type === 'option' && node.props?.value === 'dirty')[0];
  assert.equal(textOf(dirtyOpt), '未保存改动（1）', 'resetting a saved override must count as dirty');
  const statusSelect3 = collect(element, node => node.type === 'select' && node.props?.['aria-label'] === '按目录状态筛选')[0];
  statusSelect3.props.onChange({ target: { value: 'dirty' } });
  await pump();
  assert.deepEqual(
    collect(element, node => node.props?.['data-summary-row'] !== undefined).map(n => n.props['data-summary-row']),
    ['browser_open'],
  );
});

test('SummaryStudio supports per-cluster hint redraft without overwriting tool summaries and exposes unified 批量 AI 起草 label', async () => {
  const rows = [
    { name: 'browser_open', chars: 800, state: 'deferred', configured: true, upstream: false, reserved: false, exempt: false, stale: false, summary: '打开网页链接' },
    { name: 'browser_click', chars: 800, state: 'deferred', configured: true, upstream: false, reserved: false, exempt: false, stale: false, summary: '点击页面元素' },
  ];
  const preset = {
    id: 'standard',
    catalog: { chars: 120, text: '' },
    tools: [{ id: 'browser', name: '浏览器', builtin: true, hint: '', tools: [rows[0], rows[1]] }],
  };
  let states = [];
  let cursor = 0;
  let dirty = false;
  const effects = [];
  const deps = new Map();
  let effectCursor = 0;
  const React = {
    Fragment: 'fragment',
    createElement: (type, props, ...children) => ({ type, props: { ...(props ?? {}), children } }),
    useState: init => {
      const idx = cursor++;
      if (idx >= states.length) states.push(typeof init === 'function' ? init() : init);
      const set = next => {
        const prev = states[idx];
        states[idx] = typeof next === 'function' ? next(prev) : next;
        dirty = true;
      };
      return [states[idx], set];
    },
    useEffect: (fn, list) => {
      const index = effectCursor++;
      const previous = deps.get(index);
      const changed = previous === undefined || list === undefined
        || list.length !== previous.length
        || (list.length > 0 && list.some((item, position) => !Object.is(item, previous[position])));
      if (changed) {
        deps.set(index, list ?? []);
        effects.push(fn);
      }
    },
    useMemo: fn => fn(),
    useCallback: fn => fn,
    useRef: init => ({ current: init }),
  };
  const requests = [];
  const jsonRes = payload => ({
    ok: true,
    status: 200,
    headers: { get: name => (String(name).toLowerCase() === 'content-type' ? 'application/json' : null) },
    text: async () => JSON.stringify(payload),
    json: async () => payload,
  });
  const exported = loadClient({
    fetch: async (url, init = {}) => {
      requests.push({ url, method: init.method ?? 'GET', body: init.body });
      if (url.endsWith('/summaries') && (init.method ?? 'GET') === 'GET') {
        return jsonRes({
          entries: { browser_open: '已手写的工具摘要' },
          clusters: {},
          draft: { enabled: true, provider: 'deepseek', model: 'deepseek-chat', source: 'profile', lengthTier: 'standard' },
          warnings: [],
        });
      }
      if (url.endsWith('/summaries/draft') && init.method === 'POST') {
        return jsonRes({
          ok: true,
          drafts: { browser_open: '不应覆盖手写摘要的返回值' },
          clusterHints: { browser: '需要打开或操作网页时加载' },
        });
      }
      return jsonRes({});
    },
  }).factory(name => {
    if (name === 'react') return React;
    throw new Error(`unexpected require: ${name}`);
  });
  const Studio = exported.__test.SummaryStudio;
  let element;
  const pump = async () => {
    for (let round = 0; round < 8; round += 1) {
      cursor = 0;
      effectCursor = 0;
      element = Studio({ preset, rows, catalog: preset.catalog, onDirtyChange() {}, onSaved() {}, actionsRef: { current: null } });
      for (const effect of effects.splice(0)) effect();
      await new Promise(resolve => setTimeout(resolve, 0));
      if (!dirty) break;
      dirty = false;
    }
  };
  await pump();

  const batchBtn = collect(element, node => node.type === 'button' && textOf(node) === '批量 AI 起草（1）')[0];
  assert.ok(batchBtn !== undefined, 'SummaryStudio batch CTA must use unified 批量 AI 起草（N） label');

  const clusterRedraftBtn = collect(element, node => node.type === 'button' && node.props?.['aria-label'] === '重起草 浏览器 的簇级导语')[0];
  assert.ok(clusterRedraftBtn !== undefined, 'cluster hint row must expose 重起草 button');
  clusterRedraftBtn.props.onClick();
  await pump();

  const draftReq = requests.find(r => r.url.endsWith('/summaries/draft') && r.method === 'POST');
  assert.ok(draftReq !== undefined);
  assert.deepEqual(JSON.parse(draftReq.body), {
    preset: 'standard',
    names: ['browser_open', 'browser_click'],
    includeClusterHints: true,
    clusterHints: { browser: '' },
    clusterToolCounts: { browser: 2 },
  });

  const hintInput = collect(element, node => node.type === 'input' && node.props?.['aria-label'] === '浏览器 的簇级导语')[0];
  assert.equal(hintInput.props.value, '需要打开或操作网页时加载');
  assert.ok(textOf(element).includes('已手写的工具摘要'), 'redrafting cluster hint must not overwrite tool summary');
});

test('slim pane exposes shared draft model selector and persists route via PUT /draft-route', async () => {
  const rows = [
    { name: 'read_file', chars: 1800, descriptionChars: 900, state: 'resident', slimEligible: true, slimStatus: 'missing', slimChars: null, slimSavedChars: 0, upstream: false, reserved: false, exempt: false, stale: false, configured: false },
  ];
  const statePayload = {
    profile: { policyPath: '/tmp/tool-governance.json' },
    config: { exists: true, updatedAt: '2026-12-08T00:00:00Z' },
    slim: { maxLength: 400, minLength: 80, maxAllowedLength: 1200, recommendMinDesc: 600, entries: {}, staleNames: [], warnings: [] },
    scan: { scanned: true, toolCount: 1, totalChars: 1800, sessions: 5 },
    presets: [{
      id: 'standard',
      name: 'Standard',
      broken: false,
      configured: true,
      stalePreset: false,
      mode: 'governance',
      keep: [],
      keepPrefixes: [],
      presetOwn: [],
      warnings: [],
      activeAgents: 0,
      rows,
      tools: [{ id: 'core', name: '核心', builtin: true, tools: rows }],
      metrics: { toolCount: 1, totalChars: 1800, residentChars: 1800, slimCount: 0, slimSavedChars: 0, deferredChars: 0, disabledChars: 0, upstreamChars: 0, catalogChars: 0, netSaving: 0 },
    }],
  };
  const requests = [];
  await renderPanel(statePayload, [
    tree => {
      const slimPane = collect(tree, node => node.props?.['data-pane'] === 'slim')[0];
      if (!slimPane) return false;
      const modelSelect = collect(slimPane, node => node.type === 'select' && node.props?.['aria-label'] === '精简描述起草使用的模型')[0];
      if (!modelSelect) return false;
      modelSelect.props.onChange({ target: { value: JSON.stringify({ provider: 'deepseek', model: 'deepseek-chat' }) } });
      return true;
    },
  ], {}, requests);

  const routePut = requests.find(r => r.method === 'PUT' && r.url.endsWith('/draft-route'));
  assert.ok(routePut !== undefined, 'changing slim draft model selector must PUT /draft-route');
  assert.deepEqual(JSON.parse(routePut.body), { provider: 'deepseek', model: 'deepseek-chat' });
});

/**
 * Two presets sharing one tool name, so cross-preset slim drafts can be probed.
 * `write_file` is slim-eligible under both presets but saved only under the
 * second one, which is what a switch must not leak.
 */
function twoPresetSlimState() {
  const makeRows = () => [
    { name: 'write_file', chars: 1200, descriptionChars: 900, state: 'slim', slimEligible: true, slimStatus: 'ready', slimChars: 6, slimSavedChars: 894, upstream: false, reserved: false, exempt: false, stale: false, configured: true },
  ];
  const preset = (id, name) => {
    const rows = makeRows();
    return {
      id,
      name,
      broken: false,
      configured: true,
      stalePreset: false,
      mode: 'governance',
      keep: [],
      keepPrefixes: [],
      presetOwn: [],
      warnings: [],
      activeAgents: 0,
      rows,
      tools: [{ id: 'core', name: '核心', builtin: true, tools: rows }],
      metrics: { toolCount: 1, totalChars: 1200, residentChars: 306, slimCount: 1, slimSavedChars: 894, deferredChars: 0, disabledChars: 0, upstreamChars: 0, catalogChars: 0, netSaving: 0.75 },
    };
  };
  return {
    profile: { policyPath: '/tmp/tool-governance.json' },
    config: { exists: true, updatedAt: '2026-12-08T00:00:00Z' },
    slim: { maxLength: 400, minLength: 80, maxAllowedLength: 1200, recommendMinDesc: 600, entries: { write_file: { description: '已保存的精简文案', sourceHash: 'a'.repeat(64) } }, staleNames: [], warnings: [] },
    scan: { scanned: true, toolCount: 1, totalChars: 1200, sessions: 5 },
    presets: [preset('standard', 'Standard'), preset('cordis', 'Cordis')],
  };
}

/**
 * Visible slim-row text of one tool: the editor field when expanded, else the
 * collapsed preview line. Reading both keeps a switch verifiable whether or not
 * the row happens to be open.
 */
const slimRowText = (tree, name) => {
  const row = collect(tree, node => node.props?.['data-slim-row'] === name)[0];
  if (row === undefined) return undefined;
  const field = collect(row, node => node.type === 'textarea').at(0);
  if (field !== undefined) return String(field.props.value ?? '');
  const preview = collect(row, node => node.props?.className?.includes?.('dsh-tg-preview-line'))[0];
  return preview === undefined ? '' : textOf(preview);
};

test('slim drafts are bucketed per preset and never leak across a switch', async () => {
  let seenUnderCordis;
  let seenBackUnderStandard;
  const element = await renderPanel(twoPresetSlimState(), [
    // Type a draft under the first preset without saving it.
    tree => {
      const slimTab = collect(tree, node => node.type === 'button' && node.props?.role === 'tab' && textOf(node).startsWith('精简描述'))[0];
      if (slimTab === undefined) return false;
      slimTab.props.onClick();
      return true;
    },
    tree => {
      const edit = collect(tree, node => node.type === 'button' && node.props?.['aria-label'] === '编辑 write_file 精简描述')[0];
      if (edit === undefined) return false;
      edit.props.onClick();
      return true;
    },
    tree => {
      const field = collect(tree, node => node.type === 'textarea' && node.props?.['aria-label'] === 'write_file 精简描述')[0];
      if (field === undefined) return false;
      field.props.onChange({ target: { value: '标准预设的草稿文案' } });
      return true;
    },
    // Switch to the second preset: the shared tool name must not carry it over.
    tree => {
      const select = collect(tree, node => node.props?.['aria-label'] === '选择要配置的 Agent 预设')[0];
      if (select === undefined) return false;
      select.props.onChange({ target: { value: 'cordis' } });
      return true;
    },
    tree => {
      seenUnderCordis = slimRowText(tree, 'write_file');
      return true;
    },
    // Switch back: the first preset keeps its own draft.
    tree => {
      const select = collect(tree, node => node.props?.['aria-label'] === '选择要配置的 Agent 预设')[0];
      if (select === undefined) return false;
      select.props.onChange({ target: { value: 'standard' } });
      return true;
    },
    tree => {
      seenBackUnderStandard = slimRowText(tree, 'write_file');
      return true;
    },
  ]);
  assert.ok(
    !String(seenUnderCordis ?? '').includes('标准预设的草稿文案'),
    'the other preset must not show the first preset draft',
  );
  assert.equal(seenBackUnderStandard, '标准预设的草稿文案', 'returning to a preset restores its own draft');
  const restoredRow = collect(element, node => node.props?.['data-slim-row'] === 'write_file')[0];
  assert.ok(textOf(restoredRow).includes('标准预设的草稿文案'));
});

test('a slim draft alone raises the unsaved bar and 撤销 clears it', async () => {
  const element = await renderPanel(twoPresetSlimState(), [
    tree => {
      const slimTab = collect(tree, node => node.type === 'button' && node.props?.role === 'tab' && textOf(node).startsWith('精简描述'))[0];
      if (slimTab === undefined) return false;
      slimTab.props.onClick();
      return true;
    },
    tree => {
      const edit = collect(tree, node => node.type === 'button' && node.props?.['aria-label'] === '编辑 write_file 精简描述')[0];
      if (edit === undefined) return false;
      edit.props.onClick();
      return true;
    },
    tree => {
      const field = collect(tree, node => node.type === 'textarea' && node.props?.['aria-label'] === 'write_file 精简描述')[0];
      field.props.onChange({ target: { value: '未保存的精简草稿' } });
      return true;
    },
  ]);
  const bar = collect(element, node => node.props?.className === 'dsh-tg-float-bar')[0];
  assert.ok(bar !== undefined, 'a slim draft must surface the unsaved-changes bar');
  assert.ok(textOf(bar).includes('精简草稿未保存'));

  const discarded = await renderPanel(twoPresetSlimState(), [
    tree => {
      const slimTab = collect(tree, node => node.type === 'button' && node.props?.role === 'tab' && textOf(node).startsWith('精简描述'))[0];
      if (slimTab === undefined) return false;
      slimTab.props.onClick();
      return true;
    },
    tree => {
      const edit = collect(tree, node => node.type === 'button' && node.props?.['aria-label'] === '编辑 write_file 精简描述')[0];
      if (edit === undefined) return false;
      edit.props.onClick();
      return true;
    },
    tree => {
      const field = collect(tree, node => node.type === 'textarea' && node.props?.['aria-label'] === 'write_file 精简描述')[0];
      field.props.onChange({ target: { value: '未保存的精简草稿' } });
      return true;
    },
    tree => {
      const undo = collect(tree, node => node.type === 'button' && textOf(node) === '撤销')[0];
      if (undo === undefined) return false;
      undo.props.onClick();
      return true;
    },
  ]);
  assert.equal(
    collect(discarded, node => node.props?.className === 'dsh-tg-float-bar').length,
    0,
    '撤销 must clear the slim draft and retire the bar',
  );
  const discardedRow = collect(discarded, node => node.props?.['data-slim-row'] === 'write_file')[0];
  assert.ok(!textOf(discardedRow).includes('未保存的精简草稿'), 'the draft text must be gone after 撤销');
});

test('cluster bulk apply skips same-class-loader protected tools', async () => {
  const rows = [
    v3Row({ name: 'bash', chars: 900 }),
    v3Row({ name: 'conflict_tool', chars: 800, conflictLoader: true }),
  ];
  const element = await renderPanel({
    profile: { policyPath: '/tmp/tool-governance.json' },
    config: { exists: true, updatedAt: '2026-12-08T00:00:00Z' },
    scan: { scanned: true, toolCount: 2, totalChars: 1700, sessions: 4 },
    presets: [{
      id: 'standard',
      name: 'Standard',
      broken: false,
      configured: true,
      stalePreset: false,
      mode: 'governance',
      keep: [],
      keepPrefixes: [],
      presetOwn: [],
      warnings: [],
      activeAgents: 0,
      rows,
      tools: [{ id: 'core', name: '核心', builtin: true, tools: rows }],
      metrics: { toolCount: 2, totalChars: 1700, residentChars: 1700, deferredChars: 0, disabledChars: 0, upstreamChars: 0, catalogChars: 0, netSaving: 0 },
    }],
  }, [
    tree => {
      const clusterSeg = collect(tree, node => typeof node.type === 'function' && node.props?.ariaLabel === '核心 工具簇策略')[0];
      if (clusterSeg === undefined) return false;
      clusterSeg.props.onChange('deferred');
      return true;
    },
  ]);
  const bashSeg = collect(element, node => typeof node.type === 'function' && node.props?.ariaLabel === 'bash 策略')[0];
  assert.equal(bashSeg.props.value, 'deferred', 'a plain tool follows the cluster bulk action');
  // A protected same-class loader row offers no tri-state at all: it stays
  // pinned resident and shows the 保护 badge instead of an editable control.
  assert.equal(
    collect(element, node => typeof node.type === 'function' && node.props?.ariaLabel === 'conflict_tool 策略').length,
    0,
    'a protected same-class loader tool exposes no editable state control',
  );
  assert.ok(textOf(element).includes('保护'), 'the protected row keeps its 保护 badge');
});

test('switching presets resets the status filter and the empty state names it', async () => {
  const state = twoPresetSlimState();
  state.presets[1].rows = [
    v3Row({ name: 'other_tool', chars: 400 }),
  ];
  state.presets[1].tools = [{ id: 'core', name: '核心', builtin: true, tools: state.presets[1].rows }];
  const element = await renderPanel(state, [
    tree => {
      const select = collect(tree, node => node.type === 'select' && node.props?.['aria-label'] === '按状态筛选')[0];
      if (select === undefined) return false;
      select.props.onChange({ target: { value: 'disabled' } });
      return true;
    },
  ]);
  // The empty state must name the active filter, not a nonexistent option.
  const emptyText = textOf(element);
  assert.ok(emptyText.includes('当前筛选「禁用」下没有工具'), 'empty state names the active filter');
  assert.ok(collect(element, node => node.type === 'button' && textOf(node) === '清除筛选').length === 1);

  const switched = await renderPanel(state, [
    tree => {
      const select = collect(tree, node => node.type === 'select' && node.props?.['aria-label'] === '按状态筛选')[0];
      if (select === undefined) return false;
      select.props.onChange({ target: { value: 'disabled' } });
      return true;
    },
    tree => {
      const select = collect(tree, node => node.props?.['aria-label'] === '选择要配置的 Agent 预设')[0];
      if (select === undefined) return false;
      select.props.onChange({ target: { value: 'cordis' } });
      return true;
    },
  ]);
  const filterSelect = collect(switched, node => node.type === 'select' && node.props?.['aria-label'] === '按状态筛选')[0];
  assert.equal(filterSelect.props.value, 'all', 'a preset switch resets the status filter');
  assert.ok(textOf(switched).includes('other_tool'), 'the new preset lists its tools after the switch');
});

test('the other-preset pill jumps to the preset holding an unsaved draft', async () => {
  const state = twoPresetSlimState();
  const element = await renderPanel(state, [
    tree => {
      const slimTab = collect(tree, node => node.type === 'button' && node.props?.role === 'tab' && textOf(node).startsWith('精简描述'))[0];
      if (slimTab === undefined) return false;
      slimTab.props.onClick();
      return true;
    },
    tree => {
      const edit = collect(tree, node => node.type === 'button' && node.props?.['aria-label'] === '编辑 write_file 精简描述')[0];
      if (edit === undefined) return false;
      edit.props.onClick();
      return true;
    },
    tree => {
      const field = collect(tree, node => node.type === 'textarea' && node.props?.['aria-label'] === 'write_file 精简描述')[0];
      field.props.onChange({ target: { value: '标准预设的草稿' } });
      return true;
    },
    tree => {
      const select = collect(tree, node => node.props?.['aria-label'] === '选择要配置的 Agent 预设')[0];
      if (select === undefined) return false;
      select.props.onChange({ target: { value: 'cordis' } });
      return true;
    },
  ]);
  const pill = collect(element, node => node.type === 'button' && node.props?.className?.includes?.('dsh-tg-pill-action'))[0];
  assert.ok(pill !== undefined, 'the unsaved pill is an actionable control');
  assert.ok(textOf(pill).includes('另有 1 个预设未保存'));
  pill.props.onClick();
  // Re-render through the returned element chain is not needed: the handler is
  // the documented jump, and the preset selector is the observable target.
  const afterJump = await renderPanel(state, [
    tree => {
      const slimTab = collect(tree, node => node.type === 'button' && node.props?.role === 'tab' && textOf(node).startsWith('精简描述'))[0];
      if (slimTab === undefined) return false;
      slimTab.props.onClick();
      return true;
    },
    tree => {
      const edit = collect(tree, node => node.type === 'button' && node.props?.['aria-label'] === '编辑 write_file 精简描述')[0];
      if (edit === undefined) return false;
      edit.props.onClick();
      return true;
    },
    tree => {
      const field = collect(tree, node => node.type === 'textarea' && node.props?.['aria-label'] === 'write_file 精简描述')[0];
      field.props.onChange({ target: { value: '标准预设的草稿' } });
      return true;
    },
    tree => {
      const select = collect(tree, node => node.props?.['aria-label'] === '选择要配置的 Agent 预设')[0];
      if (select === undefined) return false;
      select.props.onChange({ target: { value: 'cordis' } });
      return true;
    },
    tree => {
      const pillNow = collect(tree, node => node.type === 'button' && node.props?.className?.includes?.('dsh-tg-pill-action'))[0];
      if (pillNow === undefined) return false;
      pillNow.props.onClick();
      return true;
    },
  ]);
  const presetSelect = collect(afterJump, node => node.props?.['aria-label'] === '选择要配置的 Agent 预设')[0];
  assert.equal(presetSelect.props.value, 'standard', 'clicking the pill returns to the dirty preset');
});

test('the slim view opens on 全部 so its tab count matches the list, and empty states quote real options', async () => {
  const rows = [
    { name: 'read_file', chars: 1800, descriptionChars: 900, state: 'slim', slimEligible: true, slimStatus: 'ready', slimChars: 40, slimSavedChars: 860, upstream: false, reserved: false, exempt: false, stale: false, configured: true },
    { name: 'feishu_doc', chars: 2200, descriptionChars: 1100, state: 'slim', slimEligible: true, slimStatus: 'missing', slimChars: null, slimSavedChars: 0, upstream: false, reserved: false, exempt: false, stale: false, configured: true },
  ];
  const statePayload = {
    profile: { policyPath: '/tmp/tool-governance.json' },
    config: { exists: true, updatedAt: '2026-12-08T00:00:00Z' },
    slim: { maxLength: 400, minLength: 80, maxAllowedLength: 1200, recommendMinDesc: 600, entries: { read_file: { description: '按行读取本地文档', sourceHash: 'a'.repeat(64) } }, staleNames: [], warnings: [] },
    scan: { scanned: true, toolCount: 2, totalChars: 4000, sessions: 5 },
    presets: [{
      id: 'standard',
      name: 'Standard',
      broken: false,
      configured: true,
      stalePreset: false,
      mode: 'governance',
      keep: [],
      keepPrefixes: [],
      presetOwn: [],
      warnings: [],
      activeAgents: 0,
      rows,
      tools: [
        { id: 'core', name: '核心工具', builtin: true, tools: [rows[0]] },
        { id: 'mcp-feishu', name: '飞书扩展', builtin: false, tools: [rows[1]] },
      ],
      metrics: { toolCount: 2, totalChars: 4000, residentChars: 3140, slimCount: 1, slimSavedChars: 860, deferredChars: 0, disabledChars: 0, upstreamChars: 0, catalogChars: 0, netSaving: 0.21 },
    }],
  };

  let defaultFilter;
  let listedOnOpen;
  let tabCount;
  let staleEmptyText = '';
  const element = await renderPanel(statePayload, [
    tree => {
      const slimTab = collect(tree, node => node.type === 'button' && node.props?.role === 'tab' && textOf(node).startsWith('精简描述'))[0];
      if (slimTab === undefined) return false;
      const label = textOf(slimTab);
      const paren = /（(\d+)）/.exec(label);
      tabCount = paren === null ? undefined : Number(paren[1]);
      slimTab.props.onClick();
      return true;
    },
    tree => {
      const slimPane = collect(tree, node => node.props?.['data-pane'] === 'slim')[0];
      defaultFilter = collect(slimPane, node => node.type === 'select' && node.props?.['aria-label'] === '按精简状态筛选')[0]?.props.value;
      listedOnOpen = collect(slimPane, node => node.props?.['data-slim-row'] !== undefined).length;
      return true;
    },
    tree => {
      const slimPane = collect(tree, node => node.props?.['data-pane'] === 'slim')[0];
      const select = collect(slimPane, node => node.type === 'select' && node.props?.['aria-label'] === '按精简状态筛选')[0];
      select.props.onChange({ target: { value: 'stale' } });
      return true;
    },
    tree => {
      const slimPane = collect(tree, node => node.props?.['data-pane'] === 'slim')[0];
      staleEmptyText = textOf(slimPane);
      return true;
    },
  ]);

  assert.equal(defaultFilter, 'all', 'the slim view opens on 全部 like the approved prototype');
  assert.equal(listedOnOpen, 2, 'every eligible tool is listed on open');
  assert.equal(tabCount, listedOnOpen, 'the tab count and the list share one basis');
  // The empty state must name the filter with the same words the dropdown uses.
  assert.ok(staleEmptyText.includes('当前筛选「已陈旧」下没有工具'), 'the empty state quotes an option that exists');
  assert.ok(textOf(element).includes('全部（2）') || listedOnOpen === 2);
  assert.equal(collect(element, node => node.type === 'button' && textOf(node) === '清除筛选').length, 1);
});

test('theme tones and surfaces are declared per theme and no longer lean on host tokens that do not exist', () => {
  const entry = loadClient();
  const exported = entry.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() }));
  const source = readFileSync(join(here, '..', 'src', 'client.js'), 'utf8');

  // The host publishes no success text token; both themes must therefore carry
  // an explicit value that clears WCAG AA on their own surface.
  assert.ok(!source.includes('--dsw-alias-state-success-label'), 'no reference to an undefined host success text token');
  assert.ok(!source.includes('--dsw-static-green-700'), 'no reference to an undefined static green');
  for (const tone of ['ok', 'warn', 'error']) {
    assert.ok(source.includes(`--dsh-tg-tone-${tone}:`), `light tone ${tone} is declared`);
  }
  const darkBlock = /body\[data-ds-dark-theme\] \[data-tg-scope\]\{([^}]*)\}/.exec(source);
  assert.ok(darkBlock !== null, 'the dark theme block exists');
  for (const tone of ['ok', 'warn', 'error']) {
    assert.ok(darkBlock[1].includes(`--dsh-tg-tone-${tone}:`), `dark tone ${tone} is overridden`);
  }
  // Layer-1 and layer-2 are the same white in the light theme, so the panel
  // declares its own secondary surface instead of trusting the alias.
  assert.ok(source.includes('--dsh-tg-surface-2:'), 'the panel declares a secondary surface');
  assert.ok(!/box-shadow:\s*0 \d+px \d+px rgba\(0,0,0,\.\d+\)/.test(source), 'no hard-coded black shadows remain');
  assert.ok(!source.includes('brightness(1.08)'), 'the primary hover no longer fakes a change with a filter');
  assert.ok(source.includes('--dsw-focus-ring-color'), 'focus rings read the host ring colour');
  // A hover-only affordance must not fire on touch screens.
  const hoverRules = source.split('\n').filter(line => line.includes(':hover:not(:disabled)'));
  assert.ok(hoverRules.length > 0);
  for (const line of hoverRules) {
    assert.ok(line.startsWith('@media (hover:hover){'), `hover rule is guarded: ${line.slice(0, 40)}`);
  }
  assert.equal(typeof exported.__test.slimDirtyNames, 'function');
});

test('both tab strips support roving focus with the arrow keys, Home and End', () => {
  const entry = loadClient();
  const { tablistKeyHandler, TOP_TAB_IDS, SUB_TAB_IDS } = entry.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() })).__test;

  // The panel runs inside a vm realm, so compare copies rather than prototypes.
  assert.deepEqual(Array.from(TOP_TAB_IDS), ['config', 'stats']);
  assert.deepEqual(Array.from(SUB_TAB_IDS), ['policy', 'slim', 'summaries']);

  const press = (ids, active, keys) => {
    const picked = [];
    const handler = tablistKeyHandler(ids, active, id => picked.push(id));
    for (const key of keys) handler({ key, preventDefault() {} });
    return picked;
  };

  assert.deepEqual(press(SUB_TAB_IDS, 'slim', ['ArrowRight']), ['summaries'], 'right wraps forward');
  assert.deepEqual(press(SUB_TAB_IDS, 'summaries', ['ArrowRight']), ['policy'], 'right wraps past the end');
  assert.deepEqual(press(SUB_TAB_IDS, 'policy', ['ArrowLeft']), ['summaries'], 'left wraps backwards');
  assert.deepEqual(press(SUB_TAB_IDS, 'slim', ['Home']), ['policy']);
  assert.deepEqual(press(SUB_TAB_IDS, 'slim', ['End']), ['summaries']);
  assert.deepEqual(press(TOP_TAB_IDS, 'config', ['ArrowLeft']), ['stats'], 'two-tab strip wraps both ways');
  assert.deepEqual(press(SUB_TAB_IDS, 'slim', ['Tab', 'Enter', 'Escape']), [], 'other keys are left to the browser');
});

test('E batch: accessible names and roles on rows, dots, alerts, tabs and the wizard dialog', async () => {
  const rows = [
    { name: 'read_file', chars: 1800, descriptionChars: 900, state: 'slim', slimEligible: true, slimStatus: 'ready', slimChars: 40, slimSavedChars: 860, upstream: false, reserved: false, exempt: false, stale: false, configured: true, summary: '读取文件' },
    { name: 'feishu_doc', chars: 2200, descriptionChars: 1100, state: 'resident', slimEligible: true, slimStatus: 'missing', slimChars: null, slimSavedChars: 0, upstream: false, reserved: false, exempt: false, stale: false, configured: false, summary: '读取飞书文档' },
  ];
  const statePayload = {
    profile: { policyPath: '/tmp/tool-governance.json' },
    config: { exists: true, updatedAt: '2026-12-08T00:00:00Z' },
    slim: { maxLength: 400, minLength: 80, maxAllowedLength: 1200, recommendMinDesc: 600, entries: { read_file: { description: '按行读取', sourceHash: 'a'.repeat(64) } }, staleNames: [], warnings: [] },
    scan: { scanned: true, toolCount: 2, totalChars: 4000, sessions: 5 },
    presets: [{
      id: 'standard',
      name: 'Standard',
      broken: false,
      configured: true,
      stalePreset: false,
      mode: 'governance',
      keep: [],
      keepPrefixes: [],
      presetOwn: [],
      warnings: [],
      activeAgents: 0,
      rows,
      tools: [{ id: 'core', name: '核心工具', builtin: true, tools: rows }],
      metrics: { toolCount: 2, totalChars: 4000, residentChars: 2140, slimCount: 1, slimSavedChars: 860, deferredChars: 1800, disabledChars: 0, upstreamChars: 0, catalogChars: 0, netSaving: 0.5 },
    }],
  };

  // Editing a state makes the panel dirty, which is the only moment the
  // decorative dirty dots are rendered at all.
  const element = await renderPanel(statePayload, [
    tree => {
      const seg = collect(tree, node => typeof node.type === 'function' && node.props?.ariaLabel === 'feishu_doc 策略')[0];
      if (seg === undefined) return false;
      seg.props.onChange('deferred');
      return true;
    },
    tree => {
      const slimTab = collect(tree, node => node.type === 'button' && node.props?.['role'] === 'tab' && textOf(node).startsWith('精简描述'))[0];
      if (slimTab === undefined) return false;
      slimTab.props.onClick();
      return true;
    },
    tree => {
      const slimPane = collect(tree, node => node.props?.['data-pane'] === 'slim')[0];
      const row = collect(slimPane, node => node.props?.['data-slim-row'] === 'read_file')[0];
      const head = collect(row, node => node.props?.role === 'button')[0];
      head?.props?.onKeyDown?.({ key: 'Enter', preventDefault() {} });
      return true;
    },
  ]);

  const panels = collect(element, node => node.props?.['role'] === 'tabpanel');
  assert.ok(panels.length >= 2, 'the visible pane and the outer config panel are both tabpanels');
  for (const panel of panels) {
    assert.ok(panel.props['aria-labelledby'] !== undefined || panel.props['aria-label'] !== undefined, 'every tabpanel has an accessible name');
  }
  const tabs = collect(element, node => node.props?.['role'] === 'tab');
  assert.ok(tabs.length >= 5);
  for (const tab of tabs) {
    assert.equal(typeof tab.props.id, 'string', 'every tab is addressable for roving focus');
    assert.equal(typeof tab.props['aria-controls'], 'string');
    assert.ok(tab.props.tabIndex === 0 || tab.props.tabIndex === -1, 'only the active tab is in the tab order');
  }
  const dots = collect(element, node => node.props?.className === 'dsh-tg-dirty-dot');
  assert.ok(dots.length > 0, 'a dirty panel renders its markers');
  for (const dot of dots) {
    assert.equal(dot.props['aria-hidden'], true);
    assert.equal(dot.props['aria-label'], undefined, 'a decorative dot carries no name of its own');
  }
  const slimHead = collect(element, node => node.props?.role === 'button' && node.props?.tabIndex === 0 && typeof node.props?.onKeyDown === 'function')[0];
  assert.ok(slimHead !== undefined, 'row heads are operable by keyboard, not only by mouse');
});

test('the message bar announces errors assertively and successes politely, and the wizard is a labelled modal dialog', async () => {
  const entry = loadClient();
  // createElement must keep type and props so the returned tree is inspectable.
  const fakeReact = {
    createElement(type, props, ...children) { return { type, props: props ?? {}, children } },
    useState() { return [undefined, () => {}] },
    useEffect() {},
    useMemo(fn) { return fn() },
  };
  const { MessageBar } = entry.factory(() => fakeReact).__test;

  const errorBar = MessageBar({ message: { tone: 'error', text: '保存失败' }, onClose: () => {} });
  assert.equal(errorBar.props.role, 'alert', 'an error interrupts the reader');
  assert.equal(errorBar.props['aria-live'], 'assertive');
  const okBar = MessageBar({ message: { tone: 'ok', text: '已保存' }, onClose: () => {} });
  assert.equal(okBar.props.role, 'status', 'a success waits its turn');
  assert.equal(okBar.props['aria-live'], 'polite');

  const source = readFileSync(join(here, '..', 'src', 'client.js'), 'utf8');
  // The wizard is a modal surface: it must be labelled, modal, and escapable.
  assert.ok(/role: 'dialog'/.test(source), 'the wizard declares itself a dialog');
  assert.ok(/['"]aria-modal['"]: true/.test(source), 'and states that it is modal');
  const dialog = /role: 'dialog'[\s\S]{0,900}?['"]aria-labelledby['"]: '([^']+)'/.exec(source);
  assert.ok(dialog !== null, 'the dialog is labelled by its own title');
  assert.ok(source.includes(`id: '${dialog[1]}'`), 'the referenced title element carries that id');
  // The Escape handler must live on the dialog itself: a whole-file search for
  // "Escape" was satisfied by the more menu and hid the missing one here.
  const handler = /role: 'dialog'[\s\S]{0,900}?onKeyDown: event => \{[\s\S]{0,400}?event\.key !== 'Escape'/.exec(source);
  assert.ok(handler !== null, 'the dialog root handles Escape itself');
  // Every table header names its column for screen readers.
  const ths = source.match(/h\('th'/g) ?? [];
  const scoped = source.match(/h\('th', \{[^}]*scope: 'col'/g) ?? [];
  assert.equal(scoped.length, ths.length, 'each table header declares its scope');
});

test('E4: the more menu trap returns focus to its trigger and remains reachable from the header', async () => {
  const entry = loadClient();
  const source = readFileSync(join(here, '..', 'src', 'client.js'), 'utf8');
  // The trigger is addressable and announces the menu it owns.
  assert.ok(source.includes("id: 'dsh-tg-more-btn'"), 'the trigger has an id so focus can return to it');
  assert.ok(source.includes("'aria-controls': 'dsh-tg-more-menu'"));
  assert.ok(source.includes("role: 'menu', id: 'dsh-tg-more-menu'"));
  // Escape closes the menu and restores focus instead of orphaning it.
  const escapeBlock = /getElementById\('dsh-tg-more-menu'\)[\s\S]{0,1000}?event\.key === 'Escape'[\s\S]{0,400}?\}/.exec(source);
  assert.ok(escapeBlock !== null);
  assert.ok(escapeBlock[0].includes("getElementById('dsh-tg-more-btn')"), 'Escape returns focus to the trigger');
  // The items are real menu items, and disabled ones are skipped by the walker.
  assert.ok(source.includes("querySelectorAll('[role=\"menuitem\"]:not([disabled])')"));
  assert.equal(typeof entry, 'object', 'the module still registers cleanly');
});

test('F batch groundwork: the panel declares container-query breakpoints instead of viewport ones', () => {
  const source = readFileSync(join(here, '..', 'src', 'client.js'), 'utf8');
  const css = source.slice(source.indexOf('const PANEL_CSS = `'), source.indexOf('`\n\n    const TOKEN'));
  assert.ok(css.includes('container-type:inline-size'), 'the root establishes a size container');
  const viewportQueries = css.match(/@media[^{]*max-width[^{]*\{/g) ?? [];
  for (const query of viewportQueries) {
    assert.ok(/min-width|hover|pointer/.test(query), `no viewport max-width rule remains: ${query}`);
  }
  const containerQueries = css.match(/@container[^{]*\(max-width:[^)]*\)/g) ?? [];
  assert.ok(containerQueries.length > 0, 'narrow layouts key off the panel width, not the window');
  // The host panel is 824px wide but the content column measured 564px, so the
  // first breakpoint must sit below that, not at a desktop-viewport guess.
  for (const query of containerQueries) {
    const value = Number(/(\d+)px/.exec(query)?.[1] ?? NaN);
    assert.ok(Number.isFinite(value) && value <= 564, `breakpoint ${value}px is within the measured content width`);
  }
});

test('G batch: bulk resident keeps upstream 禁用, stats split the two denominators, and every dead end explains itself', async () => {
  const entry = loadClient();
  const { presetStats } = entry.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() })).__test;

  // G4: the stacked bar and the KPI must describe the same governed budget.
  const rows = [
    { name: 'bash', chars: 1000, state: 'resident', configured: true },
    { name: 'big', chars: 500, state: 'deferred', configured: true },
    { name: 'up', chars: 300, state: 'resident', upstream: true, configured: true },
  ];
  const stats = presetStats(
    { mode: 'governance', rows, presetOwn: [], keep: [], keepPrefixes: [], catalog: { chars: 50 } },
    { mode: 'governance', tools: { big: 'deferred' }, keep: [], keepPrefixes: [] },
  );
  assert.equal(stats.totalChars, stats.residentChars + stats.slimSavedChars + stats.deferredChars + stats.disabledChars);
  assert.equal(typeof stats.upstreamChars, 'number');
  assert.equal(stats.budgetChars, stats.totalChars + (stats.upstreamChars ?? 0), 'the bar denominator adds the upstream part explicitly');
  assert.ok(stats.withCatalogSaving >= 0 && stats.withCatalogSaving <= 1);

  const source = readFileSync(join(here, '..', 'src', 'client.js'), 'utf8');
  // G1: a policy draft stays reachable from every sub-view.
  assert.ok(source.includes('activeSummaryDirty || slimDraftDirty || dirty'), 'the summary view also surfaces a policy draft');
  // G2: a broken preset is named in both views.
  assert.ok(source.includes('的注册记录已损坏，宿主不会加载它'), 'the config view explains a broken preset');
  assert.ok(source.includes("t(\"损坏\"))"), 'the stats table badges it');
  // The catalog saving is marked as pending save while the draft deferred set
  // differs from the saved catalog text.
  assert.ok(source.includes('catalogStale') && source.includes('t("待保存")'), 'a stale catalog saving carries the pending-save badge');
  // G3/Q6: the bulk action no longer wipes a stored upstream 禁用, and it
  // reports what it preserved (a title written before the click cannot).
  const bulk = /\}, t\("全设为常驻"\)\)/.exec(source);
  assert.ok(bulk !== null);
  const bulkBody = source.slice(source.lastIndexOf('onClick:', bulk.index), bulk.index);
  assert.ok(bulkBody.includes('row.upstream') && bulkBody.includes('row.stale'), 'bulk resident preserves upstream and stale entries');
  assert.ok(bulkBody.includes('preserved += 1'), 'the handler counts the entries it preserved');
  assert.ok(bulkBody.includes('setMessage('), 'and reports the count afterwards');
  // G6: the three dead ends name their reason.
  assert.ok(source.includes('正在切换起草模型，切换完成后即可起草'));
  assert.ok(source.includes('也可以把对应工具改回「常驻」或「按需」'));
  assert.ok(source.includes('刷新中…'));
});

test('D1: the panel translates through the host locale service and falls back to its Chinese source', () => {
  const entry = loadClient();
  const fakeReact = { createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }), useState: () => [undefined, () => {}], useEffect() {}, useMemo: fn => fn() };
  const exported = entry.factory(() => fakeReact);

  // A host without the locale service still mounts: no throw, no undefined.
  const registrations = [];
  const slots = { inject: (_name, run) => run(), register: (options, Component) => registrations.push({ options, Component }) };
  exported.apply({
    slots,
    effect: fn => fn(),
    get: () => undefined,
  });
  assert.equal(registrations.length, 1);
  assert.equal(registrations[0].options.label(), '工具治理', 'the section label falls back to Chinese');

  // With the service, the panel registers both dictionaries and rebinds t.
  const registered = [];
  const bound = [];
  exported.apply({
    slots,
    effect: fn => fn(),
    get: name => (name === 'locale'
      ? {
          register: (ns, dicts) => { registered.push({ ns, dicts }); return () => {} },
          bind: ns => { bound.push(ns); return key => `EN:${key}` },
        }
      : undefined),
  });
  assert.equal(registered.length, 1);
  assert.equal(registered[0].ns, 'plugin.toolGovernance');
  assert.deepEqual(Object.keys(registered[0].dicts).sort(), ['en', 'zh']);
  assert.deepEqual(bound, ['plugin.toolGovernance']);
  assert.equal(registrations.at(-1).options.label(), 'EN:工具治理', 'the label now goes through the bound translator');

  // Every English entry is a real translation, and the Chinese map is identity.
  const { DICTIONARY_EN, DICTIONARY_ZH } = exported.__test;
  const keys = Object.keys(DICTIONARY_EN);
  assert.ok(keys.length > 400, `the dictionary covers the whole panel (${keys.length} keys)`);
  for (const key of keys) {
    assert.equal(DICTIONARY_ZH[key], key, 'the Chinese dictionary maps every key to itself');
    assert.ok(DICTIONARY_EN[key].length > 0, `no empty translation for ${key}`);
    assert.ok(!/[\u4e00-\u9fa5]/.test(DICTIONARY_EN[key]) || DICTIONARY_EN[key].includes('{p'),
      `English entry for "${key}" still contains Chinese`);
  }
  // Placeholder names survive translation, so no argument is silently dropped.
  // An entry may declare extra placeholders (the 万 entry carries both the 万
  // count and the thousands count so neither locale rescales), but it must never
  // drop one the caller passes.
  for (const key of keys) {
    const inKey = [...key.matchAll(/\{(p\d+)\}/g)].map(m => m[1]).sort();
    const inEn = [...DICTIONARY_EN[key].matchAll(/\{(p\d+)\}/g)].map(m => m[1]).sort();
    // The 万 entry is the one deliberate exception: zh reads {p0} (万) and en
    // reads {p1} (thousands), so each locale uses exactly one of the two.
    const renames = key.includes('万') ? { p0: 'p1' } : {};
    for (const name of inKey) {
      const expected = renames[name] ?? name;
      assert.ok(inEn.includes(expected), `translation of "${key}" keeps ${name} as ${expected}`);
    }
  }
});

test('D1: every t() call site has a dictionary entry', () => {
  const entry = loadClient();
  const exported = entry.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() }));
  const dict = exported.__test.DICTIONARY_EN;
  const raw = readFileSync(join(here, '..', 'src', 'client.js'), 'utf8');
  // The dictionaries are the one place Chinese literals legitimately stand on
  // their own (they are the keys), so the scan skips both blocks.
  const dictStart = raw.indexOf('const DICTIONARY_EN = {');
  const dictEnd = raw.indexOf('Object.fromEntries(Object.keys(DICTIONARY_EN)', dictStart);
  const file = raw.slice(0, dictStart) + raw.slice(dictEnd);

  // Walk the source once, skipping comments, and collect the string literals
  // that reach the translator plus any literal that does not.
  const literals = [];
  let i = 0;
  while (i < file.length) {
    const ch = file[i];
    if (ch === '/' && file[i + 1] === '/') { while (i < file.length && file[i] !== '\n') i++; continue; }
    if (ch === '/' && file[i + 1] === '*') { i += 2; while (i < file.length && !(file[i] === '*' && file[i + 1] === '/')) i++; i += 2; continue; }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      const start = i;
      i++;
      while (i < file.length && file[i] !== quote) { if (file[i] === '\\') i++; i++; }
      const text = file.slice(start + 1, i);
      i++;
      // `request('/state')` also ends in `t(`; only a standalone call counts.
      literals.push({ text, translated: /(?:^|[^\w$.])t\($/.test(file.slice(Math.max(0, start - 6), start)) });
      continue;
    }
    i++;
  }
  const cjk = /[\u4e00-\u9fa5]/;
  // Template literals carrying Chinese are wrapped as a whole, so only the
  // inner expressions can still hold raw text; the code below checks the ones
  // that are not already translated.
  const used = new Set(literals.filter(item => item.translated).map(item => item.text.replace(/\\(.)/g, '$1')));
  const missing = [...used].filter(key => !(key in dict));
  assert.deepEqual(missing, [], 'no call site is missing from the dictionary');

  // Nested argument literals reach t() as parameters, not as keys; only the
  // ones passed straight to t( are keys and must be covered above.

  const untranslated = literals.filter(item => !item.translated && cjk.test(item.text) && !item.text.includes('{p'));
  assert.deepEqual(untranslated.map(item => item.text), [], 'no Chinese literal escapes the translator');
});

test('F4: the preview column stays usable at the widths each grid tier actually serves', () => {
  const source = readFileSync(join(here, '..', 'src', 'client.js'), 'utf8');
  // The regression this guards: the base grid reserved 168+90+78+112 = 448px of
  // fixed columns inside a 564px content column, leaving ~64px for the preview
  // text — about two characters, so every slim description wrapped to two or
  // three lines. Comparing "fixed width of base" against a hardcoded list is
  // vacuous (minmax() tokens are not plain px, so the sum silently undercounts);
  // this measures the preview column the way the browser lays it out.
  const gridOf = (selector, scope) => {
    const match = new RegExp(`\\${selector}\\{[^}]*grid-template-columns:([^;}]+)`).exec(scope);
    assert.ok(match !== null, `grid definition for ${selector} exists`);
    const tokens = match[1].trim().split(/\s+(?![^(]*\))/);
    return {
      columns: tokens.length,
      // A flexible track contributes its minimum to the reserved width.
      fixed: tokens
        .map(token => /^minmax\(\s*(\d+)px/.exec(token)?.[1] ?? /^(\d+)px$/.exec(token)?.[1])
        .filter(Boolean)
        .map(Number)
        .reduce((sum, value) => sum + value, 0),
    };
  };

  const narrowBlock = /@container tg \(max-width:560px\)\{[\s\S]*?\n\}/.exec(source);
  assert.ok(narrowBlock !== null, 'the 560px container tier exists');

  // The panel's measured content column, and the tier boundary itself.
  const cases = [
    { label: 'default tier at the measured 564px column', selector: '.dsh-tg-slim-row', scope: source, width: 564 },
    { label: 'narrow tier at its 560px boundary', selector: '.dsh-tg-slim-row', scope: narrowBlock[0], width: 560 },
    { label: 'default summary row at 564px', selector: '.dsh-tg-sum-row', scope: source, width: 564 },
    { label: 'narrow summary row at 560px', selector: '.dsh-tg-sum-row', scope: narrowBlock[0], width: 560 },
  ];
  for (const item of cases) {
    const grid = gridOf(item.selector, item.scope);
    // 20px horizontal padding and 8px between each pair of columns, per PANEL_CSS.
    const preview = item.width - 20 - (grid.columns - 1) * 8 - grid.fixed;
    assert.ok(preview >= 150,
      `${item.label}: the flexible preview column gets ${preview.toFixed(0)}px, needs 150px`);
    // A track that collapses to nothing means the row cannot describe a tool.
    assert.ok(grid.fixed < item.width - 20, `${item.label}: the fixed columns leave room for the preview`);
  }

  // Below 440px the header becomes one wrapping line instead of a 2-column grid,
  // otherwise its labels alternate across lines.
  assert.match(source, /\.dsh-tg-tool-head\{display:flex;flex-wrap:wrap/,
    'the stacked header collapses into a single wrapping line');
});


test('D2: no hook may be declared after Panel\'s early returns (React #310 guard)', () => {
  // The harness above simulates hooks through a shared cursor, but it does not
  // fail when the count changes between renders — which is exactly how a
  // useCallback added below Panel's loading/error early returns shipped and
  // crashed the real panel with React #310. This asserts the invariant
  // directly against the source instead: inside Panel, no hook may appear after
  // the first top-level `return`.
  const file = readFileSync(join(here, '..', 'src', 'client.js'), 'utf8');
  const lines = file.split('\n');
  const start = lines.findIndex(line => /^    function Panel\(props\) \{/.test(line));
  assert.ok(start >= 0, 'Panel exists');
  const end = lines.findIndex((line, index) => index > start && /^    \}/.test(line));
  assert.ok(end > start, 'Panel has an end');

  const hookPattern = /\b(useState|useEffect|useMemo|useCallback|useRef)\s*\(/;
  // An early return is a top-level `if (...) {` immediately followed by a
  // `return`; the return itself is indented one level deeper than the if.
  let firstReturn = -1;
  for (let index = start; index < end && firstReturn < 0; index += 1) {
    if (!/^ {6}if \(/.test(lines[index])) continue;
    for (let inner = index + 1; inner < end; inner += 1) {
      if (lines[inner].trim() === '') continue;
      if (/^ {8}return\b/.test(lines[inner])) firstReturn = inner;
      break;
    }
  }
  assert.ok(firstReturn > start, 'Panel returns early for the loading and error states');

  const hookAfterReturn = lines
    .slice(firstReturn + 1, end)
    .findIndex(line => hookPattern.test(line));
  assert.equal(hookAfterReturn, -1, hookAfterReturn === -1
    ? ''
    : `hooks must all precede Panel's first early return (found one at line ${firstReturn + 1 + hookAfterReturn + 1})`);
});

test('D1: a locale service that rejects the namespace still leaves the section registered', () => {
  const entry = loadClient();
  const exported = entry.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() }));
  const registered = [];
  const warnings = [];
  const slots = {
    inject: (_name, run) => run(),
    register: (options, Component) => registered.push({ options, Component }),
  };
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    exported.apply({
      slots,
      // The host throws when a namespace already holds a locale; a remount that
      // raced the disposal must not take the whole section down with it.
      effect: fn => fn(),
      get: name => (name === 'locale'
        ? {
            register: () => { throw new Error('locale namespace "plugin.toolGovernance" already has locale "zh"') },
            bind: () => key => `EN:${key}`,
          }
        : undefined),
    });
  } finally {
    console.warn = originalWarn;
  }
  assert.equal(registered.length, 1, 'the section is still registered');
  assert.equal(registered[0].options.label(), 'EN:工具治理', 'and it still translates through the host');
  assert.equal(warnings.length, 1, 'the skipped registration is reported once');
  assert.match(warnings[0], /locale registration skipped/);
});

test('F4: the stacked budget bar divides by exactly what it draws', () => {
  const source = readFileSync(join(here, '..', 'src', 'client.js'), 'utf8');
  const entry = loadClient();
  const { presetStats } = entry.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() })).__test;

  // The regression this guards: the bar drew resident + catalog + deferred +
  // disabled + upstream over a denominator of resident + slimSaved + deferred +
  // disabled + upstream. Catalog cost was an extra slice (the segments could
  // exceed 100%), and slim savings had no slice at all.
  const segCalls = [...source.matchAll(/seg\(stats\.(\w+),/g)].map(match => match[1]);
  assert.deepEqual(segCalls.slice().sort(), ['deferredTokens', 'disabledTokens', 'residentTokens', 'slimSavedTokens', 'upstreamTokens'],
    'the bar draws each slice once and charges no extra component');

  // Sum the drawn segments for realistic presets and compare them with the
  // denominator the bar actually uses — arithmetic, not a string match.
  const cases = [
    { name: 'typical governance', rows: [
      { name: 'bash', chars: 1000, state: 'resident' },
      { name: 'pdf', chars: 800, state: 'slim', slimStatus: 'ready', slimSavedChars: 300 },
      { name: 'rare', chars: 500, state: 'deferred' },
      { name: 'blocked', chars: 200, state: 'disabled' },
      { name: 'up', chars: 400, state: 'resident', upstream: true },
    ], draft: { mode: 'governance', tools: { rare: 'deferred', blocked: 'disabled' } } },
    { name: 'slim-heavy', rows: [
      { name: 'a', chars: 5000, state: 'slim', slimStatus: 'ready', slimSavedChars: 4000 },
      { name: 'b', chars: 1000, state: 'resident' },
      { name: 'up', chars: 900, state: 'resident', upstream: true },
    ], draft: { mode: 'governance', tools: {} } },
    { name: 'everything blocked', rows: [
      { name: 'a', chars: 700, state: 'disabled' },
      { name: 'up', chars: 300, state: 'disabled', upstream: true },
    ], draft: { mode: 'governance', tools: { a: 'disabled', up: 'disabled' } } },
    { name: 'passthrough', rows: [
      { name: 'a', chars: 700, state: 'resident' },
      { name: 'up', chars: 300, state: 'resident', upstream: true },
    ], draft: { mode: 'passthrough', tools: {} } },
  ];
  for (const item of cases) {
    const stats = presetStats(
      { mode: item.draft.mode, rows: item.rows, presetOwn: [], keep: [], keepPrefixes: [], catalog: { chars: 120 } },
      { mode: item.draft.mode, tools: item.draft.tools, keep: [], keepPrefixes: [] },
    );
    const drawn = segCalls.reduce((sum, field) => sum + (stats[field] ?? 0), 0);
    assert.equal(drawn, stats.budgetTokens,
      `${item.name}: the segments drawn (${drawn}) must equal the denominator (${stats.budgetTokens})`);
    assert.ok(drawn > 0, `${item.name}: the bar is not empty`);
  }

  // Catalog cost is charged to the saving incl. catalog, and the view says so.
  assert.match(source, /已从「含目录」中扣除/, 'the view explains where the catalog cost went');
});


test('D1: label tables re-translate after apply rebinds t', () => {
  // The regression this guards: MODE_LABELS & co. used to be object literals
  // built inside the factory body, so they froze the Chinese source text before
  // apply() could bind the host translator — an English UI then showed Chinese
  // dropdowns, pills and preset names.
  function withLocale() {
    const entry = loadClient();
    const exported = entry.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() }));
    exported.apply({
      slots: { inject: (_name, run) => run(), register: () => {} },
      effect: fn => fn(),
      get: name => (name === 'locale'
        ? {
            register: () => () => {},
            bind: () => (key, params) => (params === undefined
              ? `EN<${key}>`
              : key.replace(/\{(\w+)\}/g, (_match, slot) => String(params[slot]))),
          }
        : undefined),
    });
    return exported.__test;
  }
  const api = withLocale();
  for (const [name, table] of [
    ['modeLabels', api.modeLabels],
    ['topModeLabels', api.topModeLabels],
    ['stateLabels', api.stateLabels],
    ['filterLabels', api.filterLabels],
    ['slimFilterLabels', api.slimFilterLabels],
    ['strategyLabels', api.strategyLabels],
    ['subagentScopes', api.subagentScopes],
    ['subagentHints', api.subagentHints],
    ['modeHints', api.modeHints],
  ]) {
    const values = Object.values(table());
    assert.ok(values.length > 0, `${name} is non-empty`);
    for (const value of values) {
      if (typeof value !== 'string') continue;
      assert.ok(value.startsWith('EN<') || value.includes('EN<'),
        `${name} renders through the translator after apply (got "${value}")`);
    }
  }
  assert.equal(api.presetLabel({ id: 'standard' }), 'EN<标准模式>', 'preset names follow the locale too');
});

test('D1/B2: the 万 unit keeps its magnitude when translated to thousands', () => {
  // The regression this guards: the en entry was "{p0}0k" while formatChars
  // passed value/10000, so 1.8e4 (1.8 万) rendered as "1.80k" — a ten-fold
  // understatement of the character budget.
  const entry = loadClient();
  const exported = entry.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() }));
  const dict = exported.__test.DICTIONARY_EN;
  const dictZh = exported.__test.DICTIONARY_ZH;
  const format = (table, key) => (value, params) => {
    const template = table[key] ?? key;
    return template.replace(/\{(\w+)\}/g, (_match, slot) => String(params[slot]));
  };

  const key = Object.keys(dictZh).find(item => item.includes('万') && item.includes('{p0}'));
  assert.ok(key !== undefined, 'the 万 key exists');
  const asZh = format(dictZh, key);
  const asEn = format(dict, key);
  // Both magnitudes travel together so neither locale rescales a formatted number.
  const params = value => ({ p0: (value / 10000).toFixed(1), p1: (value / 1000).toFixed(1) });

  assert.equal(asZh(18000, params(18000)), '1.8 万', 'zh reads the 万 count');
  assert.equal(asEn(18000, params(18000)), '18.0k', 'en reads the same value in thousands');
  assert.equal(asZh(123000, params(123000)), '12.3 万');
  assert.equal(asEn(123000, params(123000)), '123.0k');
  // The two renderings must denote the same number.
  for (const value of [10000, 18000, 123456, 999999]) {
    const zh = Number.parseFloat(asZh(value, params(value)));
    const en = Number.parseFloat(asEn(value, params(value)));
    assert.ok(Math.abs(zh * 10000 - en * 1000) < 1000,
      `${value}: zh ${zh}万 and en ${en}k must agree (got ${zh * 10000} vs ${en * 1000})`);
  }
});

test('B3: every text tone clears AA on both surfaces it is drawn on', () => {
  // The regression this guards: dark error used red-400, which is 4.77:1 on
  // layer-1 but only 3.68:1 on the surface-2 used by hovered and expanded rows
  // — and the docs claimed both themes cleared 4.5:1 everywhere.
  const source = readFileSync(join(here, '..', 'src', 'client.js'), 'utf8');
  const luminance = hex => {
    const channels = [1, 3, 5].map(offset => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255)
      .map(value => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  };
  const contrast = (a, b) => {
    const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (light + 0.05) / (dark + 0.05);
  };

  const declared = (pattern) => {
    const match = new RegExp(pattern).exec(source);
    assert.ok(match !== null, `declaration ${pattern} exists`);
    return match[1];
  };
  // Light theme literals come straight from the panel's own declaration; the
  // dark ok/warn reuse host tokens whose literal values are pinned here so a
  // host palette change shows up as a test failure rather than a silent drop.
  const light = {
    ok: declared(/--dsh-tg-tone-ok:(#[0-9a-f]{6})/),
    warn: declared(/--dsh-tg-tone-warn:(#[0-9a-f]{6})/),
    error: declared(/--dsh-tg-tone-error:(#[0-9a-f]{6})/),
  };
  const darkBlock = /body\[data-ds-dark-theme\] \[data-tg-scope\]\{([^}]*)\}/.exec(source);
  assert.ok(darkBlock !== null, 'the dark tone block exists');
  const darkError = /--dsh-tg-tone-error:(#[0-9a-f]{6})/.exec(darkBlock[1]);
  assert.ok(darkError !== null, 'dark error is a literal this test can check');
  const dark = { ok: '#4ed17e', warn: '#f7ad31', error: darkError[1] };
  assert.equal(dark.error, '#ff8a8a', 'dark error is the AA-safe value, not host red-400');
  assert.ok(!darkBlock[1].includes('red-400'), 'dark error no longer leans on red-400');

  const surfaces = {
    ok: ['#ffffff', '#f5f6f7'],
    warn: ['#ffffff', '#f5f6f7'],
    error: ['#ffffff', '#f5f6f7'],
  };
  const darkSurfaces = {
    ok: ['#232324', '#353638'],
    warn: ['#232324', '#353638'],
    error: ['#232324', '#353638'],
  };
  for (const tone of ['ok', 'warn', 'error']) {
    for (const background of surfaces[tone]) {
      const value = contrast(light[tone], background);
      assert.ok(value >= 4.5, `light ${tone} on ${background} is ${value.toFixed(2)}:1, needs 4.5`);
    }
    for (const background of darkSurfaces[tone]) {
      const value = contrast(dark[tone], background);
      assert.ok(value >= 4.5, `dark ${tone} on ${background} is ${value.toFixed(2)}:1, needs 4.5`);
    }
  }

  // The KPI delta line used to bypass the tone system entirely.
  assert.ok(!/--dsw-alias-state-warn-label/.test(source),
    'the KPI delta uses the theme-aware tone instead of the host warn label');
});

test('S1: every way of switching presets resets the same view state', async () => {
  // The regression this guards: the dropdown, the analytics deep link and the
  // unsaved pill each reset a hand-copied list; the pill forgot slimFilter, so
  // jumping from a pending-only filter landed on an unexplained empty list.
  const source = readFileSync(join(here, '..', 'src', 'client.js'), 'utf8');
  // Two direct setters are legitimate: the initial load and the wizard's
  // landing preset. Every user-initiated switch must go through switchPreset.
  const direct = [...source.matchAll(/setActiveId\(/g)].map(match => match.index);
  const shared = [...source.matchAll(/switchPreset = \(presetId/g)].map(match => match.index);
  assert.equal(direct.length, 3, 'exactly three setActiveId sites remain');
  assert.equal(shared.length, 1, 'there is one shared switch implementation');
  // The only setActiveId inside switchPreset is the shared one.
  assert.equal(direct.filter(index => index > shared[0] && index < shared[0] + 900).length, 1,
    'switchPreset is the single place that assigns the preset for user switches');
  assert.match(source, /const switchPreset = \(presetId, options = \{\}\) => \{[\s\S]*?setSlimFilter\('all'\)[\s\S]*?setFilter\('all'\)/,
    'the shared switch resets both filters');
  assert.match(source, /onChange: event => switchPreset\(event\.target\.value\)/,
    'the preset dropdown goes through the shared switch');
  assert.match(source, /onClick: \(\) => switchPreset\(scope, \{ toConfig: true \}\)/,
    'the analytics deep link goes through the shared switch');
});

test('F13/S4: no hover rule escapes the hover-capable guard', () => {
  // The regression this guards: only 7 of 21 :hover rules sat inside
  // @media (hover: hover), so on a touch screen a tap left the hover state
  // stuck on the last-touched row. The only exceptions are the paired
  // :hover/:focus-visible rules, where the focus half must stay unconditional.
  const source = readFileSync(join(here, '..', 'src', 'client.js'), 'utf8');
  const css = source.slice(source.indexOf('const PANEL_CSS = `'), source.indexOf('`\n\n    const TOKEN'));
  const lines = css.split('\n').filter(line => line.includes(':hover'));
  const unguarded = lines.filter(line => !line.trim().startsWith('@media (hover:hover)') && !line.includes(':focus-visible'));
  assert.deepEqual(unguarded, [], 'every hover-only rule sits inside @media (hover:hover)');
  assert.ok(lines.length >= 12, `hover rules are still present (${lines.length})`);
  // focus-visible must never be gated behind a hover media query.
  for (const line of lines) {
    if (!line.includes(':focus-visible')) continue;
    assert.ok(!line.trim().startsWith('@media (hover:hover)'),
      'a rule that also serves keyboard focus must not be hover-gated');
  }
});

test('D1/O5: no Chinese punctuation is concatenated outside the translator', () => {
  // The regression this guards: `${label}（${count}）` glued a full-width
  // parenthesis onto a translated label, so English rendered "Slim (3)（ " —
  // mixed punctuation the translator never saw.
  const source = readFileSync(join(here, '..', 'src', 'client.js'), 'utf8')
    .replace(/\/\*\*[\s\S]*?\*\//g, '');
  const dictStart = source.indexOf('const DICTIONARY_EN = {');
  const dictEnd = source.indexOf('Object.fromEntries(Object.keys(DICTIONARY_EN)', dictStart);
  const body = source.slice(0, dictStart) + source.slice(dictEnd);
  // A template literal that interpolates into full-width punctuation.
  const offending = [...body.matchAll(/`[^`]*[（）][^`]*\$\{[^`]*`/g)]
    .map(match => match[0])
    .filter(text => /（\$\{|\}\）/.test(text));
  assert.deepEqual(offending, [], 'full-width punctuation belongs inside t(), not around an interpolation');
});

test('B1: the rendered panel is actually English when the host locale is English', async () => {
  // The string-level test above proves the tables call the translator. This one
  // proves the *rendered tree* is translated: it drives the real component
  // through the real state fixture with an English locale installed, which is
  // what a user switching the host language actually sees.
  //
  // It asserts positively — the English strings must be present — because a
  // "no CJK anywhere" scan is easy to satisfy by accident: the dictionary holds
  // 500+ entries, so almost any Chinese fragment appears as a key and can be
  // waved through by the filter instead of being flagged.
  const entry = loadClient();
  const dict = entry.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() })).__test.DICTIONARY_EN;
  const translated = (key, params) => {
    const template = dict[key] ?? key;
    return params === undefined
      ? template
      : template.replace(/\{(\w+)\}/g, (_match, slot) => String(params[slot]));
  };
  const localeService = { register: () => () => {}, bind: () => translated };

  const row = {
    name: 'read_file', chars: 1200, descriptionChars: 800, description: 'Read a file',
    state: 'resident', slimEligible: true, slimStatus: 'ready', slimChars: 100, slimSavedChars: 400,
    upstream: false, reserved: false, exempt: false, stale: false, configured: true,
    rate: 0.5, samples: 4,
  };
  const fixture = {
    profile: { policyPath: '/tmp/tool-governance.json' },
    scan: { toolCount: 1, totalChars: 1200, sessions: 4 },
    presets: [{
      id: 'standard', name: 'Standard', broken: false, configured: true, stalePreset: false,
      mode: 'governance', keep: [], keepPrefixes: [], presetOwn: [], warnings: [], activeAgents: 0,
      rows: [row],
      tools: [{ id: 'auto:univer', name: '自动归簇 · univer', builtin: false, tools: [row] }],
      metrics: { toolCount: 1, totalChars: 1200, residentChars: 800, deferredChars: 0, disabledChars: 0, upstreamChars: 0, catalogChars: 0, netSaving: 1 },
    }],
  };
  const english = await renderPanel(fixture, [], {}, [], {}, localeService);
  const chinese = await renderPanel(fixture);

  const tabs = tree => collect(tree, node => node.props?.role === 'tab').map(node => textOf(node).trim());
  const englishTabs = tabs(english);
  const chineseTabs = tabs(chinese);

  // The sub-view tabs are drawn from t() at render time; before the fix they were
  // frozen Chinese even with an English locale installed.
  assert.notDeepEqual(englishTabs, chineseTabs, 'switching the locale changes the rendered tabs');
  for (const label of englishTabs) {
    assert.match(label, /^[\x20-\x7e]+$/, `tab "${label}" is ASCII, not Chinese`);
  }
  assert.ok(englishTabs.some(label => /Tool list/i.test(label)),
    `the policy tab reads "Tool list" (got ${JSON.stringify(englishTabs)})`);

  // The mode pill, the four-state control and the scope hint all come from
  // tables that used to be frozen.
  const englishText = textOf(english).replace(/\s+/g, ' ');
  assert.ok(/Governance|On demand/i.test(englishText), 'the governance mode label is translated');
  // Segmented resolves its labels inside the component body; call the element
  // the panel produced and inspect the buttons it renders.
  const segments = collect(english, node => typeof node.type === 'function'
    && Array.isArray(node.props?.options) && node.props.options.includes('resident'));
  assert.ok(segments.length > 0, 'the panel renders a four-state control');
  const rendered = segments.flatMap(node => {
    const tree = node.type(node.props);
    return collect(tree, inner => inner.type === 'button').map(button => textOf(button).trim());
  });
  assert.ok(rendered.includes('Resident'), `the four-state control reads English (got ${JSON.stringify(rendered.slice(0, 6))})`);
  assert.ok(!rendered.includes('常驻'), 'and no longer reads Chinese');

  // Host data (tool and cluster names) stays as the host sent it.
  assert.ok(englishText.includes('read_file') || collect(english, node => textOf(node) === 'read_file').length > 0,
    'host-provided tool names are not translated');
});


test('B4: presetStats is the single saving aggregator and flags a stale catalog', () => {
  // The policy and analytics views now share one aggregator; this pins its
  // dual saving fields and the saved-catalog staleness flag.
  const entry = loadClient();
  const { presetStats } = entry.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() })).__test;
  const rows = [
    { name: 'a', chars: 1000, state: 'resident' },
    { name: 's', chars: 800, state: 'slim', slimStatus: 'ready', slimSavedChars: 300 },
    { name: 'd', chars: 500, state: 'deferred' },
    { name: 'x', chars: 200, state: 'disabled' },
    { name: 'u1', chars: 400, state: 'resident', upstream: true },
    { name: 'u2', chars: 100, state: 'disabled', upstream: true },
    { name: 'st', chars: 999, state: 'deferred', stale: true },
  ];
  const preset = { mode: 'governance', rows, presetOwn: [], keep: [], keepPrefixes: [], catalog: { chars: 120 } };

  const matched = presetStats(preset, {
    mode: 'governance',
    tools: { s: 'slim', d: 'deferred', x: 'disabled', u1: 'resident', u2: 'disabled' },
    keep: [],
    keepPrefixes: [],
  });
  assert.equal(matched.totalChars,
    matched.residentChars + matched.slimSavedChars + matched.deferredChars + matched.disabledChars,
    'totalChars is the sum of the slices');
  assert.ok(matched.catalogTokens > 0);
  assert.ok(Math.abs(matched.netSaving - (1 - matched.residentTokens / matched.totalTokens)) < 1e-9);
  assert.ok(Math.abs(matched.withCatalogSaving - (1 - (matched.residentTokens + matched.catalogTokens) / matched.totalTokens)) < 1e-9);
  assert.ok(matched.withCatalogSaving < matched.netSaving);
  assert.equal(matched.catalogStale, false, 'the saved deferred set matches the draft');

  const changed = presetStats(preset, {
    mode: 'governance',
    tools: { a: 'deferred', s: 'slim', d: 'deferred', x: 'disabled', u1: 'resident', u2: 'disabled' },
    keep: [],
    keepPrefixes: [],
  });
  assert.equal(changed.catalogStale, true, 'the draft deferred set no longer matches the saved catalog');
  assert.equal(changed.catalogTokens, matched.catalogTokens, 'the stale marker keeps the saved catalog value visible');

  const dirtyCatalog = presetStats(preset, {
    mode: 'governance',
    tools: { s: 'slim', d: 'deferred', x: 'disabled', u1: 'resident', u2: 'disabled' },
    keep: [],
    keepPrefixes: [],
    catalogDirty: true,
  });
  assert.equal(dirtyCatalog.catalogStale, true, 'unsaved summary or cluster-intro edits mark the saved catalog stale');
  assert.equal(dirtyCatalog.catalogTokens, matched.catalogTokens, 'the stale marker still reports the saved catalog tokens');

  const presetOnly = presetStats({ ...preset, mode: 'preset-only' }, { mode: 'preset-only', tools: {}, keep: [], keepPrefixes: [] });
  assert.equal(presetOnly.catalogTokens, 0);
  assert.equal(presetOnly.withCatalogSaving, presetOnly.netSaving);
  assert.equal(presetOnly.catalogStale, false);

  const passthrough = presetStats({ ...preset, mode: 'passthrough' }, { mode: 'passthrough', tools: {}, keep: [], keepPrefixes: [] });
  assert.equal(passthrough.catalogTokens, 0);
  assert.equal(passthrough.withCatalogSaving, passthrough.netSaving);
  assert.equal(passthrough.catalogStale, false);
});

test('B1/B2: the tier table and the 万 formatter translate at call time, not at load', () => {
  const entry = loadClient();
  const exported = entry.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() }));
  const api = exported.__test;
  // Before apply(), everything is the Chinese source text.
  assert.deepEqual([...api.fallbackTiers().map(tier => tier.label)], ['紧凑', '标准', '详细']);
  assert.equal(api.formatChars(18000), '1.8 万');

  // After apply() binds the host translator, the same calls follow the locale.
  const dict = api.DICTIONARY_EN;
  const translate = (key, params) => {
    const template = dict[key] ?? key;
    return params === undefined
      ? template
      : template.replace(/\{(\w+)\}/g, (_match, slot) => String(params[slot]));
  };
  exported.apply({
    slots: { inject: (_name, run) => run(), register: () => {} },
    effect: fn => fn(),
    get: name => (name === 'locale' ? { register: () => () => {}, bind: () => translate } : undefined),
  });
  assert.deepEqual([...api.fallbackTiers().map(tier => tier.label)], ['Compact', 'Standard', 'Detailed'],
    'the tier labels follow the locale');
  assert.deepEqual(
    api.summaryTierPlan({
      lengthTier: 'standard',
      tiers: [
        { id: 'compact', label: '紧凑', max: 14, batch: 24, maxTokens: 1200 },
        { id: 'standard', label: '标准', max: 30, batch: 24, maxTokens: 1600 },
        { id: 'detailed', label: '详细', max: 90, batch: 12, maxTokens: 3200 },
        { id: 'custom-xl', label: 'Custom XL', max: 120, batch: 8, maxTokens: 4000 },
      ],
    }).tiers.map(tier => tier.label),
    ['Compact', 'Standard', 'Detailed', 'Custom XL'],
    'server-supplied Chinese tier labels are translated by id while unknown ids keep their label',
  );
  // 万 has no English counterpart, so the same 1.8e4 reads as thousands.
  assert.equal(api.formatChars(18000), '18.0k', 'and the same value keeps its magnitude in English');
  assert.equal(api.formatChars(123456), '123.5k');
  assert.equal(api.formatChars(999), '999', 'below the 万 threshold both locales print the plain number');
});

test('the analytics badges follow the same preset-only population as the KPI', async () => {
  // Review (中 2): the aggregation half had a regression test, the badge half
  // did not — reverting `stateOf()` to its old body left the whole suite green.
  // This renders the single-preset analytics view and reads the Top 10 badges.
  const state = v3State();
  const rows = [
    v3Row({ name: 'bash', chars: 1000 }),
    // Kept upstream: the counters book it to the upstream band.
    v3Row({ name: 'kept_up', chars: 400, upstream: true }),
    // Protected *and* upstream: `presetOnlyBlocked` excludes it from the
    // croppable set, and the aggregation still books it to the upstream band.
    v3Row({ name: 'protected_up', chars: 700, upstream: true, exempt: true }),
    v3Row({ name: 'read_pdf', chars: 300 }),
  ];
  state.presets[0] = {
    ...state.presets[0],
    mode: 'preset-only',
    presetOwn: ['bash'],
    keep: ['kept_up'],
    keepPrefixes: [],
    rows,
    tools: [{ id: 'core', name: '核心工具', builtin: true, tools: rows.map(row => ({ ...row })) }],
  };
  const element = await renderPanel(state, [
    tree => {
      const button = collect(tree, node => node.props?.['data-top-tab'] === 'stats')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
    tree => {
      const button = collect(tree, node => node.props?.['aria-label'] === '分析 标准模式')[0];
      if (button === undefined) return false;
      button.props.onClick();
      return true;
    },
  ]);

  const badgeOf = name => {
    const row = collect(element, node => node.type === 'tr')[0];
    return row === undefined ? undefined : row;
  };
  assert.ok(badgeOf('bash') !== undefined, 'the analytics tables did not render');

  // Read the badge column of every rendered table row by tool name.
  const badges = new Map();
  for (const tr of collect(element, node => node.type === 'tr')) {
    const cells = collect(tr, node => node.type === 'td');
    if (cells.length < 4) continue;
    const name = textOf(cells[0]).trim();
    const badge = textOf(cells[cells.length - 1]).trim();
    if (name !== '') badges.set(name, badge);
  }
  assert.equal(badges.get('kept_up'), '内置自管', 'a kept upstream row keeps its upstream badge');
  assert.equal(badges.get('protected_up'), '内置自管', 'protected upstream rows belong to the upstream band too');
  assert.equal(badges.get('read_pdf'), '禁用', 'a cropped row is badged as disabled');
  assert.equal(badges.get('bash'), '常驻', 'a preset-owned row stays resident');

  // The KPI must describe the same split: two upstream rows, one cropped row.
  const text = textOf(element).replace(/\s+/g, ' ');
  assert.ok(text.includes('常驻 Tokens'), 'the KPI label is missing');
  assert.ok(text.includes('内置自管'), 'the upstream band is still named');
  assert.ok(text.includes('363'), 'the upstream band must hold both upstream rows (132 + 231 tokens)');
});

test('apply binds locale asynchronously via ctx.inject and subscribes to language changes', () => {
  const entry = loadClient();
  const exported = entry.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() }));
  const api = exported.__test;
  let sectionLabel;
  let injectCallback;
  const registered = new Map();
  const listeners = new Set();
  let activeLang = 'en';

  const localeService = {
    register(ns, dicts) {
      registered.set(ns, dicts);
      return () => registered.delete(ns);
    },
    bind(ns) {
      return (key, params) => {
        const template = registered.get(ns)?.[activeLang]?.[key] ?? key;
        if (params === undefined) return template;
        return template.replace(/\{(\w+)\}/g, (_match, slot) => String(params[slot]));
      };
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };

  exported.apply({
    slots: {
      inject: (_name, run) => run(),
      register: (meta) => { sectionLabel = meta.label; },
    },
    effect: fn => fn(),
    // Mimics real DSH: `locale` is not ready synchronously when `slots` mounts.
    get: () => undefined,
    inject(deps, cb) {
      if (Array.isArray(deps) && deps.includes('locale')) injectCallback = cb;
    },
  });

  assert.equal(typeof injectCallback, 'function', 'must register an optional ctx.inject(["locale"]) callback');
  assert.equal(sectionLabel(), '工具治理', 'degrades cleanly to Chinese before locale arrives');

  // Host provides `locale` asynchronously after `dsh-client-locale` finishes booting.
  injectCallback({
    locale: localeService,
    effect: fn => fn(),
  });

  assert.ok(registered.has(api.LOCALE_NS), 'async locale attach registers the plugin dictionaries');
  assert.equal(sectionLabel(), 'Tool Governance', 'sidebar section label switches to English');
  assert.equal(api.presetLabel({ id: 'standard', name: 'standard' }), 'Standard');
  assert.equal(api.presetLabel({ id: 'chat' }), 'Chat');
  assert.equal(listeners.size, 1, 'subscribes to host locale changes for live re-renders');

  activeLang = 'zh';
  for (const fn of listeners) fn();
  assert.equal(sectionLabel(), '工具治理', 'follows live locale switch back to Chinese');
});

test('attachLocale tolerates null and resets state on disposal even without subscribe', () => {
  const entry = loadClient();
  const exported = entry.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() }));
  const api = exported.__test;
  let sectionLabel;
  let injectCallback;
  let registerCalls = 0;
  const disposers = [];

  const minimalLocale = {
    register(_ns, dicts) {
      registerCalls += 1;
      return () => { dicts._disposed = true; };
    },
    bind() {
      return key => api.DICTIONARY_EN[key] ?? key;
    },
  };

  exported.apply({
    slots: {
      inject: (_name, run) => run(),
      register: meta => { sectionLabel = meta.label; },
    },
    effect: fn => {
      const dispose = fn();
      if (typeof dispose === 'function') disposers.push(dispose);
    },
    get: () => null,
    inject(deps, cb) {
      if (Array.isArray(deps) && deps.includes('locale')) injectCallback = cb;
    },
  });

  assert.equal(sectionLabel(), '工具治理', 'null locale degrades cleanly without throwing');

  // First mount without `subscribe`.
  const childDisposers = [];
  injectCallback({
    locale: minimalLocale,
    effect: fn => {
      const dispose = fn();
      if (typeof dispose === 'function') childDisposers.push(dispose);
    },
  });
  assert.equal(registerCalls, 1);
  assert.equal(sectionLabel(), 'Tool Governance');

  // Dispose child scope -> must reset activeLocaleService and t back to Chinese fallback.
  for (const dispose of childDisposers.splice(0)) dispose();
  assert.equal(sectionLabel(), '工具治理', 'disposal restores Chinese fallback');

  // Remount with the same locale instance -> must re-register instead of skipping.
  injectCallback({
    locale: minimalLocale,
    effect: fn => {
      const dispose = fn();
      if (typeof dispose === 'function') childDisposers.push(dispose);
    },
  });
  assert.equal(registerCalls, 2, 'remount with same locale instance re-registers dictionaries');
  assert.equal(sectionLabel(), 'Tool Governance');
});

test('pill badges stay single-line and narrow scope bar wraps without overlap', () => {
  assert.match(source, /\.dsh-tg-pill\{[^}]*white-space:nowrap/,
    'default mode pills stay single-line');
  assert.match(source, /\.dsh-tg-compare-table \.dsh-tg-pill\{[^}]*word-break:keep-all/,
    'analytics comparison mode pills keep CJK intact while wrapping multi-word English on spaces');
  assert.match(source, /\.dsh-tg-tool-badges > \*\{[^}]*text-overflow:ellipsis/,
    'badges inside narrow tracks truncate with ellipsis instead of hard-clipping');
  assert.match(source, /\.dsh-tg-badge\{[^}]*white-space:nowrap/,
    'inline status badges in analytics and header must stay single-line');
  assert.match(source, /\[data-tg-scope\]\{[^}]*--dsh-tg-label-tertiary:#57606a/,
    'light theme tertiary text must use an AA-compliant scoped token');
  assert.match(source, /body\[data-ds-dark-theme\] \[data-tg-scope\]\{[^}]*--dsh-tg-label-tertiary:var\(--dsw-alias-label-tertiary/,
    'dark theme tertiary text keeps the host token');
  const narrowBlock = source.slice(source.indexOf('@container tg (max-width:560px)'));
  assert.match(narrowBlock, /\.dsh-tg-scope-inline,\.dsh-tg-scope-inline-left\{flex-wrap:wrap\}/,
    'narrow container widths must allow the top control row to wrap');
  assert.match(source, /\.dsh-tg-metric-item\{[^}]*white-space:nowrap/,
    'metric label+value pairs stay atomic with spacing so English tokens never jam or break mid-word');
  assert.match(source, /\.dsh-tg-details-title\{display:block;[^}]*text-overflow:ellipsis/,
    'footer config path uses block display so text-overflow:ellipsis actually renders');
  assert.match(source, /\.dsh-tg-compare-table th\.num\{white-space:normal/,
    'analytics comparison numeric headers wrap so all 7 English columns fit inside 564px without horizontal overflow');
  assert.match(source, /\.dsh-tg-wiz-scan\{[^}]*minmax\(0,1fr\) 52px 96px 96px/,
    'wizard inventory headers leave room for English labels without overlap');
});

test('wizard dialog is focusable and stops Escape propagation to outer Settings dialog', async () => {
  const base = v3State();
  const element = await renderPanel({
    ...base,
    config: { ...base.config, exists: false },
  });
  const dialog = collect(element, node => node.props?.role === 'dialog')[0];
  assert.ok(dialog !== undefined, 'wizard dialog did not render');
  assert.equal(dialog.props.tabIndex, -1, 'wizard dialog must be programmatically focusable');

  let prevented = false;
  let stopped = false;
  dialog.props.onKeyDown({
    key: 'Escape',
    preventDefault: () => { prevented = true; },
    stopPropagation: () => { stopped = true; },
  });
  assert.equal(prevented, true, 'Escape must call preventDefault');
  assert.equal(stopped, true, 'Escape must stopPropagation so outer Settings dialog stays open');
});

test('estimateTokens approximates ASCII at 0.3 and non-ASCII at 0.6 and shared draft language select syncs via PUT /draft-language', async () => {
  const { estimateTokens, draftLanguageLabels } = loadClient().factory(() => ({
    createElement() {},
    useState() {},
    useEffect() {},
    useMemo: fn => fn(),
  })).__test;
  assert.equal(estimateTokens('hello world'), Math.round(11 * 0.3));
  assert.equal(estimateTokens('中文测试'), Math.round(4 * 0.6));
  assert.equal(estimateTokens('ab中文'), Math.round(2 * 0.3 + 2 * 0.6));
  assert.equal(estimateTokens(10000), 3300);
  assert.equal(estimateTokens(''), 0);
  assert.deepEqual(Object.keys(draftLanguageLabels()), ['source', 'en', 'zh']);

  const state = v3State();
  state.draft = { ...(state.draft ?? {}), language: 'en', languages: [{ id: 'en' }, { id: 'source' }, { id: 'zh' }] };
  const requests = [];
  const element = await renderPanel(state, [
    async tree => {
      const select = collect(tree, node => node.type === 'select' && node.props?.['data-draft-language'] !== undefined)[0];
      if (select === undefined) return false;
      assert.equal(select.props.value, 'en');
      await select.props.onChange({ target: { value: 'zh' } });
      return true;
    },
  ], {
    '/summaries': () => ({
      entries: {},
      clusters: {},
      warnings: [],
      corrupt: false,
      exists: false,
      draft: { enabled: true, provider: 'deepseek', model: 'deepseek-chat', source: 'profile', lengthTier: 'standard', language: 'en', languages: [{ id: 'en' }, { id: 'source' }, { id: 'zh' }], options: { groups: [] } },
    }),
    '/draft-language': () => ({
      ok: true,
      language: 'zh',
      draft: { ...state.draft, language: 'zh' },
    }),
  }, requests);

  const langReq = requests.find(entry => entry.url.endsWith('/draft-language') && entry.method === 'PUT');
  assert.ok(langReq !== undefined, 'changing draft language must send PUT /draft-language');
  assert.deepEqual(JSON.parse(langReq.body), { language: 'zh' });
  const selects = collect(element, node => node.type === 'select' && node.props?.['data-draft-language'] !== undefined);
  assert.ok(selects.length >= 1, 'shared draft language select must render');
  for (const select of selects) assert.equal(select.props.value, 'zh');
  assert.match(textOf(element), /常驻\s*[0-9.,k万]+\s*（[0-9.,k万]+\s*字）/, 'metric strip renders estimated token count alongside character count');
});

test('changing draft language silently refreshes /state to update catalog preview without clearing the confirmation message', async () => {
  const state = v3State();
  state.draft = { ...(state.draft ?? {}), language: 'en', languages: [{ id: 'en' }, { id: 'source' }, { id: 'zh' }] };
  for (const preset of state.presets) {
    preset.catalog = { text: '## On-Demand Tool Catalog\n\n- `read`: Read file', chars: 44 };
  }
  const summariesData = {
    entries: {},
    clusters: {},
    warnings: [],
    corrupt: false,
    exists: false,
    draft: {
      enabled: true,
      provider: 'deepseek',
      model: 'deepseek-chat',
      source: 'profile',
      lengthTier: 'standard',
      language: 'en',
      languages: [{ id: 'en' }, { id: 'source' }, { id: 'zh' }],
      options: { groups: [] },
    },
  };
  const requests = [];
  const element = await renderPanel(state, [
    async tree => {
      const select = collect(tree, node => node.type === 'select' && node.props?.['data-draft-language'] !== undefined)[0];
      if (select === undefined) return false;
      for (const preset of state.presets) {
        preset.catalog = { text: '## On-Demand Tool Catalog\n\n- `read`: 读取文件', chars: 38 };
      }
      await select.props.onChange({ target: { value: 'source' } });
      return true;
    },
    async tree => {
      // Idempotent selection of the current language must not send duplicate requests.
      const select = collect(tree, node => node.type === 'select' && node.props?.['data-draft-language'] !== undefined)[0];
      if (select === undefined || select.props.value !== 'source') return false;
      await select.props.onChange({ target: { value: 'source' } });
      return true;
    },
  ], summariesData, requests);

  const langReqs = requests.filter(entry => entry.url.endsWith('/draft-language') && entry.method === 'PUT');
  assert.equal(langReqs.length, 1, 'changing draft language once and re-selecting same value must send exactly one PUT /draft-language');
  const stateReqs = requests.filter(entry => entry.url.endsWith('/state'));
  assert.equal(stateReqs.length, 2, 'silent refresh must run once on real change and skip idempotent re-selection');
  const studioNode = collect(element, node => typeof node.type === 'function' && node.props?.catalog !== undefined)[0];
  assert.ok(studioNode !== undefined, 'SummaryStudio must receive catalog prop');
  assert.match(studioNode.props.catalog.text, /## On-Demand Tool Catalog/, 'catalog preview prop must reflect the refreshed language immediately');
  const msgBar = collect(element, node => typeof node.type === 'function' && node.props?.message?.text !== undefined)[0];
  assert.ok(msgBar !== undefined, 'silent refresh must preserve the language-change confirmation message');
  assert.match(msgBar.props.message.text, /生成语言已改为「跟随原文」/);

  // Verify SummaryStudio language switch invokes onSaved({ silent: true }), skips idempotent re-selection,
  // and tolerates a silent refresh failure without overwriting the confirmation message.
  let failState = false;
  const studioReqs = [];
  const studioEntry = loadClient({
    fetch: async (url, init) => {
      const target = String(url);
      studioReqs.push({ url: target, method: init?.method ?? 'GET', body: init?.body });
      if (target.endsWith('/state') && failState) return { ok: false, status: 500, text: async () => JSON.stringify({ error: 'boom' }) };
      if (target.endsWith('/summaries')) return { ok: true, status: 200, text: async () => JSON.stringify(summariesData) };
      if (target.endsWith('/draft-language')) {
        const parsed = JSON.parse(init?.body ?? '{}');
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, language: parsed.language, draft: { ...summariesData.draft, language: parsed.language } }) };
      }
      return { ok: true, status: 200, text: async () => '{}' };
    },
  });
  const hooks = [];
  const deps = new Map();
  const memos = new Map();
  const effects = [];
  let mounted = false;
  let cursor = 0;
  let dirty = false;
  const React = {
    Fragment: 'fragment',
    createElement(type, props, ...children) {
      return { type, props: { ...(props ?? {}), children: children.flat(Infinity) } };
    },
    useState(initial) {
      const i = cursor++;
      if (!mounted) hooks[i] = typeof initial === 'function' ? initial() : initial;
      return [hooks[i], v => { hooks[i] = typeof v === 'function' ? v(hooks[i]) : v; dirty = true; }];
    },
    useEffect(fn, list) {
      const i = cursor++;
      const prev = deps.get(i);
      const changed = !mounted || list === undefined || prev === undefined || list.length !== prev.length || list.some((v, k) => !Object.is(v, prev[k]));
      deps.set(i, list);
      if (changed) effects.push(fn);
    },
    useMemo(fn, list) {
      const i = cursor++;
      const prev = memos.get(i);
      const changed = !mounted || prev === undefined || list === undefined || list.length !== prev.list.length || list.some((v, k) => !Object.is(v, prev.list[k]));
      if (changed) memos.set(i, { list, value: fn() });
      return memos.get(i).value;
    },
    useCallback(fn, list) { return React.useMemo(() => fn, list); },
    useRef(initial) { const i = cursor++; if (!mounted) hooks[i] = { current: initial }; return hooks[i]; },
  };
  const { SummaryStudio: Studio } = studioEntry.factory(() => React).__test;
  const onSavedCalls = [];
  let studioEl;
  const pumpStudio = async () => {
    for (let r = 0; r < 8; r += 1) {
      cursor = 0;
      studioEl = Studio({
        ...studioNode.props,
        onDirtyChange() {},
        onSaved: async opts => {
          onSavedCalls.push(opts);
          if (failState) return false;
          return true;
        },
        actionsRef: { current: null },
      });
      mounted = true;
      for (const eff of effects.splice(0)) eff();
      await new Promise(resolve => setTimeout(resolve, 0));
      if (!dirty) break;
      dirty = false;
    }
  };
  await pumpStudio();
  failState = true;
  const studioSelect = collect(studioEl, node => node.type === 'select' && node.props?.['data-draft-language'] !== undefined)[0];
  assert.ok(studioSelect !== undefined, 'SummaryStudio must render shared draft language select');
  await studioSelect.props.onChange({ target: { value: 'zh' } });
  await pumpStudio();
  // Idempotent re-selection in SummaryStudio must also be ignored.
  const studioSelect2 = collect(studioEl, node => node.type === 'select' && node.props?.['data-draft-language'] !== undefined)[0];
  await studioSelect2.props.onChange({ target: { value: 'zh' } });
  await pumpStudio();
  assert.equal(studioReqs.filter(r => r.url.endsWith('/draft-language')).length, 1, 'SummaryStudio must send PUT /draft-language only once');
  assert.equal(onSavedCalls.length, 1, 'SummaryStudio language switch must call onSaved once');
  assert.equal(onSavedCalls[0]?.silent, true, 'SummaryStudio language switch must pass { silent: true } to onSaved');
  const studioMsg = collect(studioEl, node => typeof node.type === 'function' && node.props?.message?.text !== undefined)[0];
  assert.ok(studioMsg !== undefined && /生成语言已改为「中文」/.test(studioMsg.props.message.text), 'SummaryStudio confirmation message must remain intact even when silent refresh returns false');
});

test('SummaryStudio hides hint row for single-tool deferred clusters, preserves saved hint on disk, and sends live clusterHints + siblingTools on single-row redraft', async () => {
  const rows = [
    { name: 'workflow', chars: 500, state: 'deferred', configured: true, upstream: false, reserved: false, exempt: false, stale: false, summary: 'Orchestrate workflow' },
    { name: 'subagent', chars: 500, state: 'deferred', configured: true, upstream: false, reserved: false, exempt: false, stale: false, summary: 'Spawn isolated subagent' },
    { name: 'read_pdf', chars: 500, state: 'deferred', configured: true, upstream: false, reserved: false, exempt: false, stale: false, summary: 'Read PDF chunks' },
  ];
  const preset = {
    id: 'standard',
    catalog: { chars: 120, text: '' },
    tools: [
      { id: 'multi-agent', name: '多代理与工作流', builtin: true, hint: '', tools: [rows[0], rows[1]] },
      { id: 'pdf', name: 'PDF 解析', builtin: true, hint: '', tools: [rows[2]] },
    ],
  };
  let states = [];
  let cursor = 0;
  let dirty = false;
  const effects = [];
  const deps = new Map();
  let effectCursor = 0;
  const React = {
    Fragment: 'fragment',
    createElement: (type, props, ...children) => ({ type, props: { ...(props ?? {}), children: children.flat(Infinity) } }),
    useState: init => {
      const idx = cursor++;
      if (idx >= states.length) states.push(typeof init === 'function' ? init() : init);
      const set = next => {
        const prev = states[idx];
        states[idx] = typeof next === 'function' ? next(prev) : next;
        dirty = true;
      };
      return [states[idx], set];
    },
    useEffect: (fn, list) => {
      const index = effectCursor++;
      const previous = deps.get(index);
      const changed = previous === undefined || list === undefined
        || list.length !== previous.length
        || (list.length > 0 && list.some((item, position) => !Object.is(item, previous[position])));
      if (changed) {
        deps.set(index, list ?? []);
        effects.push(fn);
      }
    },
    useMemo: fn => fn(),
    useCallback: fn => fn,
    useRef: init => ({ current: init }),
  };
  const requests = [];
  const jsonRes = payload => ({
    ok: true,
    status: 200,
    headers: { get: name => (String(name).toLowerCase() === 'content-type' ? 'application/json' : null) },
    text: async () => JSON.stringify(payload),
    json: async () => payload,
  });
  const exported = loadClient({
    fetch: async (url, init = {}) => {
      requests.push({ url, method: init.method ?? 'GET', body: init.body });
      if (url.endsWith('/summaries') && (init.method ?? 'GET') === 'GET') {
        return jsonRes({
          entries: {},
          // `pdf` already has a saved hint on disk from when it had 2 deferred tools;
          // hiding it while only 1 tool is deferred must NOT emit `removeClusters: ['pdf']`.
          clusters: { pdf: 'saved pdf hint on disk' },
          draft: { enabled: true, provider: 'deepseek', model: 'deepseek-chat', source: 'profile', lengthTier: 'standard' },
          warnings: [],
        });
      }
      if (url.endsWith('/summaries/draft') && init.method === 'POST') {
        return jsonRes({ ok: true, drafts: { workflow: 'Coordinate multi-agent tasks' } });
      }
      if (url.endsWith('/summaries') && init.method === 'PUT') {
        const parsed = JSON.parse(init.body);
        return jsonRes({ ok: true, entries: parsed.entries ?? {}, clusters: { pdf: 'saved pdf hint on disk', ...(parsed.clusters ?? {}) } });
      }
      return jsonRes({});
    },
  }).factory(name => {
    if (name === 'react') return React;
    throw new Error(`unexpected require: ${name}`);
  });
  const Studio = exported.__test.SummaryStudio;
  const actionsRef = { current: null };
  let element;
  const pump = async () => {
    for (let round = 0; round < 8; round += 1) {
      cursor = 0;
      effectCursor = 0;
      element = Studio({ preset, rows, catalog: preset.catalog, onDirtyChange() {}, onSaved() {}, actionsRef });
      for (const effect of effects.splice(0)) effect();
      await new Promise(resolve => setTimeout(resolve, 0));
      if (!dirty) break;
      dirty = false;
    }
  };
  await pump();

  const pdfHintInput = collect(element, node => node.type === 'input' && node.props?.['aria-label'] === 'PDF 解析 的簇级导语')[0];
  assert.equal(pdfHintInput, undefined, 'single-tool deferred cluster must hide cluster hint input');

  const multiHintInput = collect(element, node => node.type === 'input' && node.props?.['aria-label'] === '多代理与工作流 的簇级导语')[0];
  assert.ok(multiHintInput !== undefined, 'multi-tool deferred cluster must render cluster hint input');
  multiHintInput.props.onChange({ target: { value: 'unsaved live hint' } });
  await pump();

  const wfRow = collect(element, node => node.props?.['data-summary-row'] === 'workflow')[0];
  const wfRedraftBtn = collect(wfRow, node => node.type === 'button' && textOf(node) === '重起草')[0];
  assert.ok(wfRedraftBtn !== undefined);
  wfRedraftBtn.props.onClick();
  await pump();

  const draftReq = requests.find(r => r.url.endsWith('/summaries/draft') && r.method === 'POST');
  assert.ok(draftReq !== undefined);
  assert.deepEqual(JSON.parse(draftReq.body), {
    preset: 'standard',
    names: ['workflow'],
    clusterHints: { 'multi-agent': 'unsaved live hint', pdf: '' },
    clusterToolCounts: { 'multi-agent': 2, pdf: 1 },
    siblingTools: [{ name: 'subagent', summary: 'Spawn isolated subagent' }],
  });

  await actionsRef.current.save();
  await pump();
  const putReq = requests.find(r => r.url.endsWith('/summaries') && r.method === 'PUT');
  assert.ok(putReq !== undefined);
  const putBody = JSON.parse(putReq.body);
  assert.deepEqual(putBody.clusters, { 'multi-agent': 'unsaved live hint' });
  assert.equal(putBody.removeClusters, undefined, 'hidden single-tool cluster saved hint must not be removed');
});

test('slim descriptions sub-view scores savings in estimated tokens and flags negative token savings', async () => {
  const enOrigLong = 'a'.repeat(1000); // ~300 tok
  const enOrigShort = 'b'.repeat(400); // ~120 tok
  const zhSlimGood = '测'.repeat(300); // ~180 tok (saves 40% tokens, not 70% chars)
  const zhSlimWorse = '试'.repeat(250); // ~150 tok (+25% tokens despite fewer chars)
  const rows = [
    {
      name: 'tool_good',
      chars: 1200,
      tokens: 360,
      description: enOrigLong,
      descriptionChars: 1000,
      descriptionTokens: 300,
      state: 'slim',
      configured: true,
      upstream: false,
      reserved: false,
      exempt: false,
      stale: false,
      active: false,
      slimEligible: true,
      slimStatus: 'ready',
      slimChars: 300,
      slimSavedChars: 700,
      slimTokens: 180,
      slimSavedTokens: 120,
      rate: 0.5,
      visibleSessions: 2,
      callSessions: 1,
    },
    {
      name: 'tool_worse',
      chars: 600,
      tokens: 180,
      description: enOrigShort,
      descriptionChars: 400,
      descriptionTokens: 120,
      state: 'slim',
      configured: true,
      upstream: false,
      reserved: false,
      exempt: false,
      stale: false,
      active: false,
      slimEligible: true,
      slimStatus: 'ready',
      slimChars: 250,
      slimSavedChars: 150,
      slimTokens: 150,
      slimSavedTokens: -30,
      rate: 0.5,
      visibleSessions: 2,
      callSessions: 1,
    },
  ];
  const state = {
    profile: { policyPath: '/tmp/tool-governance.json', configExists: true },
    scan: { scanned: true, toolCount: 2, totalChars: 1800, totalTokens: 540, sessions: 2 },
    slim: {
      maxLength: 400,
      minLength: 80,
      maxLengthCap: 1200,
      recommendMinDesc: 600,
      exists: true,
      corrupt: false,
      warnings: [],
      entries: {
        tool_good: { description: zhSlimGood, sourceHash: '0'.repeat(64) },
        tool_worse: { description: zhSlimWorse, sourceHash: '0'.repeat(64) },
      },
      draft: { enabled: false, reason: 'test', options: { groups: [] } },
    },
    presets: [{
      id: 'standard',
      name: 'Standard',
      broken: false,
      configured: true,
      stalePreset: false,
      mode: 'governance',
      keep: [],
      keepPrefixes: [],
      presetOwn: [],
      warnings: [],
      activeAgents: 0,
      rows,
      tools: [{ id: 'core', name: '核心', builtin: true, tools: rows }],
      catalog: { text: '', chars: 0, tokens: 0 },
      metrics: { toolCount: 2, totalChars: 1800, residentChars: 950, totalTokens: 540, residentTokens: 450, netSaving: 0.167 },
    }],
  };
  const element = await renderPanel(state, [
    tree => {
      const tab = collect(tree, node => node.props?.role === 'tab' && textOf(node).includes('精简描述'))[0];
      if (tab === undefined) return false;
      tab.props.onClick();
      return true;
    },
    tree => {
      const filter = collect(tree, node => node.type === 'select' && node.props?.['aria-label'] === '按精简状态筛选')[0];
      if (filter === undefined) return false;
      filter.props.onChange({ target: { value: 'all' } });
      return true;
    },
  ]);

  const goodRow = collect(element, node => node.props?.['data-slim-row'] === 'tool_good')[0];
  const worseRow = collect(element, node => node.props?.['data-slim-row'] === 'tool_worse')[0];
  assert.ok(goodRow !== undefined && worseRow !== undefined);
  assert.ok(textOf(goodRow).includes('180 · 省40%'), 'English->Chinese slimming reports 40% token saving without ~ or tok');
  assert.ok(textOf(worseRow).includes('150 · 增25%'), 'shorter Chinese text that increases tokens is flagged as +25%');
});

test('scan.js estimateTokens and describeTools compute real text-based token estimates', async () => {
  const { describeTools, definitionTokens, estimateTokens } = await import('../src/core/scan.js');
  assert.equal(estimateTokens('a'.repeat(100)), 30);
  assert.equal(estimateTokens('中'.repeat(100)), 60);
  const enDef = { name: 'read_file', description: 'Read a file from disk.', parameters: { type: 'object', properties: {} } };
  const zhDef = { name: 'read_file', description: '从磁盘读取指定路径的文件内容。', parameters: { type: 'object', properties: {} } };
  const { tools } = describeTools([enDef]);
  assert.equal(tools[0].tokens, definitionTokens(enDef));
  assert.ok(definitionTokens(zhDef) > 0 && definitionTokens(enDef) > 0);
});

test('slim sub-view shows empty-state CTA when no tools are set to slim, and token metrics carry instant data-tg-tip popovers', async () => {
  const rows = [
    { name: 'read_file', chars: 1800, tokens: 540, description: 'Read file', descriptionChars: 900, descriptionTokens: 270, state: 'resident', slimEligible: true, slimStatus: 'missing', slimChars: null, slimSavedChars: 0, upstream: false, reserved: false, exempt: false, stale: false, configured: false },
  ];
  const state = {
    profile: { policyPath: '/tmp/tool-governance.json' },
    config: { exists: true, updatedAt: '2026-12-15T00:00:00Z' },
    scan: { scanned: true, toolCount: 1, totalChars: 1800, totalTokens: 540, sessions: 2 },
    slim: { maxLength: 400, minLength: 80, maxAllowedLength: 1200, recommendMinDesc: 600, entries: {}, staleNames: [], warnings: [] },
    presets: [{
      id: 'standard',
      name: 'Standard',
      broken: false,
      configured: true,
      stalePreset: false,
      mode: 'governance',
      keep: [],
      keepPrefixes: [],
      presetOwn: [],
      warnings: [],
      activeAgents: 0,
      rows,
      tools: [{ id: 'core', name: '核心', builtin: true, tools: rows }],
      catalog: { text: '', chars: 0, tokens: 0 },
      metrics: { toolCount: 1, totalChars: 1800, residentChars: 1800, totalTokens: 540, residentTokens: 540, netSaving: 0 },
    }],
  };

  const element = await renderPanel(state, [
    tree => {
      const slimTab = collect(tree, node => node.type === 'button' && node.props?.role === 'tab' && textOf(node).startsWith('精简描述'))[0];
      if (slimTab === undefined) return false;
      assert.ok(textOf(slimTab).includes('精简描述（0）'), 'slim tab count reflects only tools set to slim');
      slimTab.props.onClick();
      return true;
    },
    tree => {
      const slimPane = collect(tree, node => node.props?.['data-pane'] === 'slim')[0];
      assert.equal(collect(slimPane, node => node.props?.['data-slim-row'] !== undefined).length, 0);
      assert.ok(textOf(slimPane).includes('当前策略草稿中尚未选择「精简」工具'));
      const jumpBtn = collect(slimPane, node => node.type === 'button' && textOf(node) === '前往工具列表 →')[0];
      assert.ok(jumpBtn !== undefined);
      jumpBtn.props.onClick();
      return true;
    },
  ]);

  const toolsTab = collect(element, node => node.props?.id === 'dsh-tg-tab-policy')[0];
  assert.equal(toolsTab?.props?.['aria-selected'], true, 'empty-state button jumps back to Tool list');
  const tipNodes = collect(element, node => typeof node.props?.['data-tg-tip'] === 'string' && node.props['data-tg-tip'].includes('0.3'));
  assert.ok(tipNodes.length >= 3, 'token metric headers, strip, and cells expose instant data-tg-tip popovers');
  const tokensHeader = collect(element, node => node.props?.['data-tg-tip']?.startsWith('工具定义估算 tokens'))[0];
  assert.ok(tokensHeader !== undefined, 'tool-list Tokens header keeps its data-tg-tip hint');
  assert.equal(
    collect(element, node => node.props?.['data-tg-tip'] !== undefined && node.props?.title !== undefined).length,
    0,
    'styled data-tg-tip popovers never coexist with the native title tooltip',
  );
});

test('toolListSummary and toolDescriptionTip prioritize saved overrides, fall back to factory/raw, and stay prototype-safe', () => {
  const entry = loadClient();
  const exported = entry.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() }));
  const { toolListSummary, toolDescriptionTip } = exported.__test;

  const row = {
    name: 'feishu_bitable_search',
    summary: '查询飞书多维表格记录',
    description: 'Search records inside a Feishu Bitable table with filters and pagination.',
  };
  assert.deepEqual(
    { ...toolListSummary(row, { feishu_bitable_search: '按条件分页查询飞书多维表格' }) },
    { text: '按条件分页查询飞书多维表格', isOverride: true },
  );
  assert.deepEqual(
    { ...toolListSummary(row, {}) },
    { text: '查询飞书多维表格记录', isOverride: false },
  );
  assert.deepEqual(
    { ...toolListSummary({ name: 'constructor', summary: '出厂简介', description: 'Raw desc' }, {}) },
    { text: '出厂简介', isOverride: false },
    'prototype property names do not read Object.prototype as an override',
  );
  const longRaw = 'A'.repeat(120);
  const fallback = toolListSummary({ name: 'raw_only', description: `  ${longRaw}  ` }, {});
  assert.equal(fallback.isOverride, false);
  assert.equal(fallback.text, `${'A'.repeat(90)}…`);

  const overrideTip = toolDescriptionTip(row, { text: '按条件分页查询飞书多维表格', isOverride: true });
  assert.ok(overrideTip.includes('自定义摘要：按条件分页查询飞书多维表格'));
  assert.ok(overrideTip.includes('原描述：Search records inside a Feishu Bitable table'));
  const sameTip = toolDescriptionTip({ name: 'x', description: 'Same text' }, { text: 'Same text', isOverride: false });
  assert.equal(sameTip, 'Same text', 'identical raw description is not duplicated in tooltip');
});

test('policy tool list renders single-line descriptions below tool names in governance and preset-only views and searches custom overrides', async () => {
  const entry = loadClient();
  const exported = entry.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() }));
  const { toolDescriptionTip } = exported.__test;
  const rows = [
    {
      name: 'read_file',
      chars: 1200,
      tokens: 360,
      summary: '读取本地文件内容',
      description: 'Read local files by line range.',
      descriptionChars: 31,
      descriptionTokens: 10,
      state: 'resident',
      slimEligible: true,
      slimStatus: 'missing',
      upstream: false,
      reserved: false,
      exempt: false,
      stale: false,
      configured: false,
    },
    {
      name: 'feishu_bitable_query',
      chars: 2400,
      tokens: 720,
      summary: '查询飞书多维表格记录',
      description: 'Query Feishu Bitable records with structured filter conditions.',
      descriptionChars: 63,
      descriptionTokens: 19,
      state: 'deferred',
      slimEligible: true,
      slimStatus: 'missing',
      upstream: false,
      reserved: false,
      exempt: false,
      stale: false,
      configured: true,
    },
  ];
  const baseState = mode => ({
    profile: { policyPath: '/tmp/tool-governance.json' },
    config: { exists: true, updatedAt: '2026-12-17T00:00:00Z' },
    scan: { scanned: true, toolCount: 2, totalChars: 3600, totalTokens: 1080, sessions: 4 },
    slim: { maxLength: 400, minLength: 80, maxAllowedLength: 1200, recommendMinDesc: 600, entries: {}, staleNames: [], warnings: [] },
    summaries: { entries: { feishu_bitable_query: '自定义多维表条件检索' } },
    presets: [{
      id: 'standard',
      name: 'Standard',
      broken: false,
      configured: true,
      stalePreset: false,
      mode,
      keep: [],
      keepPrefixes: [],
      presetOwn: ['read_file'],
      warnings: [],
      activeAgents: 0,
      rows,
      tools: [
        { id: 'core', name: '核心', builtin: true, tools: [rows[0]] },
        { id: 'mcp-feishu', name: 'MCP · 飞书', builtin: false, tools: [rows[1]] },
      ],
      catalog: { text: '', chars: 0, tokens: 0 },
      metrics: { toolCount: 2, totalChars: 3600, residentChars: 1200, totalTokens: 1080, residentTokens: 360, netSaving: 0.67 },
    }],
  });

  // Governance view: renders both factory and custom-override sub-lines, and searches custom override.
  const govTree = await renderPanel(baseState('governance'));
  const govDescs = collect(govTree, node => node.props?.className === 'dsh-tg-tool-desc');
  assert.deepEqual(govDescs.map(n => textOf(n)), ['读取本地文件内容', '自定义多维表条件检索']);
  assert.ok(govDescs[1].props['data-tg-tip'].includes('自定义摘要：自定义多维表条件检索'));
  assert.ok(govDescs[1].props['data-tg-tip'].includes('原描述：Query Feishu Bitable records'));

  const govFiltered = await renderPanel(baseState('governance'), [
    tree => {
      const policyPane = collect(tree, node => node.props?.['data-pane'] === 'policy')[0];
      const input = collect(policyPane, node => node.type === 'input' && String(node.props?.className ?? '').includes('dsh-tg-search-input'))[0];
      if (input === undefined) return false;
      input.props.onChange({ target: { value: '条件检索' } });
      return true;
    },
  ]);
  const govFilteredPane = collect(govFiltered, node => node.props?.['data-pane'] === 'policy')[0];
  const govHitNames = collect(govFilteredPane, node => node.props?.className === 'dsh-tg-tool-name').map(n => textOf(n));
  assert.deepEqual(govHitNames, ['feishu_bitable_query'], 'governance search matches custom summary overrides');

  // Preset-only view: renders sub-lines in both pinned preset-own group and global clusters.
  const poTree = await renderPanel(baseState('preset-only'));
  const poDescs = collect(poTree, node => node.props?.className === 'dsh-tg-tool-desc');
  assert.deepEqual(poDescs.map(n => textOf(n)), ['读取本地文件内容', '自定义多维表条件检索']);

  // Search also matches the factory summary and raw description fallback when a
  // local override hides both from the visible sub-line.
  const searchNames = async (mode, query) => {
    const paneName = mode === 'preset-only' ? 'preset-only' : 'policy';
    const tree = await renderPanel(baseState(mode), [
      t0 => {
        const pane = collect(t0, node => node.props?.['data-pane'] === paneName)[0];
        const input = collect(pane, node => node.type === 'input' && String(node.props?.className ?? '').includes('dsh-tg-search-input'))[0];
        if (input === undefined) return false;
        input.props.onChange({ target: { value: query } });
        return true;
      },
    ]);
    const pane = collect(tree, node => node.props?.['data-pane'] === paneName)[0];
    return collect(pane, node => node.props?.className === 'dsh-tg-tool-name').map(n => textOf(n));
  };
  assert.deepEqual(await searchNames('governance', 'structured filter'), ['feishu_bitable_query'], 'governance search matches the raw description');
  assert.deepEqual(await searchNames('governance', '查询飞书'), ['feishu_bitable_query'], 'governance search matches the factory summary');
  assert.deepEqual(await searchNames('preset-only', 'structured filter'), ['feishu_bitable_query'], 'preset-only search matches the raw description');
  assert.deepEqual(await searchNames('preset-only', '查询飞书'), ['feishu_bitable_query'], 'preset-only search matches the factory summary');

  // Tooltip truncates the raw description at 240 code points (not UTF-16 units).
  const longDesc = '😀'.repeat(260);
  const longTip = toolDescriptionTip({ name: 'x', description: longDesc }, { text: '短摘要', isOverride: false });
  assert.equal(longTip, `短摘要\n\n原描述：${'😀'.repeat(240)}…`);

  // Search normalizes whitespace in the raw description before matching.
  const multilineRows = rows.map(row => row.name === 'feishu_bitable_query'
    ? { ...row, description: 'Query Feishu Bitable records with structured\nfilter conditions.' }
    : row);
  const multilineState = baseState('governance');
  multilineState.presets[0].rows = multilineRows;
  multilineState.presets[0].tools[1].tools = [multilineRows[1]];
  const multilineTree = await renderPanel(multilineState, [
    t0 => {
      const pane = collect(t0, node => node.props?.['data-pane'] === 'policy')[0];
      const input = collect(pane, node => node.type === 'input' && String(node.props?.className ?? '').includes('dsh-tg-search-input'))[0];
      if (input === undefined) return false;
      input.props.onChange({ target: { value: 'structured filter' } });
      return true;
    },
  ]);
  const multilinePane = collect(multilineTree, node => node.props?.['data-pane'] === 'policy')[0];
  assert.deepEqual(
    collect(multilinePane, node => node.props?.className === 'dsh-tg-tool-name').map(n => textOf(n)),
    ['feishu_bitable_query'],
    'search matches raw descriptions across line breaks',
  );

  // Description sub-lines stay keyboard reachable with a visible focus ring.
  assert.equal(govDescs[0].props.tabIndex, 0);
  assert.equal(typeof govDescs[0].props['data-tg-tip'], 'string');
  assert.ok((await import('node:fs')).readFileSync(new URL('../src/client.js', import.meta.url), 'utf8').includes('.dsh-tg-tool-desc:focus-visible{outline:2px solid'));
});

test('toolSourceLabel and toolDescriptionTip append source origin across plugin, MCP, and scope fallbacks', () => {
  const entry = loadClient();
  const exported = entry.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() }));
  const { toolSourceLabel, toolDescriptionTip } = exported.__test;

  assert.equal(
    toolSourceLabel({ source: { kind: 'plugin', layer: 'global', mcpServer: null, plugin: '@deepseek-ai/dsh-tool-ask-user' } }),
    '@deepseek-ai/dsh-tool-ask-user（全局）',
  );
  assert.equal(
    toolSourceLabel({ source: { kind: 'mcp', layer: 'global', mcpServer: 'feishu', plugin: null } }),
    'MCP: feishu（全局）',
  );
  assert.equal(
    toolSourceLabel({ source: { kind: 'scope', layer: 'preset-own', mcpServer: null, plugin: null } }),
    '预设自带',
  );
  assert.equal(
    toolSourceLabel({ source: { kind: 'scope', layer: 'upstream', mcpServer: null, plugin: null } }),
    '上游自管',
  );
  assert.equal(
    toolSourceLabel({ source: { kind: 'scope', layer: 'stale', mcpServer: null, plugin: null } }),
    '已卸载',
  );
  assert.equal(toolSourceLabel({}), '');

  const fullTip = toolDescriptionTip(
    {
      name: 'ask_user_question',
      description: 'Ask the user a concise question.',
      source: { kind: 'plugin', layer: 'global', mcpServer: null, plugin: '@deepseek-ai/dsh-tool-ask-user' },
    },
    { text: '向用户提问并等待答复', isOverride: true },
  );
  assert.equal(
    fullTip,
    '自定义摘要：向用户提问并等待答复\n\n原描述：Ask the user a concise question.\n\n来源：@deepseek-ai/dsh-tool-ask-user（全局）',
  );

  const sameDescWithSource = toolDescriptionTip(
    {
      name: 'dynamic_tool',
      description: 'Same text',
      source: { kind: 'scope', layer: 'global', mcpServer: null, plugin: null },
    },
    { text: 'Same text', isOverride: false },
  );
  assert.equal(sameDescWithSource, 'Same text\n\n来源：全局');
});

test('H-09: Panel and SummaryStudio survive React StrictMode mount -> cleanup -> remount with alive reset', async () => {
  const stateData = v3State();
  const entry = loadClient({
    fetch: async url => {
      await new Promise(resolve => setTimeout(resolve, 5));
      const target = String(url);
      const body = target.endsWith('/state')
        ? stateData
        : target.endsWith('/summaries')
          ? { entries: { read_pdf: 'StrictMode summary' }, clusters: {}, draft: { enabled: false, reason: 'none' } }
          : {};
      return { ok: true, status: 200, text: async () => JSON.stringify(body) };
    },
  });

  // Mini React harness that performs a StrictMode mount -> cleanup -> remount cycle on mount effects.
  function runStrict(ComponentFactory) {
    const hooks = [];
    const deps = new Map();
    const memos = new Map();
    const cleanups = new Map();
    const effects = [];
    let mounted = false;
    let strictCycled = false;
    let cursor = 0;
    let dirty = false;

    const React = {
      Fragment: 'fragment',
      createElement(type, props, ...children) {
        return { type, props: { ...(props ?? {}), children: children.flat(Infinity) } };
      },
      useState(initial) {
        const index = cursor++;
        if (!mounted) hooks[index] = { value: typeof initial === 'function' ? initial() : initial };
        const slot = hooks[index];
        return [slot.value, next => {
          const value = typeof next === 'function' ? next(slot.value) : next;
          if (!Object.is(value, slot.value)) { slot.value = value; dirty = true; }
        }];
      },
      useEffect(fn, list) {
        const index = cursor++;
        const previous = deps.get(index);
        const changed = previous === undefined || list === undefined
          || list.length !== previous.length
          || list.some((item, position) => !Object.is(item, previous[position]));
        if (changed) {
          deps.set(index, list === undefined ? undefined : [...list]);
          effects.push({ index, fn });
        }
      },
      useMemo(fn, list) {
        const index = cursor++;
        const previous = memos.get(index);
        if (previous === undefined || list === undefined
          || list.length !== previous.list.length
          || list.some((item, position) => !Object.is(item, previous.list[position]))) {
          const value = fn();
          memos.set(index, { list: list === undefined ? [] : [...list], value });
          return value;
        }
        return previous.value;
      },
      useCallback(fn, list) { return React.useMemo(() => fn, list); },
      useRef(initial) {
        const index = cursor++;
        if (!mounted) hooks[index] = { current: initial };
        return hooks[index];
      },
    };

    const exported = entry.factory(() => React);
    const { render } = ComponentFactory(exported);
    return (async () => {
      let el;
      for (let round = 0; round < 12; round += 1) {
        cursor = 0;
        el = render();
        mounted = true;
        for (const { index, fn } of effects.splice(0)) {
          const prev = cleanups.get(index);
          if (typeof prev === 'function') prev();
          const cleanup = fn();
          if (typeof cleanup === 'function') cleanups.set(index, cleanup);
          // Simulate StrictMode double-effect on initial mount: cleanup() then fn() again!
          if (!strictCycled) {
            if (typeof cleanup === 'function') cleanup();
            const cleanup2 = fn();
            if (typeof cleanup2 === 'function') cleanups.set(index, cleanup2);
          }
        }
        strictCycled = true;
        await new Promise(resolve => setTimeout(resolve, 10));
        if (!dirty) break;
        dirty = false;
      }
      return el;
    })();
  }

  const panelTree = await runStrict(exported => {
    let PanelComp;
    exported.apply({
      slots: { inject(_n, cb) { cb(); }, register(_o, comp) { PanelComp = comp; return () => {}; } },
      get: () => undefined,
      effect: fn => fn(),
    });
    return { render: () => PanelComp({}) };
  });
  assert.ok(!textOf(panelTree).includes('正在读取工具治理状态…'), 'Panel must settle past loading under StrictMode double-mount');

  const dirtySignals = [];
  const studioTree = await runStrict(exported => ({
    render: () => exported.__test.SummaryStudio({
      preset: stateData.presets[0],
      rows: stateData.presets[0].rows,
      catalog: stateData.presets[0].catalog,
      onDirtyChange: val => dirtySignals.push(val),
      onSaved: () => {},
      actionsRef: { current: null },
    }),
  }));
  assert.ok(textOf(studioTree).includes('StrictMode summary'), 'SummaryStudio must settle past loading under StrictMode double-mount');
  assert.ok(dirtySignals.length >= 1, 'SummaryStudio reports dirty only once ready');
});

test('H-08 / H-10 / M-02: floating bar saves policy while on clean summary tab, saves slim drafts directly, avoids nested buttons, and anchors negative slim savings', async () => {
  // 1. Dirty policy while viewing clean Summary tab targets policy save (not no-op summary save).
  const reqs1 = [];
  const state1 = v3State();
  const tree1 = await renderPanel(state1, [
    tree => {
      const seg = collect(tree, node => typeof node.type === 'function' && node.props?.ariaLabel === 'bash 策略')[0];
      if (!seg) return false;
      seg.props.onChange('deferred');
      return true;
    },
    tree => {
      const sumTab = collect(tree, node => node.type === 'button' && node.props?.role === 'tab' && textOf(node).startsWith('按需目录'))[0];
      if (!sumTab) return false;
      sumTab.props.onClick();
      return true;
    },
    async tree => {
      const bar = collect(tree, node => node.props?.className === 'dsh-tg-float-bar')[0];
      if (!bar) return false;
      assert.ok(textOf(bar).includes('策略未保存'), 'bar must reflect policy dirty state even while on clean summary tab');
      const saveBtn = collect(bar, node => node.type === 'button' && textOf(node) === '保存')[0];
      assert.ok(saveBtn !== undefined, 'save button must target policy, not summary');
      await saveBtn.props.onClick();
      return true;
    },
  ], {}, reqs1);
  assert.ok(reqs1.some(r => r.method === 'PUT' && r.url.endsWith('/presets/standard')), 'floating bar Save must PUT /presets/standard');
  assert.ok(tree1 !== undefined);

  // 2. Slim-only draft (policy clean) saves via PUT /slim-descriptions from floating bar and slim row has no nested <button> inside role="button".
  const reqs2 = [];
  const state2 = v3State();
  state2.presets[0].rows[0] = {
    ...state2.presets[0].rows[0],
    state: 'slim',
    slimEligible: true,
    slimStatus: 'ready',
    description: 'Long description '.repeat(60),
    descriptionChars: 1020,
    slimSavedChars: 980,
  };
  state2.slim = { maxLength: 400, minLength: 80, maxAllowedLength: 1200, entries: { bash: { description: 'Short saved slim.' } } };
  await renderPanel(state2, [
    tree => {
      const slimTab = collect(tree, node => node.type === 'button' && node.props?.role === 'tab' && textOf(node).startsWith('精简描述'))[0];
      if (!slimTab) return false;
      slimTab.props.onClick();
      return true;
    },
    tree => {
      const slimPane = collect(tree, node => node.props?.['data-pane'] === 'slim')[0];
      const row = collect(slimPane, node => node.props?.['data-slim-row'] === 'bash')[0];
      const roleBtn = collect(row, node => node.props?.role === 'button')[0];
      assert.ok(roleBtn !== undefined);
      const nestedButtons = collect(roleBtn, node => node.type === 'button');
      assert.equal(nestedButtons.length, 0, 'role="button" row toggle must never wrap nested <button> elements');
      roleBtn.props.onKeyDown({ key: 'Enter', preventDefault() {} });
      return true;
    },
    tree => {
      const area = collect(tree, node => node.type === 'textarea' && node.props?.['aria-label'] === 'bash 精简描述')[0];
      if (!area) return false;
      area.props.onChange({ target: { value: 'Updated slim copy.' } });
      return true;
    },
    async tree => {
      const bar = collect(tree, node => node.props?.className === 'dsh-tg-float-bar')[0];
      if (!bar) return false;
      assert.ok(textOf(bar).includes('精简草稿未保存'));
      const saveBtn = collect(bar, node => node.type === 'button' && textOf(node) === '保存')[0];
      await saveBtn.props.onClick();
      return true;
    },
  ], {}, reqs2);
  assert.ok(reqs2.some(r => r.method === 'PUT' && r.url.endsWith('/slim-descriptions')), 'floating bar Save must persist unsaved slim drafts');

  // 3. Negative slim token savings must not inflate presetStats.totalTokens denominator.
  const { presetStats } = loadClient().factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useMemo: fn => fn() })).__test;
  const negStats = presetStats({
    mode: 'governance',
    rows: [
      { name: 't1', chars: 100, tokens: 30, state: 'slim', slimStatus: 'ready', slimSavedChars: 10, slimSavedTokens: -20, stale: false, upstream: false },
    ],
    catalog: { chars: 0, tokens: 0 },
  });
  assert.equal(negStats.totalTokens, 30, 'totalTokens must remain anchored to raw governed tokens');

  // 4. Diagnostics excludes conflictLoader tools from heavy recommendations.
  const conflictState = v3State();
  conflictState.presets[0].rows.push({
    name: 'other_loader',
    chars: 2400,
    tokens: 720,
    state: 'resident',
    conflictLoader: true,
    rate: 0,
    stale: false,
    upstream: false,
    exempt: false,
    reserved: false,
  });
  const statsTree = await renderPanel(conflictState, [
    tree => {
      const tab = collect(tree, node => node.props?.['data-top-tab'] === 'stats')[0];
      if (!tab) return false;
      tab.props.onClick();
      return true;
    },
    tree => {
      const sel = collect(tree, node => node.type === 'select' && node.props?.['aria-label'] === '选择统计分析的 Agent 预设')[0];
      if (!sel) return false;
      sel.props.onChange({ target: { value: 'standard' } });
      return true;
    },
  ]);
  assert.equal(
    collect(statsTree, node => node.type === 'button' && textOf(node) === '切为按需' && textOf(statsTree).includes('other_loader ·')).length,
    0,
    'conflictLoader tools must be excluded from heavy diagnostic recommendations',
  );
});

test('Panel surfaces HTTP error codes (401/409/500) and network errors cleanly in MessageBar', async () => {
  for (const scenario of [
    { label: '401', fn: async () => ({ ok: false, status: 401, text: async () => JSON.stringify({ error: 'unauthorized' }) }), match: /unauthorized/ },
    { label: '409', fn: async () => ({ ok: false, status: 409, text: async () => JSON.stringify({ error: 'corrupt store' }) }), match: /corrupt store/ },
    { label: '500', fn: async () => ({ ok: false, status: 500, text: async () => 'Internal Server Error' }), match: /HTTP 500/ },
    { label: 'network', fn: async () => { throw new Error('ECONNREFUSED'); }, match: /ECONNREFUSED/ },
  ]) {
    const entry = loadClient({ fetch: scenario.fn });
    const hooks = [];
    const deps = new Map();
    const memos = new Map();
    const effects = [];
    let mounted = false;
    let cursor = 0;
    let dirty = false;
    const React = {
      Fragment: 'fragment',
      createElement(type, props, ...children) { return { type, props: { ...(props ?? {}), children: children.flat(Infinity) } }; },
      useState(init) {
        const i = cursor++;
        if (!mounted) hooks[i] = { value: typeof init === 'function' ? init() : init };
        const slot = hooks[i];
        return [slot.value, next => { const v = typeof next === 'function' ? next(slot.value) : next; if (!Object.is(v, slot.value)) { slot.value = v; dirty = true; } }];
      },
      useEffect(fn, list) {
        const i = cursor++;
        const prev = deps.get(i);
        if (prev === undefined || list === undefined || list.length !== prev.length || list.some((x, k) => !Object.is(x, prev[k]))) {
          deps.set(i, list === undefined ? undefined : [...list]);
          effects.push(fn);
        }
      },
      useMemo(fn, list) {
        const i = cursor++;
        const prev = memos.get(i);
        if (prev === undefined || list === undefined || list.length !== prev.list.length || list.some((x, k) => !Object.is(x, prev.list[k]))) {
          const val = fn();
          memos.set(i, { list: list === undefined ? [] : [...list], value: val });
          return val;
        }
        return prev.value;
      },
      useCallback(fn, list) { return React.useMemo(() => fn, list); },
      useRef(init) { const i = cursor++; if (!mounted) hooks[i] = { current: init }; return hooks[i]; },
    };
    let Comp;
    const exp = entry.factory(() => React);
    exp.apply({
      slots: { inject(_n, cb) { cb(); }, register(_o, c) { Comp = c; return () => {}; } },
      get: () => undefined,
      effect: fn => fn(),
    });
    let el;
    for (let r = 0; r < 6; r += 1) {
      cursor = 0;
      el = Comp({});
      mounted = true;
      for (const fn of effects.splice(0)) fn();
      await new Promise(resolve => setTimeout(resolve, 0));
      if (!dirty) break;
      dirty = false;
    }
    const alert = collect(el, node => node.props?.role === 'alert')[0];
    assert.ok(alert !== undefined, `scenario ${scenario.label} must render error alert`);
    assert.match(textOf(alert), scenario.match, `scenario ${scenario.label} error message`);
  }
});

test('Review #4: Panel.save() preserves unsaved policy draft when PUT /slim-descriptions succeeds and PUT /presets/:id fails', async () => {
  const initialState = v3State();
  initialState.presets[0].rows[0] = {
    ...initialState.presets[0].rows[0],
    state: 'slim',
    slimEligible: true,
    slimStatus: 'ready',
    description: 'Long description '.repeat(60),
    descriptionChars: 1020,
    slimSavedChars: 980,
  };
  initialState.slim = { maxLength: 400, minLength: 80, maxAllowedLength: 1200, entries: { bash: { description: 'Short saved slim.' } } };

  const seen = [];
  const stateRef = { current: structuredClone(initialState) };
  const entry = loadClient({
    fetch: async (url, init = {}) => {
      const method = init.method ?? 'GET';
      seen.push({ method, url });
      if (method === 'PUT' && url.endsWith('/slim-descriptions')) {
        stateRef.current.slim.entries.bash = { description: 'Updated slim copy.' };
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
      }
      if (method === 'PUT' && url.includes('/presets/standard')) {
        return { ok: false, status: 500, text: async () => JSON.stringify({ error: 'policy disk error' }) };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify(stateRef.current) };
    },
  });

  const hooks = [];
  const deps = new Map();
  const memos = new Map();
  const effects = [];
  let mounted = false;
  let cursor = 0;
  let dirty = false;
  const React = {
    Fragment: 'fragment',
    createElement(type, props, ...children) { return { type, props: { ...(props ?? {}), children: children.flat(Infinity) } }; },
    useState(init) {
      const i = cursor++;
      if (!mounted) hooks[i] = { value: typeof init === 'function' ? init() : init };
      const slot = hooks[i];
      return [slot.value, next => { const v = typeof next === 'function' ? next(slot.value) : next; if (!Object.is(v, slot.value)) { slot.value = v; dirty = true; } }];
    },
    useEffect(fn, list) {
      const i = cursor++;
      const prev = deps.get(i);
      if (prev === undefined || list === undefined || list.length !== prev.length || list.some((x, k) => !Object.is(x, prev[k]))) {
        deps.set(i, list === undefined ? undefined : [...list]);
        effects.push(fn);
      }
    },
    useMemo(fn, list) {
      const i = cursor++;
      const prev = memos.get(i);
      if (prev === undefined || list === undefined || list.length !== prev.list.length || list.some((x, k) => !Object.is(x, prev.list[k]))) {
        const val = fn();
        memos.set(i, { list: list === undefined ? [] : [...list], value: val });
        return val;
      }
      return prev.value;
    },
    useCallback(fn, list) { return React.useMemo(() => fn, list); },
    useRef(init) { const i = cursor++; if (!mounted) hooks[i] = { current: init }; return hooks[i]; },
  };

  let Comp;
  entry.factory(() => React).apply({
    slots: { inject(_n, cb) { cb(); }, register(_o, c) { Comp = c; return () => {}; } },
    get: () => undefined,
    effect: fn => fn(),
  });

  const flush = async () => {
    let el;
    for (let r = 0; r < 8; r += 1) {
      cursor = 0;
      el = Comp({});
      mounted = true;
      for (const fn of effects.splice(0)) fn();
      await new Promise(resolve => setTimeout(resolve, 0));
      if (!dirty) break;
      dirty = false;
    }
    return el;
  };

  let el = await flush();
  // 1. Mutate policy draft (switch subagent scope to all).
  const subSel = collect(el, node => node.type === 'select' && node.props?.['data-subagent-scope'] !== undefined)[0];
  assert.ok(subSel !== undefined);
  subSel.props.onChange({ target: { value: 'all' } });
  el = await flush();

  // 2. Also edit a slim draft on the slim tab.
  const slimTab = collect(el, node => node.type === 'button' && node.props?.role === 'tab' && textOf(node).startsWith('精简描述'))[0];
  slimTab.props.onClick();
  el = await flush();
  const row = collect(el, node => node.props?.['data-slim-row'] === 'bash')[0];
  collect(row, node => node.props?.role === 'button')[0].props.onKeyDown({ key: 'Enter', preventDefault() {} });
  el = await flush();
  const area = collect(el, node => node.type === 'textarea' && node.props?.['aria-label'] === 'bash 精简描述')[0];
  area.props.onChange({ target: { value: 'Updated slim copy.' } });
  el = await flush();

  // 3. Click Save on floating bar: PUT /slim-descriptions succeeds, PUT /presets/standard fails.
  const bar = collect(el, node => node.props?.className === 'dsh-tg-float-bar')[0];
  const saveBtn = collect(bar, node => node.type === 'button' && textOf(node) === '保存')[0];
  await saveBtn.props.onClick();
  el = await flush();

  assert.ok(seen.some(r => r.method === 'PUT' && r.url.endsWith('/slim-descriptions')));
  assert.ok(seen.some(r => r.method === 'PUT' && r.url.includes('/presets/standard')));
  const msgNode = collect(el, node => typeof node.type === 'function' && node.type.name === 'MessageBar')[0];
  assert.ok(msgNode !== undefined, 'MessageBar must render after partial save failure');
  assert.equal(msgNode.props.message.tone, 'error');
  assert.match(msgNode.props.message.text, /策略保存失败/);
  // Unsaved policy draft must still be preserved so the user can retry saving.
  const subAfter = collect(el, node => node.type === 'select' && node.props?.['data-subagent-scope'] !== undefined)[0];
  assert.equal(subAfter.props.value, 'all', 'unsaved policy draft must survive when slim save succeeds but policy save fails');
  const barAfter = collect(el, node => node.props?.className === 'dsh-tg-float-bar')[0];
  assert.ok(barAfter !== undefined && textOf(barAfter).includes('策略未保存'), 'floating bar must remain dirty for unsaved policy');
});
