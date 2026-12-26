// The terminal Policy tab: a field's lines hang in a column beside its label, so a wrapped line stays in that column,
// and every control keeps its press.
import assert from 'node:assert/strict';
import test from 'node:test';

process.env.TZ = 'UTC';

const { DEFAULTS } = await import('../lib/config.mjs');
const { renderPanel } = await import('../lib/panel.mjs');
const { policyOf } = await import('../lib/ui/model/policy.mjs');
const { ELEMENTS, find, hangs, recorder, screen, texts } = await import('./harness.mjs');
const { NOW } = await import('./usage-fixtures.mjs');

const VIEW = {
  mode: 'auto',
  phase: 'routed',
  tab: 'policy',
  credentials: { jev: null, clef: null, 'clef-flash': null, 'clef-omni': null },
  routingMode: { mode: 'cost', source: 'session' },
  configPath: '/fixture/router.json',
};
const LABEL_WIDTH = 13;
const HELP = [
  'each tier runs its route as configured',
  'this session runs cost (session)',
  'when the session’s model is no tier’s model',
  'else a new task runs its tier’s model; a continuation keeps it',
  'no model in router.json bills credits, so this has no effect',
  'needs Jev support of 75%, up to 90% as the switch costs more',
];

const policy = (columns, actions = recorder().actions) =>
  renderPanel(ELEMENTS, DEFAULTS, VIEW, null, actions, { columns, now: NOW });

test('every help line hangs inside its value column at any width', () => {
  const found = {};
  for (const columns of [60, 80, null])
    for (const words of HELP) found[`${columns}: ${words}`] = hangs(policy(columns), words, LABEL_WIDTH);
  assert.deepEqual(found, Object.fromEntries(Object.keys(found).map((key) => [key, 'hangs'])));
});

// From 72 columns the POLICY block through Reset is one single-line box; the file and the subagents line stay outside.
test('the policy controls are Selects, boxed from 72 columns with no line wider than the pane', () => {
  for (const key of ['routing-mode', 'baseline', 'downgradeVotes', 'horizon', 'activityMass', 'cashCapUsd'])
    assert.equal(find(policy(60), (node) => node.props.key === key)[0]?.type, 'Select', key);
  const boxesOf = (tree) => find(tree, (node) => node.type === 'Box' && node.props.borderStyle !== undefined);
  assert.equal(boxesOf(policy(60)).length, 0);
  for (const columns of [80, 88]) {
    const tree = policy(columns);
    const boxes = boxesOf(tree);
    assert.equal(boxes.length, 1);
    assert.equal(boxes[0].props.borderStyle, 'single');
    const words = texts(boxes[0]);
    assert.equal(words[0], 'POLICY');
    assert.ok(find(boxes[0], (node) => node.props.key === 'reset-policy').length);
    assert.ok(!words.includes('FILE'));
    assert.deepEqual(
      screen(tree).filter((line) => [...line].length > columns),
      [],
    );
  }
});

test('the Mode and Start rows carry the labels the Policy model gives them', () => {
  const { mode, baseline } = policyOf({
    config: DEFAULTS,
    view: VIEW,
    actions: recorder().actions,
    now: NOW,
    modelOptions: Object.keys(DEFAULTS.models),
  });
  const lines = screen(policy(80));
  for (const { label } of [mode, baseline])
    assert.ok(
      lines.some((line) => line.includes(`${label} `)),
      label,
    );
});
