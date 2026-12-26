import assert from 'node:assert/strict';
import test from 'node:test';
import { ACTIVITIES, DEFAULTS, editActivity, loadConfig, MIN_CLAUDE_CODE } from '../lib/config.mjs';
import { GATEWAY_CLEANUP, GATEWAY_SETTINGS } from '../lib/display.mjs';
import { renderPanel } from '../lib/panel.mjs';
import { isSameModel } from '../lib/route.mjs';
import { bandSegments } from '../lib/ui/model/band.mjs';
import { routeDraftOf, routingChanges } from '../lib/ui/model/draft.mjs';
import { toneColor } from '../lib/ui/tokens.mjs';
import { controls, ELEMENTS, find, quiet, recorder, screen, texts, unboxed } from './harness.mjs';
import { CHAINED, GLM, KEYS_SET, PLAN_HELD } from './ui-states.mjs';

const view = (props = {}) => ({ mode: 'auto', phase: 'routed', credentials: KEYS_SET, tab: 'now', ...props });
const pane = (props, usage = null, paneActions = quiet) =>
  renderPanel(ELEMENTS, DEFAULTS, view(props), usage, paneActions);

test('the band, the pane and the router agree on which served model is a fallback', () => {
  for (const [selectedModel, actualModel, fallback] of [
    ['claude-sonnet-5-6', 'claude-sonnet-5-6', false],
    ['claude-haiku-4-5', 'claude-haiku-4-5-20251001', false],
    ['claude-sonnet-5-6', 'claude-sonnet-5-6-20260101', true],
    ['claude-sonnet-5-6', 'claude-opus-5-6', true],
  ]) {
    const routed = { tier: 'low', selectedModel, actualModel, effort: 'medium' };
    const band = bandSegments(DEFAULTS, view(routed), null, quiet).flatMap((s) => s.parts);
    const label = `${selectedModel} served as ${actualModel}`;
    assert.equal(!isSameModel(selectedModel, actualModel), fallback, label);
    assert.equal(
      band.some((p) => p.text === ' fallback'),
      fallback,
      label,
    );
    assert.equal(
      texts(pane(routed)).some((t) => t.endsWith('· native fallback')),
      fallback,
      label,
    );
  }
});

test('the pane header is one line: the on/off pair with its o and f hotkeys, then the classifier state', () => {
  for (const [mode, on, off] of [
    ['auto', ['◉ on', 'primary'], ['○ off', 'secondary']],
    ['manual', ['○ on', 'secondary'], ['◉ off', 'primary']],
  ]) {
    const pressed = [];
    const tree = pane({ mode, adviceMs: 347 }, null, { ...quiet, mode: (to) => pressed.push(to) });
    const pair = controls(tree).filter((c) => c.key === 'auto' || c.key === 'manual');
    assert.deepEqual(
      pair.map((c) => [c.label, c.variant, c.hotkey]),
      [
        [...on, 'o'],
        [...off, 'f'],
      ],
      mode,
    );
    for (const c of pair) c.onPress();
    assert.deepEqual(pressed, ['auto', 'manual'], mode);
    const header = `ROUTER  [ ${on[0]} ] [ ${off[0]} ]  engine [ table ] [ auto ]  Jev ready · 347 ms`;
    assert.equal(screen(tree)[0], header, mode);
  }
});

test('while routing is unavailable the header says why and offers no on/off or pins', () => {
  for (const [error, reason, cleanup] of [
    [`requires Claude Code ${MIN_CLAUDE_CODE} or newer`, `requires Claude Code ${MIN_CLAUDE_CODE} or newer`, false],
    [GATEWAY_SETTINGS, 'v0.8 gateway settings remain', true],
  ]) {
    const tree = pane({ phase: 'unavailable', error, tier: null });
    const lines = texts(tree);
    assert.deepEqual(lines.slice(0, 5), ['ROUTER', '  ', 'unavailable', '  Claude’s model is kept', reason], reason);
    assert.equal(lines.includes(GATEWAY_CLEANUP[0]), cleanup, reason);
    assert.ok(!lines.some((line) => /Jev ready|keeping the model/.test(line)), reason);
    assert.ok(lines.includes('needs routing'), reason);
    const keys = controls(tree).map((c) => c.key);
    for (const key of ['auto', 'manual', 'pin']) assert.ok(!keys.includes(key), `${reason}: ${key}`);
  }
});

