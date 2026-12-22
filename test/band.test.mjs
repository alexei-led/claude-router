import assert from 'node:assert/strict';
import test from 'node:test';
import { renderBand, switchToast } from '../lib/band.mjs';
import { DEFAULTS } from '../lib/config.mjs';
import { GATEWAY_SETTINGS } from '../lib/display.mjs';
import { bandSegments, fitSegments, lineWidth, SEPARATOR } from '../lib/ui/model/band.mjs';
import { partGlyphs } from '../lib/ui/terminal/band.mjs';
import { toneColor } from '../lib/ui/tokens.mjs';
import { BAND_STATES } from './band-states.mjs';
import { ELEMENTS, quiet } from './harness.mjs';

const ROUTER_BUTTON_COLUMNS = 8;
const SIXTY_COLUMNS = 60 - ROUTER_BUTTON_COLUMNS;
const routes = [
  ['low', 'claude-sonnet-5-6', 'medium'],
  ['medium', 'claude-opus-5-6', 'medium'],
  ['high', 'claude-opus-5-6', 'xhigh'],
];

test('a 60-column band keeps the missing-credential warning and Set up beside the Router button for every classifier and route', () => {
  for (const id of Object.keys(DEFAULTS.classifiers)) {
    const config = { ...DEFAULTS, classifier: id };
    for (const error of ['missing-key', 'missing-account']) {
      for (const [tier, selectedModel, effort] of routes) {
        const view = { mode: 'auto', phase: 'routed', tier, selectedModel, effort, error };
        const parts = fitSegments(bandSegments(config, view, null, quiet), SIXTY_COLUMNS).flatMap((s) => s.parts);
        const label = `${id} ${error} on ${tier}`;
        assert.ok(
          parts.some((p) => p.text?.startsWith(`⚠ ${DEFAULTS.classifiers[id].label}: no `)),
          label,
        );
        assert.ok(
          parts.some((p) => p.button?.key === 'band-key'),
          label,
        );
      }
    }
  }
});

test('the engine shows as a chip only when it is not the table default; the routing mode always does', () => {
  const view = { mode: 'auto', phase: 'routed', tier: 'medium', selectedModel: 'claude-opus-5-6', effort: 'medium' };
  const chips = (config, routingMode = undefined) =>
    bandSegments(config, { ...view, routingMode }, null, quiet)
      .flatMap((s) => s.parts)
      .filter((p) => p.chip)
      .map((p) => p.text);
  assert.deepEqual(chips(DEFAULTS), [' balanced ']);
  assert.deepEqual(chips({ ...DEFAULTS, routingEngine: 'auto' }), [' auto ', ' balanced ']);
  assert.deepEqual(chips({ ...DEFAULTS, routingEngine: 'shadow' }, { mode: 'quality', source: 'profile' }), [
    ' shadow ',
    ' quality ',
  ]);
  assert.deepEqual(chips(DEFAULTS, { mode: 'cost', source: 'session' }), [' cost ']);
});

test('the profile shows as a chip before the engine and mode, and drops before them when the band is narrow', () => {
  const routed = { mode: 'auto', phase: 'routed', tier: 'low', selectedModel: 'claude-sonnet-5-6', effort: 'medium' };
  const ready = { mode: 'auto', phase: 'ready', nativeModel: 'claude-sonnet-5-6' };
  const chips = (config, view, columns = Infinity) =>
    fitSegments(bandSegments(config, view, null, quiet), columns)
      .flatMap((s) => s.parts)
      .filter((p) => p.chip)
      .map((p) => p.text);
  const config = { ...DEFAULTS, routingEngine: 'auto', profileLabel: 'claude-team · model-proxy' };
  for (const view of [routed, ready]) {
    assert.deepEqual(chips({ ...DEFAULTS, routingEngine: 'auto' }, view), [' auto ', ' balanced ']);
    assert.deepEqual(chips(config, view), [' claude-team · model-proxy ', ' auto ', ' balanced ']);
    const full = lineWidth(bandSegments(config, view, null, quiet), SEPARATOR);
    assert.deepEqual(chips(config, view, full - 1), [' auto ', ' balanced ']);
  }
});

