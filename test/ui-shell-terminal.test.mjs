// The terminal pane's frame: a header that says a warning once, a tab row that fits the pane, the help behind `?`, and
// the way back from two band rows.
import assert from 'node:assert/strict';
import test from 'node:test';

process.env.TZ = 'UTC';

const { renderBand } = await import('../lib/band.mjs');
const { DEFAULTS, TIERS } = await import('../lib/config.mjs');
const { renderPanel } = await import('../lib/panel.mjs');
const { routeDraftOf } = await import('../lib/ui/model/draft.mjs');
const { BAND_STATES, CLAUDE } = await import('./band-states.mjs');
const { ELEMENTS, find, kids, parentOf, quiet, recorder, textOf, texts } = await import('./harness.mjs');
const { NOW } = await import('./usage-fixtures.mjs');
const { KEYS_SET, TABS } = await import('./ui-states.mjs');

const pane = (view, columns, actions = quiet) =>
  renderPanel(ELEMENTS, DEFAULTS, { mode: 'auto', phase: 'routed', ...view }, CLAUDE, actions, { columns, now: NOW });
const headerOf = (tree) => kids(tree)[0];
const tabRowOf = (tree) => kids(tree).find((node) => find(node, (one) => one.props.key === 'tab-now').length);
const buttonsOf = (tree) => find(tree, (node) => node.type === 'Button');
const hasText = (tree, words) => find(tree, (node) => node.type === 'Text' && node.props.children === words).length > 0;

test('on every tab a header over the classifier warning says see below instead of repeating it', () => {
  const wrong = TABS.filter((tab) => {
    const tree = pane({ tab, credentials: {} }, 80);
    return (
      /no API key/.test(textOf(headerOf(tree))) ||
      !hasText(headerOf(tree), 'see below') ||
      textOf(tree).split('no API key, keeping the model').length !== 2
    );
  });
  assert.deepEqual(wrong, []);
});

test('the version in the header never makes the line wider than the pane', () => {
  // As drawn: a Button is its label in `[ ` and ` ]`.
  const drawn = (tree) =>
    kids(headerOf(tree)).reduce(
      (n, node) => n + (node.type === 'Button' ? node.props.label.length + 4 : textOf(node).length),
      0,
    );
  const shown = { credentials: KEYS_SET, adviceMs: 347, pluginVersion: '2.2.0' };
  const wrong = [];
  for (let columns = 40; columns <= 100; columns += 1)
    for (const view of [shown, { ...shown, phase: 'unavailable', error: 'unsupported' }]) {
      const tree = pane(view, columns);
      const has = hasText(headerOf(tree), ' 2.2.0');
      if (has ? drawn(tree) > columns : columns >= 63) wrong.push([columns, view.phase ?? 'routed', drawn(tree)]);
    }
  assert.deepEqual(wrong, []);
});

test('a header without a notice keeps its classifier status', () => {
  for (const [view, status] of [
    [{ credentials: KEYS_SET, adviceMs: 347 }, 'Jev ready · 347 ms'],
    [{ credentials: KEYS_SET, error: 'timeout' }, 'Jev timed out'],
    // Routing off draws no notice, so the header still names the missing key.
    [{ credentials: {}, mode: 'manual', phase: 'manual' }, 'Jev: no API key'],
  ]) {
    const head = headerOf(pane({ tab: 'now', ...view }, 80));
    assert.ok(hasText(head, status), textOf(head));
  }
});

// The tab row's width as the terminal draws it: a Button is its label in `[ ` and ` ]`.
const rowWidth = (row) =>
  kids(row).reduce(
    (n, node) => n + (node.type === 'Button' ? node.props.label.length + 4 : String(node.props.children).length),
    0,
  );
