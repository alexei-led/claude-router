// Golden snapshots of the terminal element trees `renderBand` and `renderPanel` draw, so a later change to either (a
// second renderer, a shared view model) proves the terminal output is unchanged. One text file per case under
// test/fixtures/ui-golden/, named <band|pane>-<case>-<columns>.txt. UPDATE_GOLDEN=1 rewrites them; otherwise the test
// compares. Handlers are dropped; every other prop (key, label, variant, hotkey, style) is kept.
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import test, { after } from 'node:test';

// Times print through toLocaleTimeString: fix the zone before any module builds a date.
process.env.TZ = 'UTC';

const { renderBand, renderRouteLine } = await import('../lib/band.mjs');
const { DEFAULTS, editActivity, loadConfig } = await import('../lib/config.mjs');
const { GATEWAY_SETTINGS, NOT_A_TIER_REASON } = await import('../lib/display.mjs');
const { renderPanel } = await import('../lib/panel.mjs');
const { routeDraftOf } = await import('../lib/ui/model/draft.mjs');
const { AGENTS, CHAINED, EARLY, EFFORT_ONLY, KEYS_SET, LEGACY, LOST, MIXED_BILLING, PLAN_HELD, TABS } = await import(
  './ui-states.mjs'
);
const { BAND_STATES, CLAUDE, ROUTED, SESSION_RECORDS } = await import('./band-states.mjs');
const { ELEMENTS, goldenText, overflows, quiet } = await import('./harness.mjs');
const { CACHE_SESSION, NOW, OTHER, SESSION, STORE } = await import('./usage-fixtures.mjs');
const { emptyUsage } = await import('../lib/usage.mjs');

const GOLDEN = new URL('./fixtures/ui-golden/', import.meta.url);
const UPDATE = process.env.UPDATE_GOLDEN === '1';

// Compares every row's tree with its golden file, or writes the files when UPDATE_GOLDEN=1. One failure lists every
// wrong row.
const cases = new Set();
function golden(rows) {
  const wrong = {};
  const wanted = {};
  if (UPDATE) mkdirSync(GOLDEN, { recursive: true });
  for (const [name, tree] of Object.entries(rows)) {
    cases.add(name);
    const actual = goldenText(tree);
    const file = new URL(`${name}.txt`, GOLDEN);
    if (UPDATE) writeFileSync(file, actual);
    const expected = readFileSync(file, 'utf8');
    if (actual === expected) continue;
    wrong[name] = actual;
    wanted[name] = expected;
  }
  assert.deepEqual(wrong, wanted);
}
const rowsOf = (entries) => Object.fromEntries(entries);

const SLOW = {
  ...DEFAULTS,
  classifiers: { ...DEFAULTS.classifiers, jev: { ...DEFAULTS.classifiers.jev, timeoutMs: 500 } },
};
const ACTIVITY_STORE = {
  version: 1,
  confusion: { code: { code: 10, read: 3 }, ops: { ops: 4, code: 1 }, debug: { code: 2 }, uncertain: { talk: 2 } },
  runs: {},
  lateral: { taken: 4, refused: 2 },
};
const ACTIVITY_METRICS = {
  version: 1,
  latency: { jev: [0, 0, 0, 3, 15, 1, 1, ...Array(15).fill(0)], openai: [9, ...Array(21).fill(0)] },
  afterDown: { moves: 40, escalated: 1, overridden: 2, interrupted: 1 },
};

const HELD = {
  fallback: { from: 'opus', step: 1, of: 2 },
  reason: 'model-held',
  selectedModel: 'glm-5.4[1m]',
  actualModel: 'glm-5.4[1m]',
  effort: 'max',
  holds: {
    accounts: { plan: PLAN_HELD },
    models: { 'glm-5.4[1m]': { error: 'overloaded', since: NOW, kind: 'availability', until: NOW + 600e3, streak: 2 } },
  },
};