const sonnetLow = { tier: 'low', selectedModel: 'claude-sonnet-5-6', effort: 'high', activity: 'code' };
const haikuLow = { tier: 'low', selectedModel: 'claude-haiku-5-5', effort: 'high', activity: 'code' };
const reading = { activityChoice: 'code', activityProbabilities: { code: 0.81, ops: 0.09, explore: 0.06, plan: 0 } };

test('the Now tab names the activity with its share and marks an override with the tier’s own route', () => {
  const lines = (mode, props, options) =>
    unboxed(screen(renderPanel(ELEMENTS, { ...DEFAULTS, activityRouting: mode }, view(props), null, quiet, options)));
  for (const [mode, props, first, override] of [
    [
      'on',
      sonnetLow,
      '  ▂▄  Sonnet 5.6 · high · plan   code 81%  ops 9%',
      '        code at low runs on Sonnet 5.6 · high · tier route Haiku 5.5 · high',
    ],
    ['on', { ...haikuLow, activity: 'ops' }, '  ▂▄  Haiku 5.5 · high · plan   code 81%  ops 9%', null],
    ['off', haikuLow, '  ▂▄  Haiku 5.5 · high · plan', null],
  ]) {
    const shown = lines(mode, { ...props, ...reading });
    assert.equal(shown[4], first, mode);
    assert.equal(shown.includes(override), override !== null, mode);
  }
  const narrow = lines('on', { ...sonnetLow, ...reading }, { columns: 40 });
  const routeStart = narrow.indexOf('CURRENT ROUTE') + 1;
  assert.deepEqual(narrow.slice(routeStart, routeStart + 5), [
    '  ▂▄  Sonnet 5.6 · high · plan',
    '        code 81%  ops 9%',
    '        code at low runs on Sonnet 5.6 ·',
    '        high · tier route Haiku 5.5 ·',
    '        high',
  ]);
  assert.ok(lines('on', { ...sonnetLow, reason: 'activity-up' }).includes('  why   ↑ code'));
});

const routesTab = (config, routeDraft = null, props = {}, paneActions = quiet, options = {}) =>
  renderPanel(ELEMENTS, config, view({ tab: 'routes', routeDraft, ...props }), null, paneActions, options);
const grid = (tree) => {
  const lines = screen(tree);
  const at = lines.findIndex((l) => l.trim().startsWith('micro'));
  return lines.slice(at, at + 10);
};
const editor = (tree) => {
  const lines = screen(tree);
  const at = lines.findIndex((l) => l.startsWith('  · runs the tier’s model'));
  return lines.slice(
    at + 2,
    lines.findIndex((l, i) => i > at + 2 && l === ''),
  );
};

test('the Routes grid fits normal narrow panes for every provider', () => {
  for (const provider of ['anthropic', 'minimax', 'mimo', 'kimi', 'deepseek', 'zai'])
    for (const columns of [50, 60, 62, 70, 100]) {
      const rows = grid(routesTab(loadConfig({ provider }), null, {}, quiet, { columns })).slice(
        0,
        2 + ACTIVITIES.length,
      );
      assert.ok(
        rows.every((line) => line.length <= columns),
        `${provider} at ${columns}: ${rows.join(' / ')}`,
      );
    }
});

test('shortened route labels keep the selection, built-in and unsaved markers', () => {
  const alias = 'a-very-long-custom-model-alias';
  const config = loadConfig({ userFile: { models: { [alias]: DEFAULTS.models.opus } } });
  const draft = { ...routeDraftOf(config, {}), routes: { ...config.routes, high: { model: alias, effort: 'max' } } };
  const picked = [];
  const actions = { ...quiet, selectCell: (cell) => picked.push(cell) };
  const tree = routesTab(config, draft, { routeCell: 'tier.high' }, actions, { columns: 62 });
  const cell = controls(tree).find((c) => c.key === 'cell-tier-high');
  assert.match(cell.label, /^▸.*….*●$/);
  assert.ok(cell.label.length <= 12);
  cell.onPress();
  assert.deepEqual(picked, ['tier.high']);
  const file = { activities: { code: { low: { model: 'opus', effort: 'max' } } } };
  const own = loadConfig({ userFile: file });
  const added = editActivity(routeDraftOf(own, file), own, 'code', 'low', 'add');
  const narrow = controls(routesTab(own, added, { routeCell: 'code.low' }, quiet, { columns: 50 }));
  const both = narrow.find((c) => c.key === 'cell-code-low');
  assert.match(both.label, /….*°●$/);
  assert.ok(both.label.length <= 9);
});