test('a wide band shows the warning, the route kept and the reason', () => {
  const config = { ...DEFAULTS, classifier: 'clef-flash' };
  const view = { mode: 'auto', phase: 'routed', tier: 'medium', selectedModel: 'claude-opus-5-6', effort: 'medium' };
  const text = (error) =>
    fitSegments(bandSegments(config, { ...view, error, reason: 'no-advice' }, null, quiet), 112)
      .flatMap((s) => s.parts)
      .map((p) => (p.button ? `[${p.button.label}]` : partGlyphs(p)))
      .join(' ');
  assert.match(text('missing-account'), /⚠ Clef Flash: no account ID \[Set up\].*Opus 5\.6 {2}· medium.*= no advice/);
  assert.match(text('timeout'), /⚠ Clef Flash timed out \[Details\].*Opus 5\.6 {2}· medium.*= no advice/);
});

const line = (segments) =>
  segments
    .flatMap((s) => s.parts)
    .map((p) => (p.button ? `[${p.button.label}]` : partGlyphs(p)))
    .join('');
const plain = (priority, ...texts) => ({ priority, parts: texts.map((text) => ({ text, style: {} })) });

test('an unavailable router keeps the model it runs and Fix first, then says why', () => {
  const view = { mode: 'auto', phase: 'unavailable', nativeModel: 'claude-opus-5-6', nativeEffort: 'xhigh' };
  for (const [error, expected] of [
    ['bad router.json', '✕ Opus 5.6 · xhigh [Fix]routing unavailablebad router.json'],
    [GATEWAY_SETTINGS, '✕ Opus 5.6 · xhigh [Fix]routing unavailablev0.8 gateway settings remain'],
    [null, '✕ Opus 5.6 · xhigh [Fix]routing unavailableunknown error'],
  ])
    assert.equal(line(bandSegments(DEFAULTS, { ...view, error }, null, quiet)), expected);
});

const drawn = (node) => {
  if (node.type === 'Text') return node.props.children;
  if (node.type === 'Button') return node.props.plain ? node.props.label : `[ ${node.props.label} ]`;
  return node.props.children
    .filter((child) => child && child.props.position !== 'absolute')
    .map(drawn)
    .join('');
};
// The hover controls: drawn over the first row, padded to the width they cover.
const hoverOf = (tree) => tree.props.children[0].props.children.find((child) => child?.props.display === 'none');
const shownHover = (tree) => drawn(hoverOf(tree)).trimEnd();
const buttonsOf = (node) =>
  node.type === 'Button'
    ? [node.props]
    : node.type === 'Box'
      ? node.props.children.filter((child) => child && child.props.position !== 'absolute').flatMap(buttonsOf)
      : [];

const modeBands = {
  auto: {
    view: {
      mode: 'auto',
      phase: 'routed',
      tier: 'high',
      selectedModel: 'claude-opus-5-6',
      effort: 'xhigh',
      reason: 'jump',
    },
    reading: '▂▄▆█ Opus 5.6 · xhigh',
    control: { key: 'band-manual', label: 'Turn off', row: 'hover' },
  },
  manual: {
    view: { mode: 'manual', phase: 'manual', nativeModel: 'claude-sonnet-5-6', reason: 'model selected manually' },
    reading: '○ Sonnet 5.6 [ Turn on ]',
    control: { key: 'band-auto', label: 'Turn on', row: 'main' },
  },
};