const DECISIONS = [
  {
    kind: 'start',
    at: NOW - 600e3,
    origin: 'composer',
    cls: 'code',
    p: 0.91,
    act: 'code',
    actP: 0.8,
    same: false,
    tier: 'medium',
    activity: 'code',
    route: 'claude-sonnet-5-6@high',
    reason: 'jump',
  },
  {
    kind: 'start',
    at: NOW - 300e3,
    origin: 'composer',
    err: 'timeout',
    tier: 'medium',
    route: 'claude-sonnet-5-6@high',
    reason: 'no-advice',
  },
];

// ---- the band ---------------------------------------------------------------------------------------------------

const band = (view, usage, options, config = DEFAULTS) =>
  renderBand(ELEMENTS, config, view, usage, { columns: 100, now: NOW, ...options }, quiet);

// Every state at 100 columns, the narrow layouts at 40, and at 14 only the first segment, cut.
const NARROW = ['routed', 'routed-activity-estimate', 'classifier-set-up', 'detail', 'off'];
test('the band in each state', () => {
  golden(
    rowsOf([
      ...Object.entries(BAND_STATES).map(([name, { view, usage = null }]) => [`band-${name}-100`, band(view, usage)]),
      ...NARROW.map((name) => {
        const { view, usage = null } = BAND_STATES[name];
        return [`band-${name}-40`, band(view, usage, { columns: 40 })];
      }),
      ['band-routed-14', band(ROUTED, CLAUDE, { columns: 14 })],
    ]),
  );
});

// A subagent's band is its own row: moved up, moved down, kept, passed through, failed, and without its record.
const AGENT = { routedModel: 'claude-haiku-5-5', coreModel: 'claude-opus-5-6', move: 'down', choice: 'haiku' };
const SUBAGENT_BANDS = {
  moved: { agent: AGENT },
  'moved-up': { agent: { ...AGENT, routedModel: 'claude-opus-5-6', coreModel: 'claude-haiku-5-5', move: 'up' } },
  kept: { agent: { ...AGENT, routedModel: 'claude-opus-5-6', move: null } },
  passed: { agent: { ...AGENT, move: null, pass: 'workflow' } },
  'core-failed': { agent: { ...AGENT, move: null, choice: 'core', failed: true } },
  'core-silent': { agent: { ...AGENT, move: null, choice: 'core' } },
  'no-record': { agent: null },
  'routing-off': { agent: null, config: { ...DEFAULTS, subagentRouting: 'off' } },
};
// The main thread's band lists the agents running under it: two, then five (three rows and a count).
const RUNNING = [
  { id: 'a1', type: 'Explore', description: 'retry usages', record: AGENT },
  {
    id: 'a2',
    type: 'general-purpose',
    description: 'run tests',
    record: { ...AGENT, routedModel: 'claude-sonnet-5-6', coreModel: 'claude-sonnet-5-6', move: null },
  },
];
const MORE_RUNNING = [...RUNNING, ...['a3', 'a4', 'a5'].map((id) => ({ ...RUNNING[0], id }))];
test('the subagent band and the running agents', () => {
  const on = { ...DEFAULTS, subagentRouting: 'on' };
  const own = (agent, config, options) => band(ROUTED, null, { agentId: 'a1', agent, ...options }, config);
  golden(
    rowsOf([
      ...Object.entries(SUBAGENT_BANDS).map(([name, { agent, config = on }]) => [
        `band-subagent-${name}-100`,
        own(agent, config),
      ]),
      ['band-subagent-moved-40', own(AGENT, on, { columns: 40 })],
      ['band-agents-100', band(ROUTED, null, { agents: RUNNING })],
      ['band-agents-40', band(ROUTED, null, { agents: RUNNING, columns: 40 })],
      ['band-agents-more-100', band(ROUTED, null, { agents: MORE_RUNNING })],
      ['band-agent-back-100', own(AGENT, on, { back: true })],
    ]),
  );
});