test('the Routes tab counts the prompt caches in use, one per model or per model and effort', () => {
  const count = (config) => screen(routesTab(config)).find((line) => line.includes('prompt cache'));
  assert.equal(count(DEFAULTS), '3 prompt caches in use: one per model; effort changes keep it. A switch to a');
  // A model that caches nothing holds no cache, and an override on it adds none.
  const haiku = { ...DEFAULTS.models.haiku, cache: { mode: 'disabled' } };
  const uncached = { ...DEFAULTS, models: { ...DEFAULTS.models, haiku } };
  assert.match(count(uncached), /^2 prompt caches in use: one per model;/);
  assert.ok(!screen(routesTab(uncached)).some((line) => line.includes('one more cache')));
  assert.equal(
    count({ ...DEFAULTS, effortSplitsCache: true }),
    '5 prompt caches in use: one per model + effort. A switch to a cold cache',
  );
});

test('the activity mode leads the Routes tab, and a line says when the overrides do not run', () => {
  for (const [mode, hint, state] of [
    ['on', 'an activity can change its tier’s model', null],
    ['off', 'not asked; every turn runs its tier’s model', 'Activity overrides not in use: activity routing is off'],
  ]) {
    const tree = routesTab({ ...DEFAULTS, activityRouting: mode });
    assert.equal(controls(tree).find((c) => c.key === 'activity-mode').value, mode);
    const lines = screen(tree);
    assert.equal(lines[4], `${`Activity routing: ${mode} ▾`.padEnd(28)}${hint}`, mode);
    assert.equal(lines[5] === '' ? null : lines[5], state, mode);
  }
  for (const [props, state] of [
    [{ mode: 'manual' }, 'Activity overrides not in use: routing is off'],
    [
      { phase: 'unavailable', error: 'invalid router configuration' },
      'Activity overrides not in use: routing is unavailable',
    ],
  ]) {
    const lines = screen(routesTab(DEFAULTS, null, props));
    assert.ok(lines.includes(state), JSON.stringify(props));
  }
  // A draft mode runs nothing until Save: the line follows the saved mode and says what Save changes.
  for (const [saved, drafted, state] of [
    ['on', 'off', 'Activity overrides in use · not in use after Save'],
    ['off', 'on', 'Activity overrides not in use: activity routing is off · in use after Save'],
  ]) {
    const config = { ...DEFAULTS, activityRouting: saved };
    const lines = screen(routesTab(config, { ...routeDraftOf(config, {}), activityRouting: drafted }));
    assert.ok(lines.includes(state), `${saved} → ${drafted}: ${lines[5]}`);
  }
});

test('a removed built-in override shows the tier’s model and can be restored', () => {
  const config = loadConfig({ userFile: { activities: { code: { low: { model: 'haiku', effort: 'high' } } } } });
  const tree = routesTab(config, null, { routeCell: 'code.low' });
  assert.equal(grid(tree)[2], 'code          ·              ▸·               ·               ·');
  assert.deepEqual(editor(tree), [
    'code at low           haiku ▾       high ▾',
    '                      runs the tier’s model; the built-in default is removed',
    '                      [ Use tier model: Haiku 5.5 · high ] [ Restore default: Sonnet 5.6 · high ]',
  ]);
  assert.equal(routingChanges(config, view()).count, 0);
});

test('a route that leaves the effort to the session reads inherit in the grid', () => {
  const draft = {
    ...routeDraftOf(DEFAULTS, {}),
    routes: { ...DEFAULTS.routes, micro: { model: 'haiku', effort: null } },
  };
  assert.equal(grid(routesTab(DEFAULTS, draft))[1].split(/\s{2,}/)[1], 'haiku·inherit●');
  const narrow = grid(routesTab(DEFAULTS, draft, {}, quiet, { columns: 70 }));
  assert.equal(narrow[1].split(/\s{2,}/)[1], 'haiku·inh●');
});