test('each mode draws one mode control, on one row, and the band fits at 60, 80 and 120 columns', () => {
  for (const [mode, { view, reading, control }] of Object.entries(modeBands)) {
    for (const columns of [60, 80, 120]) {
      const tree = renderBand(ELEMENTS, DEFAULTS, view, null, { columns }, quiet);
      const main = tree.props.children[0];
      const hover = hoverOf(tree);
      const name = `${mode} at ${columns}`;
      assert.ok(drawn(main).length <= columns, `${name}: ${drawn(main)}`);
      assert.ok(hover.props.left + drawn(hover).length <= columns, `${name}: ${drawn(hover)}`);
      assert.ok(drawn(main).startsWith(reading), name);
      if (mode === 'manual') assert.match(drawn(main), /Sonnet 5\.6/, name);
      const modeButtons = (row) => buttonsOf(row).filter((b) => b.key === 'band-auto' || b.key === 'band-manual');
      assert.deepEqual(
        modeButtons(control.row === 'main' ? main : hover).map((b) => [b.key, b.label]),
        [[control.key, control.label]],
        name,
      );
      assert.deepEqual(modeButtons(control.row === 'main' ? hover : main), [], name);
    }
  }
});

// The hover controls take the wider free stretch of the row, and what does not fit there the other; a control that
// fits neither whole is left out, never cut.
test('the hover controls pin low to high by the route each runs, drop the names, then the pins, and keep Turn off', () => {
  const { view } = modeBands.auto;
  for (const [columns, expected] of [
    [180, 'pin [ ▂ Haiku·medium ] [ ▂▄ Haiku·high ] [ ▂▄▆ Opus·medium ] [ ▂▄▆█ Opus·xhigh ]  [ Turn off ]  [ 2 rows ]'],
    [130, 'pin [ ▂ ] [ ▂▄ ] [ ▂▄▆ ] [ ▂▄▆█ ]  [ Turn off ]  [ 2 rows ]'],
    [100, '[ Turn off ]'],
    [60, '[ Turn off ]'],
  ])
    assert.equal(
      shownHover(renderBand(ELEMENTS, DEFAULTS, view, null, { columns }, quiet)),
      expected,
      `${columns} columns`,
    );
});

test('a hover control that fits neither stretch whole is left out, never cut', () => {
  const tree = renderBand(ELEMENTS, DEFAULTS, modeBands.auto.view, null, { columns: 100 }, quiet);
  const overlays = tree.props.children[0].props.children.filter((child) => child?.props.display === 'none');
  assert.deepEqual(
    overlays.map((overlay) => drawn(overlay).trimEnd()),
    ['[ Turn off ]', '[ 2 rows ]'],
  );
});

test('a narrow two-row band keeps 1 row beside Turn off, the only way back to one row', () => {
  const view = { ...modeBands.auto.view, bandDetail: true };
  for (const [columns, expected] of [
    [130, 'pin [ ▂ ] [ ▂▄ ] [ ▂▄▆ ] [ ▂▄▆█ ]  [ Turn off ]  [ 1 row ]'],
    [75, '[ Turn off ]  [ 1 row ]'],
  ])
    assert.equal(
      shownHover(renderBand(ELEMENTS, DEFAULTS, view, null, { columns }, quiet)),
      expected,
      `${columns} columns`,
    );
  // Under 12 free columns, over the reading or after Router, there is no room for the controls at all.
  assert.equal(hoverOf(renderBand(ELEMENTS, DEFAULTS, view, null, { columns: 40 }, quiet)), undefined);
});

test('a narrow manual band drops the explanation, then cuts the model, and keeps Turn on', () => {
  const { view } = modeBands.manual;
  for (const [columns, expected] of [
    [80, '○ Sonnet 5.6 [ Turn on ]   routing off · /model  [ Router ]'],
    [52, '○ Sonnet 5.6 [ Turn on ]  [ Router ]'],
    [30, '○ Sonnet … [ Turn on ]  Router'],
  ]) {
    const main = renderBand(ELEMENTS, DEFAULTS, view, null, { columns }, quiet).props.children[0];
    assert.equal(drawn(main), expected, `${columns} columns`);
    assert.ok(drawn(main).length <= columns, `${columns} columns`);
    assert.ok(
      buttonsOf(main).some((b) => b.key === 'band-auto'),
      `${columns} columns`,
    );
  }
});