// The route line placed under a turn: a move down with its activity and the classifier's support, and a pinned turn.
const ROUTE_LINES = {
  moved: {
    model: 'claude-sonnet-5-6',
    effort: 'high',
    tier: 'medium',
    reason: 'downgrade',
    activity: 'code',
    estimate: { threshold: 0.9, downgradeMass: 0.93 },
  },
  pinned: {
    model: 'claude-haiku-5-5',
    effort: 'medium',
    tier: 'micro',
    reason: 'pinned',
    activity: null,
    estimate: null,
  },
};
test('the route line under a turn', () => {
  const draw = (name, surface, columns) => renderRouteLine(ELEMENTS, DEFAULTS, ROUTE_LINES[name], { columns, surface });
  golden({
    'line-moved-100': draw('moved', 'terminal', 100),
    'line-moved-40': draw('moved', 'terminal', 40),
    'line-moved-desktop-100': draw('moved', 'desktop', 100),
    'line-pinned-100': draw('pinned', 'terminal', 100),
    'line-pinned-desktop-100': draw('pinned', 'desktop', 100),
  });
});

// ---- the pane ---------------------------------------------------------------------------------------------------

const BARE = { mode: 'auto', phase: 'routed', credentials: KEYS_SET };
const RICH = {
  ...ROUTED,
  credentials: KEYS_SET,
  adviceMs: 347,
  probabilities: { high: 0.88, medium: 0.07, low: 0.03 },
  estimate: { threshold: 0.82, upgradeMass: 0.88, taxUsd: 0.476 },
  activity: 'code',
  contextTokens: 90_000,
  inputTokens: 1000,
  cacheRead: 900,
  cacheWrite: 100,
  outputTokens: 300,
  history: [1000, 5000, 3000],
  tiers: ['low', 'medium', 'high'],
  strip: { per: 1, cells: [{ low: 2 }, { medium: 1 }, { high: 1, low: 1 }, { none: 1 }] },
  usageSession: SESSION,
  usageStore: STORE,
  savingsStore: LEGACY,
  subagentSession: AGENTS,
  subagentStore: AGENTS,
  activityStore: ACTIVITY_STORE,
  activityMetrics: ACTIVITY_METRICS,
  activityStats: { agreement: { matched: 19, total: 22 } },
  health: { failures: 1, pausedUntil: 0 },
  configPath: '/fixture/team/router.json',
  decisionRows: DECISIONS,
};
const pane = (config, view, usage = CLAUDE, columns = 80, elements = ELEMENTS) =>
  renderPanel(elements, config, view, usage, quiet, { columns, now: NOW });

test('each tab with usage and without, and the Usage tab with cache writes', () => {
  const cache = { ...RICH, tab: 'usage', usageSession: CACHE_SESSION, usageStore: CACHE_SESSION };
  golden(
    rowsOf([
      ...TABS.flatMap((tab) => [
        [`pane-${tab}-usage-60`, pane(DEFAULTS, { ...RICH, tab }, CLAUDE, 60)],
        [`pane-${tab}-usage-80`, pane(DEFAULTS, { ...RICH, tab })],
        [`pane-${tab}-bare-80`, pane(DEFAULTS, { ...BARE, tab }, null)],
      ]),
      ['pane-usage-cache-100', pane(DEFAULTS, cache, CLAUDE, 100)],
      // A wide pane: the Routes grid's cells stop growing.
      ['pane-routes-usage-120', pane(DEFAULTS, { ...RICH, tab: 'routes' }, CLAUDE, 120)],
    ]),
  );
});

// An unsaved Routes and Policy draft: a tier route, the baseline, an activity cell, the activity mode and a policy value.
const CONFIG = loadConfig();
const draftEdit = editActivity(routeDraftOf(CONFIG, {}), CONFIG, 'code', 'high', 'add');
const DRAFT = {
  ...draftEdit,
  routes: { ...draftEdit.routes, micro: { model: 'sonnet', effort: 'high' } },
  baselineTier: 'micro',
  activities: { ...draftEdit.activities, code: { high: { model: 'opus', effort: 'max' } } },
  activityRouting: 'off',
};
const NOTICE = { notice: 'Saved routes', lastWrite: { label: 'routes' } };