test('a cell on its tier’s model that equals its built-in default does not say the default is removed', () => {
  const draft = {
    ...routeDraftOf(DEFAULTS, {}),
    routes: { ...DEFAULTS.routes, medium: { model: 'haiku', effort: 'high' } },
  };
  assert.deepEqual(editor(routesTab(DEFAULTS, draft, { routeCell: 'ops.medium' })).slice(1), [
    '                      runs the tier’s model',
    '                      [ Use tier model: Haiku 5.5 · high ]',
  ]);
});

test('the one-more-cache warning counts the overrides in every activity mode', () => {
  // Sonnet runs one tier and four built-in overrides: no cell is alone on it.
  const sonnetTier = (mode) => ({
    ...DEFAULTS,
    activityRouting: mode,
    routes: { ...DEFAULTS.routes, medium: { model: 'sonnet', effort: 'xhigh' } },
  });
  for (const mode of ['on', 'off'])
    assert.ok(
      !screen(routesTab(sonnetTier(mode), null, { routeCell: 'code.low' })).some((l) => l.includes('one more cache')),
      mode,
    );
  // Where efforts cache apart, Haiku at max for one cell is a new cache.
  for (const mode of ['on', 'off']) {
    const config = { ...DEFAULTS, activityRouting: mode, effortSplitsCache: true };
    const draft = editActivity(routeDraftOf(config, {}), config, 'ops', 'low', 'effort', 'max');
    assert.ok(
      screen(routesTab(config, draft, { routeCell: 'ops.low' })).includes(
        '                      ! a model + effort only this cell uses: one more cache',
      ),
      mode,
    );
  }
});

test('the Routes controls call the pane quiet with the cell they edit', () => {
  const { calls, actions: recorded } = recorder();
  const found = (key, routeCell) =>
    controls(routesTab(DEFAULTS, null, { routeCell }, recorded)).find((c) => c.key === key);
  found('activity-mode').onSelect('off');
  found('cell-code-high').onPress();
  found('cell-tier-low').onPress();
  found('activity-code-low-model', 'code.low').onSelect('opus');
  found('activity-code-low-effort', 'code.low').onSelect('session');
  found('activity-ops-medium-effort', 'ops.medium').onSelect('medium');
  found('activity-tier-ops-medium', 'ops.medium').onPress();
  found('route-low-model', 'tier.low').onSelect('sonnet');
  found('route-low-effort', 'tier.low').onSelect('max');
  const removed = loadConfig({ userFile: { activities: { code: { low: { model: 'haiku', effort: 'high' } } } } });
  controls(routesTab(removed, null, { routeCell: 'code.low' }, recorded))
    .find((c) => c.key === 'activity-default-code-low')
    .onPress();
  assert.deepEqual(calls, [
    ['activityMode', 'off'],
    ['selectCell', 'code.high'],
    ['selectCell', 'tier.low'],
    ['activityModel', 'code', 'low', 'opus'],
    ['activityEffort', 'code', 'low', null],
    ['activityEffort', 'ops', 'medium', 'medium'],
    ['removeActivity', 'ops', 'medium'],
    ['routeModel', 'low', 'sonnet'],
    ['routeEffort', 'low', 'max'],
    ['restoreActivity', 'code', 'low'],
  ]);
  const effort = found('activity-code-low-effort', 'code.low');
  assert.deepEqual(effort.options[0], { value: 'session', label: 'inherit' });
});

test('the draft lists activity edits and the mode in the router.json diff on Routes and Policy, and counts them elsewhere', () => {
  const config = loadConfig();
  let draft = routeDraftOf(config, {});
  draft = editActivity(draft, config, 'code', 'high', 'effort', 'max');
  draft = editActivity(draft, config, 'review', 'low', 'remove');
  draft = { ...draft, activityRouting: 'off' };
  const changes = routingChanges(config, view({ routeDraft: draft }));
  assert.deepEqual(changes.cells, [
    ['code', 'high'],
    ['review', 'low'],
  ]);
  assert.deepEqual([changes.mode, changes.count], [true, 3]);
  assert.equal(routingChanges(config, view()).count, 0);
  const on = (tab) => screen(renderPanel(ELEMENTS, config, view({ tab, routeDraft: draft }), null, quiet));
  for (const tab of ['routes', 'policy'])
    assert.ok(on(tab).includes('+ activities.code.high           Opus 5.6 · max'), tab);
  assert.ok(!on('now').includes('Project routing changes:'));
  assert.ok(on('now').includes('● 3 unsaved routing changes  [ Save ] [ Discard ]  listed on Routes and Policy'));
});