test('a turn being classified shows an accent meter and the classifier deadline', () => {
  const segments = bandSegments(DEFAULTS, { mode: 'auto', phase: 'choosing', tier: 'medium' }, null, quiet);
  assert.equal(line(segments), '▂▄▆█ choosing…Jev ≤ 1.5 s');
  assert.equal(segments[0].parts[0].meter, 'pending');
  const band = renderBand(
    ELEMENTS,
    DEFAULTS,
    { mode: 'auto', phase: 'choosing', tier: 'medium' },
    null,
    { columns: 100 },
    quiet,
  );
  const bars = band.props.children[0].props.children.slice(0, 4);
  assert.ok(bars.every((bar) => bar.props.color && !bar.props.dimColor));
});

test('a narrow band drops the highest priority first, the later one on a tie', () => {
  const segments = [plain(0, 'main'), plain(2, 'two-a'), plain(1, 'one'), plain(2, 'two-b')];
  for (const [columns, expected] of [
    [100, ['main', 'two-a', 'one', 'two-b']],
    [25, ['main', 'two-a', 'one']],
    [17, ['main', 'one']],
    [4, ['main']],
  ])
    assert.deepEqual(
      fitSegments(segments, columns).map((s) => line([s])),
      expected,
      `${columns} columns`,
    );
});

test('a first segment wider than the band is cut with an ellipsis and the rest go', () => {
  const kept = fitSegments([plain(0, '⚠ ', 'Clef Flash: no account ID'), plain(0, 'Set up')], 12);
  assert.deepEqual(
    kept.map((s) => line([s])),
    ['⚠ Clef Flas…'],
  );
});

test('a cut keeps buttons whole and leaves a part too short to cut', () => {
  const segment = {
    priority: 0,
    parts: [
      { text: 'route kept here', style: {} },
      { button: { key: 'b', label: 'Details' } },
      { text: '!', style: {} },
    ],
  };
  assert.equal(line(fitSegments([segment], 20)), 'route k…[Details]!');
});

const activityBand = {
  on: {
    view: {
      mode: 'auto',
      phase: 'routed',
      tier: 'low',
      selectedModel: 'claude-sonnet-5-6',
      effort: 'medium',
      activity: 'code',
      reason: 'upgrade',
      estimate: { threshold: 0.79, upgradeMass: 0.82 },
    },
    label: 'code',
    route: 'Sonnet 5.6 · medium',
    reason: '↑ needs stronger',
  },
};

test('a narrow band drops the activity before the reason and keeps the tier and the route in use', () => {
  for (const [mode, { view, label, route, reason }] of Object.entries(activityBand)) {
    for (const [columns, activity, why] of [
      [120, true, true],
      [58, true, true],
      [52, false, true],
      [44, false, false],
    ]) {
      const config = { ...DEFAULTS, activityRouting: mode };
      const kept = fitSegments(bandSegments(config, view, null, quiet), columns - ROUTER_BUTTON_COLUMNS);
      const parts = kept.flatMap((s) => s.parts);
      const name = `${mode} at ${columns}`;
      assert.ok(line(kept).length <= columns - ROUTER_BUTTON_COLUMNS, name);
      assert.ok(line(kept).startsWith(`▂▄▆█ ${route}${activity ? label : ''}`), name);
      assert.equal(
        parts.some((p) => p.text === reason),
        why,
        name,
      );
      const tag = parts.find((p) => p.text === label);
      assert.equal(Boolean(tag), activity, name);
      if (tag) {
        assert.equal(tag.tone, 'activity', name);
        assert.equal(tag.italic, true, name);
        assert.equal(toneColor(tag.tone, 'terminal'), '#d77757', name);
      }
    }
  }
});