const MANY_CELLS = {
  per: 1,
  cells: Array.from({ length: 60 }, (_, i) => ({ [['low', 'medium', 'high', 'none'][i % 4]]: 1 })),
};
const EXTRAS = {
  'policy-project-clear': {
    tab: 'policy',
    projectRoot: '/fixture/project',
    projectLocalFile: 'router.local.json',
    configPath: '/fixture/team/router.json',
    canClearProject: true,
    confirmProjectClear: true,
  },
  'now-help': { tab: 'now', help: true, pluginVersion: '2.2.0' },
  'now-newer-installed': { tab: 'now', pluginVersion: '2.2.0', newerVersion: '2.3.0' },
  'now-pending-pin': { tab: 'now', pendingPin: 'low', reason: 'pin' },
  'now-activity-override': {
    tab: 'now',
    tier: 'low',
    selectedModel: 'claude-sonnet-5-6',
    actualModel: 'claude-sonnet-5-6',
    effort: 'high',
    activity: 'code',
    reason: 'same-tier',
    taskPhase: 'build',
  },
  'now-early-session': { tab: 'now', usageSession: EARLY },
  'now-mixed-billing': { tab: 'now' },
  'now-no-strip': { tab: 'now', usageSession: null, strip: null },
  'now-fallback': {
    tab: 'now',
    actualModel: 'claude-sonnet-5-6',
    reason: 'native-fallback',
    routingMode: { mode: 'cost', source: 'session' },
    taskPhase: 'build',
    projectError: 'router.json: unknown model',
    subagentsRunning: 2,
  },
  'now-downgrade': {
    tab: 'now',
    reason: 'downgrade',
    activity: 'ops',
    estimate: { threshold: 0.9, downgradeMass: 0.93 },
    routingMode: { mode: 'quality', source: 'project' },
  },
  'now-usage-detail': {
    tab: 'now',
    usageDetail: true,
    comparison: { incumbent: 'low', candidate: 'high', minUsd: -0.0123, maxUsd: 0.5, paybackTurns: 3 },
  },
  'now-decisions': { tab: 'now', decisionRows: DECISIONS },
  'now-auto': {
    tab: 'now',
    reason: 'downgrade-held',
    estimate: null,
    routeDetails: true,
    pendingEffort: { id: 'claude-opus-5-6', effort: 'high', cache: 'shared' },
    routeSnapshot: {
      engine: 'auto',
      route: 'haiku@high',
      targetReason: null,
      outcome: 'meets-demand',
      demand: 1,
      requirement: 1,
      capability: 1,
      move: 'downgrade-held',
      dwellAllowed: true,
      checkpoint: 'waiting',
      candidates: [
        { model: 'haiku', effort: 'high', capability: 1, billing: 'plan', target: true, reasons: [] },
        { model: 'opus', effort: 'xhigh', capability: 3, billing: 'plan', incumbent: true, reasons: [] },
        { model: 'fable', effort: 'high', capability: null, billing: 'plan', reasons: ['history-incompatible'] },
      ],
      omitted: 3,
    },
  },
  'now-lost': {
    tab: 'now',
    usageSession: emptyUsage(),
    usageLive: Array(10).fill(LOST),
  },
  'now-effort-only': { tab: 'now', subagentSession: null },
  'now-strip-many': { tab: 'now', strip: MANY_CELLS },
  'now-off': { tab: 'now', mode: 'manual', phase: 'manual', selectedModel: null, nativeModel: 'claude-opus-5-6' },
  'now-unavailable': { tab: 'now', phase: 'unavailable', error: GATEWAY_SETTINGS, tier: null },
  'now-no-classifier-key': { tab: 'now', credentials: {} },
  'now-held': { tab: 'now', ...HELD },
  'routes-fallbacks': { tab: 'routes', ...HELD, holds: { ...HELD.holds, models: {} } },
  // The warnings sit under the tab row on every tab, not only Now.
  'routes-warnings': {
    tab: 'routes',
    projectError: 'router.json: unknown model',
    actualModel: 'claude-sonnet-5-6',
    credentials: {},
  },
  'routes-draft': { tab: 'routes', routeDraft: DRAFT, ...NOTICE },
  'status-last-change': { tab: 'now', lastWrite: { label: 'classifier jev' } },
  'status-not-saved': { tab: 'routes', notice: 'Not saved: router.json is read-only' },
  'routes-draft-on-now': { tab: 'now', routeDraft: DRAFT },
  'routes-cell-tier': { tab: 'routes', routeCell: 'tier.low' },
  'routes-cell-activity': { tab: 'routes', routeCell: 'code.high', routeDraft: DRAFT },
  'routes-cell-automatic': { tab: 'routes', routeCell: 'code.high', routeDraft: DRAFT },
  'routes-cell-restore': {
    tab: 'routes',
    routeCell: 'ops.medium',
    routeDraft: { ...routeDraftOf(CONFIG, {}), activities: { ops: { medium: { model: 'opus', effort: 'max' } } } },
  },
  'routes-cell-no-effect': {
    tab: 'routes',
    routeCell: 'explore.high',
    routeDraft: { ...routeDraftOf(CONFIG, {}), activities: { explore: { high: { model: 'opus', effort: 'xhigh' } } } },
  },
  'routes-same-model': {
    tab: 'routes',
    routeDraft: { ...routeDraftOf(CONFIG, {}), routes: { ...CONFIG.routes, high: CONFIG.routes.medium } },
  },
  'routes-off': { tab: 'routes', mode: 'manual', phase: 'manual' },
  'policy-draft': {
    tab: 'policy',
    tuning: { horizon: 10, downgradeVotes: 2, cashCapUsd: 1, activityMass: 0.8 },
    routeDraft: { ...routeDraftOf(CONFIG, {}), baselineTier: 'micro' },
    routingMode: { mode: 'cost', source: 'session' },
  },
  'classifier-missing-key': { tab: 'classifier', credentials: { ...KEYS_SET, 'clef-flash': 'missing-key' } },
  'classifier-slow': {
    tab: 'classifier',
    activityMetrics: { ...ACTIVITY_METRICS, latency: { jev: [0, 0, 0, 3, 15, 1, 1, ...Array(15).fill(0)] } },
  },
  'classifier-slow-probe': { tab: 'classifier', activityMetrics: null },
  'classifier-no-health': { tab: 'classifier', health: undefined, adviceMs: undefined },
  'classifier-empty': { tab: 'classifier', activityStore: null, activityMetrics: null, activityStats: null },
  'usage-open-activity': { tab: 'usage', usageOpen: 'activity:code' },
  'usage-open-model': { tab: 'usage', usageOpen: 'model:claude-haiku-5-5', usageGroup: 'model' },
  'usage-open-tier': { tab: 'usage', usageOpen: 'tier:high', usageGroup: 'tier' },
  'usage-open-subagent': {
    tab: 'usage',
    usageOpen: 'subagent:dev-flow:reviewer',
    usagePeriod: 'today',
  },
  'usage-open-pass': { tab: 'usage', usageOpen: 'subagent-pass:workflow', usagePeriod: 'today' },
  'usage-mixed-billing': { tab: 'usage' },
  'usage-compare': { tab: 'usage', usageCompare: true },
  'usage-confirm-delete': { tab: 'usage', confirmDelete: true },
  'usage-today': { tab: 'usage', usagePeriod: 'today' },
  'usage-7d': { tab: 'usage', usagePeriod: '7d' },
  'usage-all': { tab: 'usage', usagePeriod: 'all' },
  'usage-other-session': { tab: 'usage', usagePeriod: '7d', usageStore: OTHER, subagentStore: null },
  'usage-effort-only': { tab: 'usage', subagentSession: null },
  'usage-empty': { tab: 'usage', usageSession: null, usageStore: null, subagentSession: null, subagentStore: null },
  'usage-unpriced-model': { tab: 'usage', usageSession: null, nativeModel: 'claude-unlisted-1' },
};
const OWN_CONFIG = {
  'now-auto': { ...DEFAULTS, routingEngine: 'auto' },
  'now-held': CHAINED,
  'routes-fallbacks': CHAINED,
  'now-mixed-billing': MIXED_BILLING,
  'usage-mixed-billing': MIXED_BILLING,
  'classifier-slow': SLOW,
  'classifier-slow-probe': { ...SLOW, classifier: 'ollama' },
  'now-effort-only': EFFORT_ONLY,
  'usage-effort-only': EFFORT_ONLY,
  'routes-cell-automatic': { ...DEFAULTS, cache: { ...DEFAULTS.cache, mode: 'automatic' } },
};
// Every state at 80 columns; the ones whose layout changes in a narrow pane at 60 too.
const EXTRAS_NARROW = [
  'now-auto',
  'now-help',
  'now-held',
  'now-usage-detail',
  'routes-draft',
  'routes-cell-activity',
  'routes-fallbacks',
  'usage-compare',
  'usage-open-subagent',
];
test('the pane in each state', () => {
  const draw = (name, columns) => pane(OWN_CONFIG[name] ?? DEFAULTS, { ...RICH, ...EXTRAS[name] }, CLAUDE, columns);
  golden(
    rowsOf([
      ...Object.keys(EXTRAS).map((name) => [`pane-${name}-80`, draw(name, 80)]),
      ...EXTRAS_NARROW.map((name) => [`pane-${name}-60`, draw(name, 60)]),
      // The wide Classifier layout, which a narrow pane's two-line rows leave alone.
      ['pane-classifier-wide-100', pane(DEFAULTS, { ...RICH, tab: 'classifier' }, CLAUDE, 100)],
      ['pane-classifier-missing-key-100', draw('classifier-missing-key', 100)],
    ]),
  );
});

