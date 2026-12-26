// The terminal Classifier tab in a narrow pane: two lines per classifier, the status never squeezed to a word per line,
// and the layout the wide pane has when its widest row fits.
import assert from 'node:assert/strict';
import test from 'node:test';

process.env.TZ = 'UTC';

const { DEFAULTS, loadConfig } = await import('../lib/config.mjs');
const { renderPanel } = await import('../lib/panel.mjs');
const { CLAUDE } = await import('./band-states.mjs');
const { ELEMENTS, find, hangs, kids, parentOf, recorder, screen, textOf, texts } = await import('./harness.mjs');
const { NOW } = await import('./usage-fixtures.mjs');

const CLASSIFIER_IDS = Object.keys(DEFAULTS.classifiers);
const ALL_READY = Object.fromEntries(CLASSIFIER_IDS.map((id) => [id, null]));
const MISSING_KEYS = {
  ...ALL_READY,
  openai: 'missing-key',
  'valar-joey': 'missing-key',
  'valar-elephant': 'missing-key',
};
const MISSING = { ...MISSING_KEYS, 'clef-flash': 'missing-key' };

const classifier = (columns, credentials = MISSING, actions = recorder().actions) =>
  renderPanel(ELEMENTS, DEFAULTS, { mode: 'auto', phase: 'routed', tab: 'classifier', credentials }, CLAUDE, actions, {
    columns,
    now: NOW,
  });
// The wide layout draws a row of column titles; the two-line one does not.
const isTwoLine = (tree) => !textOf(tree).includes('prompt goes to');

test('in a narrow pane each classifier is two rows, its status truncated and Set up never shrunk', () => {
  for (const columns of [60, null])
    for (const id of CLASSIFIER_IDS) {
      const at = `${id} at ${columns}`;
      const tree = classifier(columns);
      assert.ok(isTwoLine(tree), at);
      const [name] = find(tree, (node) => node.props.key === `classifier-${id}`);
      const first = parentOf(tree, parentOf(tree, name));
      const block = parentOf(tree, first);
      assert.deepEqual(kids(block).length, 2, at);
      assert.equal(kids(block)[0], first, at);
      const status = kids(first).flatMap((cell) =>
        find(cell, (node) => node.type === 'Text' && node.props.wrap === 'truncate-end'),
      );
      assert.equal(status.length, 1, at);
      assert.match(status[0].props.children, /^(● ready|○ no API (key|token)) *$/);
      // The status cell shrinks, keeping its mark: a long status is cut instead of pushing Set up off the row.
      assert.equal(parentOf(tree, status[0]).props.flexShrink, 1, at);
      const [setUp] = find(first, (node) => node.props.key === `key-${id}`);
      const missing = find(tree, (node) => node.props.key === `key-${id}`).length > 0;
      assert.equal(Boolean(setUp), missing, at);
      if (setUp) assert.equal(setUp.props.flexShrink ?? 0, 0, at);
    }
});

// The classifier rows' Buttons and what each press asks for.
function classifierPresses(columns) {
  const { actions, calls } = recorder();
  const buttons = find(classifier(columns, MISSING, actions), (node) =>
    /^(classifier|key)-/.test(node.props.key ?? ''),
  ).filter((node) => node.type === 'Button');
  for (const node of buttons) node.props.onPress();
  return { keys: buttons.map((node) => [node.props.key, node.props.label]), calls };
}

test('the narrow Classifier tab keeps the wide one’s keys, labels and presses', () => {
  for (const columns of [60, null]) assert.deepEqual(classifierPresses(columns), classifierPresses(100), `${columns}`);
});

test('the Classifier tab keeps single-line rows only where the widest row fits', () => {
  for (const [status, credentials, minimum] of [
    ['a missing token', MISSING, 86],
    ['only missing API keys', MISSING_KEYS, 84],
    ['all classifiers ready', ALL_READY, 67],
  ]) {
    assert.ok(isTwoLine(classifier(minimum - 1, credentials)), status);
    assert.ok(!isTwoLine(classifier(minimum, credentials)), status);
  }
  for (const columns of [86, 88]) {
    const rows = screen(classifier(columns)).filter((line) => /^\[ [◉○] /.test(line));
    assert.ok(rows.length > 0);
    assert.deepEqual(
      screen(classifier(columns)).filter((line) => [...line].length > columns),
      [],
    );
  }
});

// The active classifier's help lines hang under its settings, as Policy's do, in one box from 72 columns.
test('the active classifier’s help hangs in its value column, boxed from 72 columns', () => {
  for (const columns of [60, null])
    for (const words of [
      'past the deadline the turn gets no advice',
      'the bounded active goal and current step also go to the classifier',
    ])
      assert.equal(hangs(classifier(columns), words, 12), 'hangs', `${columns}: ${words}`);
  assert.equal(activeBox(classifier(60)).length, 0);
  for (const columns of [80, 88]) {
    const tree = classifier(columns);
    const boxes = activeBox(tree);
    assert.equal(boxes.length, 1);
    assert.equal(boxes[0].props.borderStyle, 'single');
    assert.deepEqual(texts(boxes[0]).slice(0, 2), ['JEV', ' · active']);
    assert.ok(!find(boxes[0], (node) => /^classifier-/.test(node.props.key ?? '')).length);
    assert.equal(hangs(tree, 'past the deadline the turn gets no advice', 12), 'hangs');
  }
});

// From 72 columns the active classifier's block is one single-line box, its help hanging in its field; the comparison
// rows and the counts across sessions stay outside.
const activeBox = (tree) => find(tree, (node) => node.type === 'Box' && node.props.borderStyle !== undefined);

test('a classifier label wider than its name cell is cut with an ellipsis, not wrapped into the next cell', () => {
  const config = loadConfig({ userFile: { classifiers: { jev: { label: 'A classifier with a long name' } } } });
  const tree = renderPanel(
    ELEMENTS,
    config,
    { mode: 'auto', phase: 'routed', tab: 'classifier', credentials: MISSING },
    CLAUDE,
    recorder().actions,
    { columns: 120, now: NOW },
  );
  const [name] = find(tree, (node) => node.type === 'Button' && node.props.key === 'classifier-jev');
  assert.equal(name.props.label, '◉ A classifier …');
});
