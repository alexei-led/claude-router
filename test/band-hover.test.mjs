// The terminal band's hover controls, drawn over its readings instead of on a row of their own: they cover none of the
// band's Buttons, fit the band, and each is drawn once.
import assert from 'node:assert/strict';
import test from 'node:test';

process.env.TZ = 'UTC';

const { renderBand } = await import('../lib/band.mjs');
const { partsWidth, SEPARATOR } = await import('../lib/ui/model/band.mjs');
const { DEFAULTS } = await import('../lib/config.mjs');
const { BAND_STATES, CLAUDE } = await import('./band-states.mjs');
const { ELEMENTS, find, kids, quiet, recorder } = await import('./harness.mjs');
const { NOW } = await import('./usage-fixtures.mjs');

const COLUMNS = [140, 120, 100, 80, 70, 60, 40, null];

const band = (view, usage, columns, actions = quiet) =>
  renderBand(ELEMENTS, DEFAULTS, view, usage ?? null, { columns, now: NOW }, actions);
const elementKids = (node) => kids(node).filter((child) => typeof child === 'object');
// The hover controls: what the band draws over its resting row.
const isHover = (node) => node.props.position === 'absolute';
const hoverOf = (tree) => find(tree, (node) => node.type === 'Box' && isHover(node));
const restingOf = (row) => elementKids(row).filter((node) => !isHover(node));
// An element back as the band's own part, so the band's own `partsWidth` measures it.
const asPart = (node) =>
  node.type === 'Button' ? { button: node.props } : { text: String(node.props.children ?? ''), style: {} };
const buttonsOf = (node) => find(node, (one) => one.type === 'Button');
const labelsOf = (tree) => {
  const [overlay] = hoverOf(tree);
  return overlay ? buttonsOf(overlay).map((node) => node.props.label) : null;
};
// The cells each Button of the resting row spans, and the row's width.
function buttonSpans(row) {
  let col = 0;
  const spans = [];
  for (const node of restingOf(row)) {
    const width = partsWidth([asPart(node)]);
    if (node.type === 'Button') spans.push({ key: node.props.key, from: col, to: col + width });
    col += width;
  }
  return { spans, width: col };
}
const reach = (overlay) => {
  const from = overlay.props.left;
  return { from, to: from + partsWidth(elementKids(overlay).map(asPart)) };
};

test('in every state and width the hover controls cover no Button, fit the band and appear once', () => {
  const wrong = [];
  for (const [name, { view, usage }] of Object.entries(BAND_STATES))
    for (const columns of COLUMNS) {
      const say = (what) => wrong.push(`${name} at ${columns ?? 'no'} columns: ${what}`);
      const tree = band(view, usage, columns);
      const rows = elementKids(tree);
      if (rows.length !== (view.bandDetail ? 2 : 1)) say(`${rows.length} rows`);
      const { spans, width } = buttonSpans(rows[0]);
      if (columns !== null && width > columns) say(`resting row is ${width} wide`);
      const placed = hoverOf(tree).map(reach);
      for (const span of spans)
        if (placed.some((one) => one.from < span.to && one.to > span.from)) say(`${span.key} under a hover control`);
      for (const [i, one] of placed.entries())
        if (placed.slice(i + 1).some((other) => one.to > other.from && other.to > one.from)) say('overlap');
      if (columns !== null && placed.some((one) => one.to > columns)) say('past the band');
      for (const overlay of hoverOf(tree))
        if (find(overlay, (node) => node.type === 'Text' && String(node.props.children).endsWith('…')).length)
          say('a hover control cut short');
      const keys = hoverOf(tree).flatMap((overlay) => buttonsOf(overlay).map((node) => node.props.key));
      if (new Set(keys).size !== keys.length) say(`a hover control drawn twice: ${keys}`);
    }
  assert.deepEqual(wrong, []);
});

test('the hover controls take the wider stretch, clear of the first reading, and press their actions', () => {
  const leftOf = (usage, columns) => hoverOf(band(BAND_STATES.routed.view, usage, columns))[0].props.left;
  // With nothing at the row's end the controls start in the wider stretch.
  assert.deepEqual([leftOf(null, 140), leftOf(null, 60)], [69, 24]);
  for (const name of ['routed', 'routed-goal', 'native-fallback']) {
    const [row] = elementKids(band(BAND_STATES[name].view, CLAUDE, 100));
    const [overlay] = hoverOf(band(BAND_STATES[name].view, CLAUDE, 100));
    assert.ok(overlay.props.left >= partsWidth([asPart(restingOf(row)[0])]) + SEPARATOR.length, name);
    assert.equal(buttonSpans(row).spans.at(-1).to, 100, 'Router stays at the right edge');
  }
  const { actions, calls } = recorder();
  const buttons = hoverOf(band(BAND_STATES.ready.view, null, 200, actions)).flatMap(buttonsOf);
  for (const node of buttons) node.props.onPress();
  assert.deepEqual(
    buttons.map((node) => node.props.key),
    ['band-pin-micro', 'band-pin-low', 'band-pin-medium', 'band-pin-high', 'band-manual', 'band-detail'],
  );
  assert.deepEqual(calls, [
    ['pin', 'micro'],
    ['pin', 'low'],
    ['pin', 'medium'],
    ['pin', 'high'],
    ['mode', 'manual'],
    ['toggleDetail'],
  ]);
});

// Narrowing drops the pins' route names first, then the rows toggle and the pins; Turn off is the last to go.
test('the hover controls narrow by dropping route names, then the pins, keeping 1 row beside Turn off', () => {
  for (const [columns, bandDetail, labels] of [
    [140, false, ['▂ Haiku·medium', '▂▄ Haiku·high', '▂▄▆ Opus·medium', '▂▄▆█ Opus·xhigh', 'Turn off', '2 rows']],
    [100, false, ['▂', '▂▄', '▂▄▆', '▂▄▆█', 'Turn off', '2 rows']],
    [60, false, ['Turn off']],
    // Two rows keep 1 row beside Turn off: the only way back to one row.
    [70, true, ['Turn off', '1 row']],
    [40, false, null],
  ])
    assert.deepEqual(labelsOf(band({ ...BAND_STATES.routed.view, bandDetail }, CLAUDE, columns)), labels, `${columns}`);
});