// A pane docked beside the transcript of a 120-column terminal is about 49 columns, and drew words broken in two. 40 is
// the narrowest the band's goldens draw; above 100 columns every row fits. A negative or non-finite Box width makes the
// engine refuse the whole tree, so none is drawn from 4 columns on, with a breakdown group open too.
const badWidths = (node) => {
  if (Array.isArray(node)) return node.flatMap(badWidths);
  if (!node || typeof node !== 'object') return [];
  const { width } = node.props ?? {};
  const own = typeof width === 'number' && !(width >= 0 && width < Number.POSITIVE_INFINITY) ? [width] : [];
  return [...own, ...badWidths(node.props?.children)];
};
test('no row of the pane is wider than a narrow pane', () => {
  golden({ 'pane-usage-usage-49': pane(DEFAULTS, { ...RICH, tab: 'usage' }, CLAUDE, 49) });
  const states = [
    ...TABS.map((tab) => [tab, DEFAULTS, { ...RICH, tab }, CLAUDE]),
    ...TABS.map((tab) => [`${tab} bare`, DEFAULTS, { ...BARE, tab }, null]),
    ...Object.keys(EXTRAS).map((name) => [name, OWN_CONFIG[name] ?? DEFAULTS, { ...RICH, ...EXTRAS[name] }, CLAUDE]),
  ];
  const wrong = {};
  for (const [name, config, view, usage] of states)
    for (let columns = 4; columns <= 100; columns += 1) {
      const tree = pane(config, view, usage, columns);
      const widths = badWidths(tree);
      if (widths.length) wrong[`${name} width at ${columns}`] = widths;
      const rows = columns < 40 ? [] : overflows(tree, columns);
      if (rows.length) wrong[`${name} at ${columns}`] ??= rows;
    }
  assert.deepEqual(wrong, {});
});