// Unsaved Routes and Policy drafts: both tabs carry a ● mark, the widest row.
const BASE_DRAFT = routeDraftOf(DEFAULTS, {});
const UNSAVED_DRAFT = {
  ...BASE_DRAFT,
  baselineTier: 'micro',
  routes: { ...BASE_DRAFT.routes, micro: { model: 'sonnet', effort: 'high' } },
};
const TAB_ROW_VIEWS = {
  plain: { tab: 'now', credentials: KEYS_SET },
  unsaved: { tab: 'routes', credentials: KEYS_SET, tuning: { horizon: 10 }, routeDraft: UNSAVED_DRAFT },
  unavailable: { tab: 'now', phase: 'unavailable', error: 'bad router.json' },
};

test('the tab row fits and keeps every tab, its hotkey and help, with and without drafts', () => {
  for (const [name, view] of Object.entries(TAB_ROW_VIEWS))
    for (const columns of [60, 70, 80, 120]) {
      const at = `${name} at ${columns}`;
      const tree = pane(view, columns);
      const row = tabRowOf(tree);
      assert.ok(rowWidth(row) <= columns, `${at}: the row is ${rowWidth(row)} wide`);
      // A click lands on one Button: a space keeps neighbours apart.
      const parts = kids(row);
      const touching = parts.filter((node, i) => node.type === 'Button' && parts[i + 1]?.type === 'Button');
      assert.deepEqual(touching, [], `${at}: two Buttons touch`);
      const keyed = Object.fromEntries(buttonsOf(tree).map((node) => [node.props.key, node.props.hotkey]));
      assert.deepEqual(
        TABS.map((id) => keyed[`tab-${id}`]),
        TABS.map((_id, i) => String(i + 1)),
        at,
      );
      const help = buttonsOf(tree).filter((node) => node.props.key === 'help');
      assert.equal(help.length, 1, at);
      // The help Button is on the tab row, or at the header line's end when the row has no room for it.
      assert.ok(parts.includes(help[0]) || kids(headerOf(tree)).at(-1) === help[0], at);
      if (kids(headerOf(tree)).includes(help[0])) assert.ok(textOf(headerOf(tree)).length <= columns, at);
    }
});

test('the classifier warning has Set up, except on the Classifier tab where the Credentials row has the action', () => {
  const owners = (tab) =>
    find(pane({ tab, credentials: {} }, 100), (node) => node.type === 'Button' && node.props.hotkey === 'k').map(
      (node) => [node.props.key, node.props.label],
    );
  assert.deepEqual(owners('now'), [['key', 'Set up']]);
  assert.deepEqual(owners('classifier'), [['key', 'Edit']]);
});

// The terminal's way back from two band rows that needs no band room: a toggle on the Now tab's SESSION line.
const SESSION_VIEWS = {
  routed: { credentials: KEYS_SET },
  empty: { credentials: KEYS_SET, usageSession: null, strip: null },
  off: { mode: 'manual', phase: 'manual', nativeModel: 'claude-opus-5-6' },
  unavailable: { phase: 'unavailable', error: 'bad router.json' },
};

test('the SESSION line toggles the band’s rows in every state and width', () => {
  const wrong = [];
  for (const [name, view] of Object.entries(SESSION_VIEWS))
    for (const bandDetail of [true, false])
      for (const columns of [40, 60, 100, null]) {
        const { actions, calls } = recorder();
        const tree = pane({ tab: 'now', bandDetail, ...view }, columns, actions);
        const toggles = find(tree, (node) => node.props.key === 'band-detail-toggle');
        for (const toggle of toggles) toggle.props.onPress();
        const good =
          toggles.length === 1 &&
          toggles[0].props.label === (bandDetail ? 'band: 1 row' : 'band: 2 rows') &&
          kids(parentOf(tree, toggles[0])).some((node) => node.props.children === 'SESSION') &&
          calls.length === 1 &&
          calls[0][0] === 'toggleDetail';
        if (!good) wrong.push(`${name} detail=${bandDetail} at ${columns}`);
      }
  assert.deepEqual(wrong, []);
});