test('the Policy tab’s controls call with their values, and Credits says when a model bills them', () => {
  const policy = (config = DEFAULTS, paneActions = quiet) =>
    renderPanel(ELEMENTS, config, view({ tab: 'policy' }), null, paneActions);
  const opus = { ...DEFAULTS.models.opus, billing: 'credits' };
  const credits = { ...DEFAULTS, models: { ...DEFAULTS.models, opus } };
  assert.ok(unboxed(screen(policy(credits))).includes('             on a model that bills credits'));
  const { calls, actions: recorded } = recorder();
  const found = (key) => controls(policy(DEFAULTS, recorded)).find((c) => c.key === key);
  found('routing-mode').onSelect('cost');
  found('baseline').onSelect('medium');
  found('horizon').onSelect('10');
  found('activityMass').onSelect('0.8');
  found('reset-policy').onPress();
  assert.deepEqual(calls, [
    ['routingMode', 'cost'],
    ['baseline', 'medium'],
    ['tune', 'horizon', 10],
    ['tune', 'activityMass', 0.8],
    ['resetPolicy'],
  ]);
  assert.deepEqual(
    found('horizon').options.map((o) => o.label),
    ['1 turn', '3 turns', '5 turns', '10 turns'],
  );
});

const STORE = {
  version: 1,
  confusion: { code: { code: 10, read: 3 }, ops: { ops: 4, code: 1 }, debug: { code: 2 }, uncertain: { talk: 2 } },
  runs: {},
  lateral: { taken: 4, refused: 2 },
};
const METRICS = {
  version: 1,
  latency: { jev: [0, 0, 0, 3, 15, 1, 1, ...Array(15).fill(0)], openai: [9, ...Array(21).fill(0)] },
  afterDown: { moves: 12, escalated: 1, overridden: 0, interrupted: 0 },
};
const ACROSS_HEAD = 'ACROSS SESSIONS · 22 turns since the last reset';
const BACK_UP_LINE = 'Cheaper → back up  █░░░░░░░░░   8%  1 of 12 cheaper moves';
const ACROSS_LINES = [
  ACROSS_HEAD,
  'Label fits tools   ████████░░  80%  16 of 20',
  BACK_UP_LINE,
  'Misses             code → read ×3 · ops → code ×1',
];
test('the Now tab keeps Claude’s readings on one line, and details show them with the estimates', () => {
  const comparison = { incumbent: 'low', candidate: 'high', minUsd: -0.0123, maxUsd: 0.5, paybackTurns: 3 };
  const props = {
    comparison,
    history: [1000, 5000],
    tiers: ['micro', 'low', 'high'],
    cacheRead: 900,
    inputTokens: 1000,
  };
  const usage = { context: { tokens: 400_000 }, cost: { usd: 18.003 } };
  const folded = unboxed(screen(renderPanel(ELEMENTS, DEFAULTS, view({ tab: 'now', ...props }), usage, quiet)));
  assert.ok(folded.includes('  cache  90% last reply   [ details ]'), folded.join('\n'));
  assert.ok(!folded.some((line) => line.startsWith('Compared tiers') || line.startsWith('INPUT PER REPLY')));
  const { calls, actions: recorded } = recorder();
  const tree = renderPanel(ELEMENTS, DEFAULTS, view({ tab: 'now', usageDetail: true, ...props }), usage, recorded);
  const lines = texts(tree);
  const at = lines.indexOf('Compared tiers        low → high');
  assert.deepEqual(lines.slice(at, at + 3), [
    'Compared tiers        low → high',
    'Next-turn difference  −$0.01 to +$0.50',
    'Payback               3 later turns',
  ]);
  controls(tree)
    .find((c) => c.key === 'usage-detail')
    .onPress();
  assert.deepEqual(calls, [['usageDetail']]);
});