// A terminal under 72 columns opens the pane on a short Now. A terminal of 40 gives the pane 36 cells.
test('the short Now of a narrow pane fits every width in every state', () => {
  const short = (config, view, usage, columns) =>
    renderPanel(ELEMENTS, config, { ...view, tab: 'now' }, usage, quiet, { columns, now: NOW, compact: true });
  golden({
    'pane-now-short-41': short(DEFAULTS, RICH, CLAUDE, 41),
    'pane-now-short-off-41': short(DEFAULTS, { ...RICH, mode: 'manual', phase: 'manual' }, CLAUDE, 41),
  });
  const states = [
    ['rich', DEFAULTS, RICH, CLAUDE],
    ['bare', DEFAULTS, BARE, null],
    ...Object.keys(EXTRAS).map((name) => [name, OWN_CONFIG[name] ?? DEFAULTS, { ...RICH, ...EXTRAS[name] }, CLAUDE]),
  ];
  const wrong = {};
  for (const [name, config, view, usage] of states)
    for (let columns = 36; columns <= 67; columns += 1) {
      const rows = overflows(short(config, view, usage, columns), columns);
      if (rows.length) wrong[`${name} at ${columns}`] = rows;
    }
  assert.deepEqual(wrong, {});
});

// The provider profiles and cache modes change the Routes tab; one of them and the Ollama classifier, the other tabs.
const PROFILES = {
  'provider-kimi': [loadConfig({ provider: 'kimi' }), ['routes']],
  'provider-zai': [loadConfig({ provider: 'zai' }), ['routes']],
  'provider-minimax': [loadConfig({ provider: 'minimax' }), ['routes']],
  'provider-mimo': [loadConfig({ provider: 'mimo' }), ['routes']],
  'provider-deepseek': [loadConfig({ provider: 'deepseek' }), TABS],
  'cache-automatic': [{ ...DEFAULTS, cache: { ...DEFAULTS.cache, mode: 'automatic' } }, ['routes']],
  'cache-disabled': [{ ...DEFAULTS, cache: { ...DEFAULTS.cache, mode: 'disabled' } }, ['routes']],
  'classifier-ollama': [{ ...DEFAULTS, classifier: 'ollama' }, ['now', 'classifier']],
};
test('the pane under other profiles, without Select and without a width', () => {
  const { Select: _select, ...WITHOUT_SELECT } = ELEMENTS;
  const noSelect = (tab) => {
    const view = { ...RICH, tab, routeCell: tab === 'routes' ? 'code.high' : undefined, routeDraft: DRAFT };
    return pane(DEFAULTS, view, CLAUDE, 80, WITHOUT_SELECT);
  };
  // Nothing is cut or wrapped where the pane reports no width.
  const unbounded = (tab) =>
    renderPanel(ELEMENTS, DEFAULTS, { ...RICH, tab, usageOpen: 'activity:code' }, CLAUDE, quiet, { now: NOW });
  const profiles = Object.entries(PROFILES).flatMap(([name, [config, tabs]]) =>
    tabs.map((tab) => {
      const view = { ...RICH, tab, routeCell: tab === 'routes' ? 'tier.micro' : undefined };
      return [`pane-${name}-${tab}-80`, pane(config, view)];
    }),
  );
  golden(
    rowsOf([
      ...profiles,
      ...['routes', 'policy', 'classifier'].map((tab) => [`pane-${tab}-no-select-80`, noSelect(tab)]),
      ...['classifier', 'usage'].map((tab) => [`pane-${tab}-unbounded`, unbounded(tab)]),
    ]),
  );
});