test('with two band rows the terminal always has a way back to one, at every width', () => {
  const view = { ...BAND_STATES.routed.view, bandDetail: true };
  const noWayBack = [];
  for (let columns = 24; columns <= 160; columns += 1) {
    const back = [
      ...find(
        renderBand(ELEMENTS, DEFAULTS, view, null, { columns, now: NOW }, quiet),
        (node) => node.props.key === 'band-detail',
      ),
      ...find(
        pane({ ...view, tab: 'now', credentials: KEYS_SET }, columns),
        (node) => node.props.key === 'band-detail-toggle',
      ),
    ];
    if (!back.length) noWayBack.push(columns);
  }
  assert.deepEqual(noWayBack, []);
});

// The pane's one line naming the routed cells auto cannot rank, on the terminal and a graphical surface.
const ranked = (engine, aliases) => ({
  ...DEFAULTS,
  routingEngine: engine,
  activityRouting: 'off',
  models: Object.fromEntries(aliases.map((alias) => [alias, { ...DEFAULTS.models.opus, capability: {} }])),
  routes: Object.fromEntries(
    TIERS.map((tier, i) => [tier, { model: aliases[Math.min(i, aliases.length - 1)], effort: 'high' }]),
  ),
});
const warnings = (given, { surface = 'terminal', ...view } = {}) => {
  const shown = { mode: 'auto', phase: 'routed', credentials: { jev: null }, tab: 'now', ...view };
  const tree = renderPanel(ELEMENTS, given, shown, null, quiet, { columns: 88, surface });
  return texts(tree)
    .map((text) => text.trim())
    .filter((text) => text.startsWith('Auto cannot rank'));
};
const LINE = 'Auto cannot rank deepseek@high: set models.<alias>.capability';

test('auto and shadow warn once about unrated routes on every surface; the table engine does not', () => {
  for (const surface of ['terminal', 'desktop']) {
    for (const [engine, expected] of [
      ['auto', [LINE]],
      ['shadow', [LINE]],
      ['table', []],
    ])
      assert.deepEqual(warnings(ranked(engine, ['deepseek']), { surface }), expected, `${surface} ${engine}`);
  }
});

test('no warning when every routed cell is rated, or while routing is off or unavailable', () => {
  const rated = ranked('auto', ['deepseek']);
  rated.models.deepseek = { ...rated.models.deepseek, capability: { high: 2 } };
  assert.deepEqual(warnings(rated), []);
  assert.deepEqual(warnings(ranked('auto', ['deepseek']), { mode: 'manual' }), []);
  assert.deepEqual(warnings(ranked('auto', ['deepseek']), { phase: 'unavailable' }), []);
});

test('under shadow the pane also names the routes the active routing mode moves to', () => {
  const given = { ...ranked('shadow', ['deepseek']), activities: {} };
  given.models.deepseek = { ...given.models.deepseek, capability: { high: 2 } };
  const routingMode = { mode: 'quality', source: 'profile' };
  assert.deepEqual(warnings(given), []);
  assert.deepEqual(warnings(given, { routingMode }), [
    'Auto cannot rank deepseek@xhigh: set models.<alias>.capability',
  ]);
  assert.deepEqual(warnings({ ...given, routingEngine: 'auto' }, { routingMode }), []);
});

test('a long list keeps the cells that fit the docked pane and counts the rest', () => {
  const [line] = warnings(ranked('auto', ['kimi-fast', 'glm-flash', 'deepseek', 'glm-fast']));
  assert.equal(line, 'Auto cannot rank kimi-fast@high, glm-flash@high +2 more: set models.<alias>.capability');
  assert.ok(line.length <= 86);
  const long = 'a-very-long-model-alias-that-alone-overflows-the-pane';
  assert.deepEqual(warnings(ranked('auto', [long, 'other'])), [
    `Auto cannot rank ${long}@high +1 more: set models.<alias>.capability`,
  ]);
});