// The wide layout's lines: a pane under 80 columns, or one with no width, puts each classifier on two lines.
const classifierLines = (props, config = { ...DEFAULTS, activityRouting: 'on' }) =>
  unboxed(screen(renderPanel(ELEMENTS, config, view({ tab: 'classifier', ...props }), null, quiet, { columns: 100 })));

// The `count` lines from the Across sessions heading on; none where the heading is absent.
const acrossLines = (lines, count) => {
  const at = lines.findIndex((line) => line.startsWith('ACROSS SESSIONS'));
  return at < 0 ? [] : lines.slice(at, at + count);
};

test('the Classifier tab shows the counts across sessions that the store holds', () => {
  const moved = (moves, escalated, overridden, interrupted) => ({
    ...METRICS,
    afterDown: { moves, escalated, overridden, interrupted },
  });
  const few = [
    'ACROSS SESSIONS · 3 turns since the last reset',
    'Label fits tools   ███████░░░  67%  2 of 3 · too few to judge',
    BACK_UP_LINE,
    'Misses             debug → talk ×1',
  ];
  const outcomes = 'Cheaper → back up  █░░░░░░░░░   8%  3 of 40 cheaper moves · 2 by you · 1 interrupted';
  const none = 'Cheaper → back up  ░░░░░░░░░░   0%  0 of 12 cheaper moves';
  const shown = {};
  const expected = {};
  for (const [name, activityStore, activityMetrics, lines] of [
    ['counts from earlier sessions', STORE, METRICS, ACROSS_LINES],
    ['nothing recorded', null, null, []],
    ['a corrupted store', 'garbage', null, []],
    ['few labelled turns', { ...STORE, confusion: { debug: { code: 2, talk: 1 } } }, METRICS, few],
    [
      'labelled turns that name no activity',
      { ...STORE, confusion: { uncertain: { talk: 1 } } },
      METRICS,
      ['ACROSS SESSIONS · 1 turn since the last reset', BACK_UP_LINE],
    ],
    ['the retired shadow readout', { ...STORE, shadow: { differs: 6, turns: 18 } }, METRICS, ACROSS_LINES],
    ['cheaper moves alone', null, moved(40, 1, 2, 1), ['ACROSS SESSIONS', outcomes]],
    ['a share of nothing', STORE, moved(12, 0, 0, 0), [...ACROSS_LINES.slice(0, 2), none, ACROSS_LINES[3]]],
    ['no cheaper move', STORE, null, [...ACROSS_LINES.slice(0, 2), ACROSS_LINES[3]]],
  ]) {
    shown[name] = acrossLines(classifierLines({ activityStore, activityMetrics }), lines.length || 1);
    expected[name] = lines;
  }
  assert.deepEqual(shown, expected);
});

// A store of `total` labelled turns, `matched` of which fit their tools.
const fitStore = (matched, total) => ({ ...STORE, confusion: { code: { code: matched, read: total - matched } } });
// The Across sessions bar that starts with `label`: the colour of its filled cells, and its line.
const verdict = (label, props) => {
  const tree = renderPanel(ELEMENTS, DEFAULTS, view({ tab: 'classifier', ...props }), null, quiet, { columns: 100 });
  const row = find(tree, (n) => n.type === 'Box' && texts(n)[0] === label && texts(n).length > 1).at(-1);
  const [filled] = find(row, (n) => n.type === 'Text' && /^█+$/.test(n.props.children));
  return { color: filled?.props.color ?? null, line: texts(row).join('') };
};