// Band rows that need a second row or no width.
const NOT_A_TIER = { mode: 'manual', phase: 'manual', nativeModel: 'claude-sonnet-5-6', reason: NOT_A_TIER_REASON };
const BAND_EXTRAS = {
  'detail-effort-only': {
    config: EFFORT_ONLY,
    view: { ...ROUTED, ...SESSION_RECORDS, bandDetail: true },
    usage: CLAUDE,
  },
  'detail-no-replies': { view: { ...ROUTED, bandDetail: true }, usage: CLAUDE },
  'detail-agents': {
    config: MIXED_BILLING,
    view: { ...ROUTED, ...SESSION_RECORDS, subagentSession: AGENTS, bandDetail: true },
    usage: CLAUDE,
  },
  'detail-not-a-tier': { view: { ...NOT_A_TIER, bandDetail: true }, usage: CLAUDE },
  'routed-unbounded': { view: { ...ROUTED, ...SESSION_RECORDS, bandDetail: true }, usage: CLAUDE, columns: null },
  'off-unbounded': { view: NOT_A_TIER, columns: null },
  held: { config: CHAINED, view: { ...ROUTED, ...HELD, selectedModel: 'claude-sonnet-5-6' }, usage: CLAUDE },
  'held-narrow': {
    config: CHAINED,
    view: { ...ROUTED, ...HELD, selectedModel: 'claude-sonnet-5-6' },
    usage: CLAUDE,
    columns: 60,
  },
};
test('the band with its detail row, without a width and with a model held out', () => {
  golden(
    rowsOf(
      Object.entries(BAND_EXTRAS).map(([name, { config, view, usage = null, columns = 100 }]) => [
        `band-${name}-${columns ?? 'unbounded'}`,
        band(view, usage, { columns }, config),
      ]),
    ),
  );
});