test('an activity move names the activity once, in its reason', () => {
  const { view } = activityBand.on;
  const config = { ...DEFAULTS, activityRouting: 'on' };
  for (const [reason, said] of [
    ['activity-up', '↑ code'],
    ['activity-down', '↓ code'],
  ]) {
    const text = line(fitSegments(bandSegments(config, { ...view, reason }, null, quiet), 120));
    assert.ok(text.startsWith(`▂▄▆█ Sonnet 5.6 · medium${said}`), text);
    assert.equal(text.split('code').length - 1, 1, text);
  }
});

test('routing off by activity shows no activity in the band', () => {
  const config = { ...DEFAULTS, activityRouting: 'off' };
  const parts = bandSegments(config, activityBand.on.view, null, quiet).flatMap((s) => s.parts);
  assert.ok(!parts.some((p) => p.italic));
});

test('activity moves name their activity in the band and the switch toast', () => {
  const config = { ...DEFAULTS, activityRouting: 'on' };
  const routed = { mode: 'auto', phase: 'routed', tier: 'low', selectedModel: 'claude-haiku-5-5', effort: 'high' };
  const reasonOf = (view) =>
    bandSegments(config, { ...routed, ...view }, null, quiet).find((s) => s.priority === 1 && s.parts[0].text)?.parts[0]
      .text;
  const probabilities = { ops: 0.81, code: 0.1 };
  for (const [view, expected] of [
    [{ reason: 'activity-up', activity: 'code' }, '↑ code'],
    [{ reason: 'activity-down', activity: 'ops' }, '↓ ops'],
    [{ reason: 'activity-down', activity: null }, '↓ base'],
    [
      {
        reason: 'activity-pending',
        activity: 'code',
        activityChoice: 'ops',
        activityProbabilities: probabilities,
        phaseChoice: 'execute',
        phaseProbabilities: { execute: 1 },
      },
      '… ops, not worth a switch',
    ],
    [
      { reason: 'activity-pending', activity: 'code', activityChoice: 'ops', activityProbabilities: { ops: 0.4 } },
      '… base, not worth a switch',
    ],
  ])
    assert.equal(reasonOf(view), expected, JSON.stringify(view));
  const sonnet = { model: 'claude-sonnet-5-6', effort: 'medium' };
  const haiku = { model: 'claude-haiku-5-5', effort: 'high' };
  assert.equal(
    switchToast(config, sonnet, { ...haiku, reason: 'activity-down', activity: 'ops' }, null),
    'Model changed: Sonnet 5.6 · medium → Haiku 5.5 · high · ↓ ops',
  );
  assert.equal(
    switchToast(config, haiku, { ...sonnet, reason: 'upgrade', activity: 'code' }, null),
    'Model changed: Haiku 5.5 · high → Sonnet 5.6 · medium · ↑ needs stronger',
  );
});

test('a held switch shows the classifier against its bar without a rounding tie, and the switch cost', () => {
  const held = {
    mode: 'auto',
    phase: 'routed',
    tier: 'low',
    selectedModel: 'claude-haiku-5-5',
    effort: 'high',
    activity: 'review',
    reason: 'activity-pending',
    estimate: { taxUsd: 0.37, threshold: 0.8138, upgradeMass: 0.81 },
  };
  const at = (columns) =>
    fitSegments(bandSegments(DEFAULTS, held, null, quiet), columns)
      .map((s) => line([s]))
      .join(' | ');
  assert.match(at(200), /Jev 81\.0% < 81\.4% \| switch ≈ \$0\.37$/);
  assert.doesNotMatch(at(60), /Jev|≈/);
  const free = { ...held, estimate: { taxUsd: 0, threshold: 0.75, upgradeMass: 0.6 } };
  assert.match(line(bandSegments(DEFAULTS, free, null, quiet)), /Jev 60% < 75%$/);
});