// The last two rows of each table: rounding would carry them over, or under, a bound the share has not reached.
test('the fit and the escalation shares are judged by their bounds, and doubted under ten', () => {
  const shown = {};
  const expected = {};
  const row = (name, label, props, tone, text, doubt) => {
    const { color, line } = verdict(label, props);
    shown[name] = [color, line.includes(text), line.endsWith(' · too few to judge')];
    expected[name] = [toneColor(tone, 'terminal'), true, doubt];
  };
  for (const [matched, total, tone, share, doubt] of [
    [10, 10, 'success', '100%', false],
    [16, 20, 'success', '80%', false],
    [79, 100, 'warning', '79%', false],
    [12, 20, 'warning', '60%', false],
    [59, 100, 'danger', '59%', false],
    [43, 54, 'warning', '79%', false],
    [31, 52, 'danger', '59%', false],
    [9, 9, 'muted', '100%', true],
    [1, 9, 'muted', '11%', true],
  ])
    row(
      `fit ${matched}/${total}`,
      'Label fits tools',
      { activityStore: fitStore(matched, total) },
      tone,
      `${share}  ${matched} of ${total}`,
      doubt,
    );
  for (const [escalated, moves, tone, share, doubt] of [
    [1, 10, 'success', '10%', false],
    [11, 100, 'warning', '11%', false],
    [5, 20, 'warning', '25%', false],
    [26, 100, 'danger', '26%', false],
    [5, 48, 'warning', '11%', false],
    [14, 55, 'danger', '26%', false],
    [9, 9, 'muted', '100%', true],
    [1, 1, 'muted', '100%', true],
  ]) {
    const activityMetrics = { ...METRICS, afterDown: { moves, escalated, overridden: 0, interrupted: 0 } };
    row(
      `back up ${escalated}/${moves}`,
      'Cheaper → back up',
      { activityStore: STORE, activityMetrics },
      tone,
      `${share}  ${escalated} of ${moves} cheaper move`,
      doubt,
    );
  }
  assert.deepEqual(shown, expected);
});

test('a note under its bar breaks between its parts, and inside one only where the part is wider than the pane', () => {
  const activityMetrics = { ...METRICS, afterDown: { moves: 40, escalated: 1, overridden: 2, interrupted: 1 } };
  const props = view({ tab: 'classifier', activityStore: null, activityMetrics });
  const noteAt = (columns) => {
    const lines = screen(renderPanel(ELEMENTS, DEFAULTS, props, null, quiet, { columns }));
    const at = lines.findIndex((line) => line.startsWith('Cheaper → back up'));
    return lines.slice(at + 1).map((line) => line.trim());
  };
  assert.deepEqual(noteAt(56), ['3 of 40 cheaper moves · 2 by you', '1 interrupted']);
  assert.deepEqual(noteAt(44), ['3 of 40 cheaper moves', '2 by you · 1 interrupted']);
  assert.deepEqual(noteAt(36), ['3 of 40 cheaper', 'moves', '2 by you', '1 interrupted']);
});

test('the deadline line compares the active classifier’s wait with its deadline', () => {
  const deadline = (props, config) => classifierLines(props, config).find((line) => line.startsWith('Deadline'));
  assert.equal(deadline({ activityMetrics: METRICS }), 'Deadline    1500 ▾      p95 ≤ 350 ms over 20 turns');
  assert.equal(deadline({ activityMetrics: null }), 'Deadline    1500 ▾      no wait measured yet');
  assert.equal(
    deadline({ activityMetrics: { ...METRICS, latency: { jev: [1, 2, 3] } } }),
    'Deadline    1500 ▾      no wait measured yet',
  );
  const slow = {
    ...DEFAULTS,
    classifiers: { ...DEFAULTS.classifiers, jev: { ...DEFAULTS.classifiers.jev, timeoutMs: 500 } },
  };
  assert.equal(
    deadline({ activityMetrics: null }, { ...slow, classifier: 'ollama' }),
    'Deadline    5000 ▾      p95 3483 ms in its probe',
  );
  assert.equal(
    deadline({ activityMetrics: { ...METRICS, latency: { jev: [0, 0, 0, 3, 15, 1, 1, ...Array(15).fill(0)] } } }, slow),
    'Deadline    500 ▾       p95 ≤ 350 ms over 20 turns',
  );
  const over = { ...METRICS, latency: { jev: [...Array(21).fill(0), 20] } };
  assert.match(deadline({ activityMetrics: over }), /p95 > \d+ ms over 20 turns: slower than the deadline$/);
  // A classifier id that names an Object.prototype member reads no latency rather than the prototype's function.
  const proto = { ...DEFAULTS.classifiers.jev, label: 'Proto', model: 'proto-1' };
  const config = { ...DEFAULTS, classifier: 'toString', classifiers: { toString: proto } };
  assert.equal(deadline({ activityMetrics: METRICS }, config), 'Deadline    1500 ▾      no wait measured yet');
});