// The Review Focus pin: no usage, no limits and NaN readings must never print as "NaN" or "undefined".
test('a view without readings draws no NaN and no undefined, on the band and on every tab', () => {
  const blank = {
    mode: 'auto',
    phase: 'routed',
    credentials: KEYS_SET,
    tier: 'low',
    effort: undefined,
    contextTokens: Number.NaN,
    inputTokens: Number.NaN,
    cacheRead: Number.NaN,
    cacheWrite: Number.NaN,
    outputTokens: Number.NaN,
    adviceMs: Number.NaN,
    estimate: { threshold: Number.NaN, upgradeMass: Number.NaN, taxUsd: Number.NaN },
    probabilities: { low: Number.NaN },
    history: [Number.NaN],
    strip: { per: 1, cells: [] },
  };
  const rows = {};
  const readings = { context: { tokens: Number.NaN }, rateLimits: [], cost: { usd: Number.NaN } };
  const bad = /NaN|undefined/;
  // Walks the raw tree: JSON would turn NaN into null and drop undefined props.
  const flaws = (node, path = 'tree') => {
    if (typeof node === 'number') return Number.isNaN(node) ? [`${path} is NaN`] : [];
    if (typeof node === 'string') return bad.test(node) ? [`${path} reads "${node}"`] : [];
    if (node === null || typeof node !== 'object') return [];
    return Object.entries(node).flatMap(([key, value]) =>
      value === undefined ? [`${path}.${key} is undefined`] : flaws(value, `${path}.${key}`),
    );
  };
  for (const columns of [100, 40]) {
    const bare = band(blank, null, { columns });
    const nan = band(blank, readings, { columns });
    rows[`band-blank-nan-${columns}`] = nan;
    assert.deepEqual(flaws(bare), [], `band at ${columns}`);
    assert.deepEqual(flaws(nan), [], `band with NaN readings at ${columns}`);
  }
  for (const tab of TABS)
    for (const [name, reading] of [
      ['null', null],
      ['nan', readings],
    ]) {
      const tree = pane(DEFAULTS, { ...blank, tab }, reading);
      if (name === 'nan') rows[`pane-blank-nan-${tab}-80`] = tree;
      assert.deepEqual(flaws(tree), [], `pane ${tab} with ${name} readings`);
    }
  golden(rows);
});

// An after hook, so it holds in any test order: every golden file belongs to a case above, and every case has its file.
// A filtered run (--test-name-pattern) draws fewer cases and skips the check.
after(() => {
  if (UPDATE || process.execArgv.some((arg) => arg.startsWith('--test-name-pattern'))) return;
  const files = readdirSync(GOLDEN)
    .filter((file) => file.endsWith('.txt'))
    .map((file) => file.slice(0, -4));
  assert.deepEqual([...files].sort(), [...cases].sort());
});