test('in cost, the band says when the mode changed only the effort of the route it shows', () => {
  const view = {
    mode: 'auto',
    phase: 'routed',
    tier: 'high',
    selectedModel: 'claude-opus-5-6',
    effort: 'high',
    activity: 'code',
    reason: 'upgrade',
    routingMode: { mode: 'cost', source: 'profile' },
  };
  assert.match(line(bandSegments(DEFAULTS, view, null, quiet)), / cost {2}effort only/);
  const haiku = { ...view, tier: 'medium', selectedModel: 'claude-haiku-5-5', activity: null };
  assert.doesNotMatch(line(bandSegments(DEFAULTS, haiku, null, quiet)), /effort only/);
  const balanced = { ...view, routingMode: { mode: 'balanced', source: 'default' } };
  assert.match(line(bandSegments(DEFAULTS, balanced, null, quiet)), / balanced $/);
});

test('fitSegments keeps every segment whole when the width is unknown', () => {
  const segments = [
    { priority: 0, parts: [{ text: 'route' }] },
    { priority: 2, parts: [{ text: 'ctx 62%' }] },
  ];
  for (const columns of [null, undefined, Number.POSITIVE_INFINITY, Number.NaN]) {
    assert.deepEqual(fitSegments(segments, columns), segments, String(columns));
  }
});

// Router is a bracketed Button only where the brackets cost nothing: no reading and no hover control the plain label
// leaves room for.
for (const [name, ends] of [
  ['routed-activity-estimate', 'cache 90% last  Router'],
  ['routed-goal', 'ctx ▰▱▱▱▱ 12%  [ Router ]'],
  ['pending-pin', '↑ clearly stronger    balanced   [ Router ]'],
  ['detail', 'ctx ▰▱▱▱▱ 12%  [ Router ]'],
])
  test(`at 100 columns the ${name} band ends with ${ends}`, () => {
    const { view, usage = null } = BAND_STATES[name];
    const main = renderBand(ELEMENTS, DEFAULTS, view, usage, { columns: 100 }, quiet).props.children[0];
    assert.ok(drawn(main).endsWith(ends), drawn(main));
    assert.ok(drawn(main).length <= 100);
  });

const HOLD_NOW = Date.parse('2026-11-19T10:00:00Z');
const heldBand = {
  mode: 'auto',
  phase: 'routed',
  tier: 'high',
  selectedModel: 'glm-5.4[1m]',
  effort: 'max',
  reason: 'model-held',
  fallback: { from: 'opus', step: 1, of: 2 },
  holds: {
    accounts: {
      plan: {
        kind: 'window',
        window: 'five_hour',
        error: 'rate_limit',
        since: HOLD_NOW,
        until: HOLD_NOW + 3_600_000,
        streak: 1,
      },
    },
    models: {},
  },
};
const reasonOf = (view, now = HOLD_NOW) =>
  bandSegments(DEFAULTS, view, null, quiet, now).find((s) => s.priority === 1 && s.parts[0]?.text)?.parts[0]?.text;

test('a model held out names who holds it and until when in the band, the plain reason when nothing says', () => {
  const back = new Date(HOLD_NOW + 3_600_000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  assert.equal(reasonOf(heldBand), `↷ Claude plan 5h limit · back ${back}`);
  assert.equal(reasonOf({ ...heldBand, holds: null }), '! held out');
  assert.equal(reasonOf({ ...heldBand, reason: 'same-tier' }), '= fits');
  assert.equal(reasonOf(heldBand, HOLD_NOW + 3_600_000), '! held out');
});

test('the toast of a switch to a fallback names the holder and its end before the route that runs', () => {
  const opus = { model: 'claude-opus-5-6', effort: 'medium' };
  const glm = { model: 'glm-5.4[1m]', effort: 'max', reason: 'model-held' };
  assert.equal(
    switchToast(DEFAULTS, opus, glm, null, 'Claude plan 5h limit · back 19:00'),
    'Claude plan 5h limit · back 19:00 → GLM 5.4 · max',
  );
  assert.equal(switchToast(DEFAULTS, opus, glm, null), 'Model changed: Opus 5.6 · medium → GLM 5.4 · max · ! held out');
});