test('where the prompt goes names the host the request reaches', () => {
  const at = (endpoint) => {
    const ollama = { ...DEFAULTS.classifiers.ollama, endpoint };
    const config = { ...DEFAULTS, classifier: 'ollama', classifiers: { ...DEFAULTS.classifiers, ollama } };
    return classifierLines({}, config).find((line) => line.startsWith('Sends'));
  };
  assert.equal(at('http://[::1]:11434/api/chat'), 'Sends       prompt + 6 recent turns → this machine');
  assert.equal(at('http://127.0.0.1:11434/api/chat'), 'Sends       prompt + 6 recent turns → this machine');
  assert.equal(at('https://localhost:x@evil.example/api'), 'Sends       prompt + 6 recent turns → evil.example');
  assert.equal(
    at('https://localhost.evil.example/api'),
    'Sends       prompt + 6 recent turns → localhost.evil.example',
  );
});

test('this session’s tool agreement has its own block until there are counts across sessions', () => {
  const stats = (matched, total) => ({
    byActivity: {},
    switches: { tier: 0, activity: 0 },
    agreement: { matched, total },
  });
  const lines = classifierLines({ activityStats: stats(19, 22) });
  const at = lines.indexOf('THIS SESSION');
  assert.equal(lines[at + 1], 'Tool compatibility (not accuracy): 19 of 22 turns (86%)');
  assert.ok(!classifierLines({ activityStats: stats(0, 0) }).includes('THIS SESSION'));
  const across = classifierLines({ activityStats: stats(19, 22), activityStore: STORE });
  assert.ok(!across.includes('THIS SESSION'));
  assert.ok(across.includes('Label fits tools   ████████░░  80%  16 of 20 · this session 86%'), across.join('\n'));
});

const ROUTES_NOW = PLAN_HELD.since;

const fallbackLines = (config, props = {}, columns = 80) => {
  const lines = unboxed(screen(routesTab(config, null, props, quiet, { columns, now: ROUTES_NOW })));
  const at = lines.findIndex((line) => line.startsWith('FALLBACKS'));
  return at < 0 ? [] : lines.slice(at, lines.indexOf('', at));
};

test('the Routes tab offers no control over the chains, and draws none where there is none', () => {
  assert.deepEqual(fallbackLines(DEFAULTS), []);
  assert.equal(fallbackLines(CHAINED)[0], 'FALLBACKS  read-only · router.json → fallbacks');
  const tree = routesTab(CHAINED, null, {}, quiet, { columns: 80, now: ROUTES_NOW });
  assert.ok(!controls(tree).some((c) => /fallback|chain/i.test(`${c.key} ${c.label ?? ''}`)));
});

test('with every target held the status says so, and a held target of another account is marked', () => {
  const zai = { kind: 'balance', error: 'billing_error', since: ROUTES_NOW, until: null, streak: 1 };
  const holds = { accounts: { plan: PLAN_HELD, zai }, models: {} };
  const lines = fallbackLines(CHAINED, { holds });
  assert.match(lines[1] ?? '', /^ {2}opus {6}held · 5h limit · back \d\d:\d\d · every target held$/);
  assert.equal(lines[2], '            1 glm·max ✕   2 sonnet ✕');
});

test('a model key wider than the FALLBACKS column is cut with an ellipsis and keeps a gap before its status', () => {
  const long = 'a-very-long-model-key';
  const config = loadConfig({ userFile: { models: { [long]: GLM, glm: GLM }, fallbacks: { [long]: ['glm@max'] } } });
  const [, row] = fallbackLines(config);
  assert.match(row, /^ {2}a-very-l… ready$/);
});

test('a held model’s cells in the grid get ↷, those that only run the tier’s model do not, and the legend says it', () => {
  const holds = {
    accounts: {},
    models: { 'claude-opus-5-6': { ...PLAN_HELD, kind: 'availability', error: 'overloaded' } },
  };
  const lines = screen(routesTab(CHAINED, null, { holds }, quiet, { columns: 100, now: ROUTES_NOW }));
  const row = lines.find((line) => line.startsWith('every turn')) ?? '';
  assert.deepEqual(
    row.split(/\s{2,}/).filter((cell) => cell.endsWith('↷')),
    ['opus·medium↷', 'opus·xhigh↷'],
  );
  assert.ok(lines.some((line) => line.includes('↷ held out now')));
  const calm = screen(routesTab(CHAINED, null, {}, quiet, { columns: 100, now: ROUTES_NOW }));
  assert.ok(!calm.some((line) => line.includes('↷')));
});
