// The band drawn natively on desktop, VS Code and mobile: one row, a left group that yields and a right group that
// stays, the tier as an Svg meter, and the pin as a Select. The terminal band is pinned by ui-golden.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';

process.env.TZ = 'UTC';

const { renderBand } = await import('../lib/band.mjs');
const { DEFAULTS } = await import('../lib/config.mjs');
const { TIERS } = await import('../lib/config.mjs');
const { renderPanel } = await import('../lib/panel.mjs');
const { tierMeter } = await import('../lib/ui/graphical/meter.mjs');
const { toneColor } = await import('../lib/ui/tokens.mjs');
const { BAND_STATES, CLAUDE, ROUTED } = await import('./band-states.mjs');
const { ELEMENTS, find, goldenText, kids } = await import('./harness.mjs');
const { NOW } = await import('./usage-fixtures.mjs');

const SURFACES = ['desktop', 'mobile'];
const calls = [];
const actions = {
  open: () => calls.push(['open']),
  mode: (mode) => calls.push(['mode', mode]),
  pin: (tier) => calls.push(['pin', tier]),
  unpin: () => calls.push(['unpin']),
  key: () => calls.push(['key']),
  toggleDetail: () => calls.push(['toggleDetail']),
  back: () => calls.push(['back']),
};
const draw = (view, usage = CLAUDE, opts = {}, config = DEFAULTS) =>
  renderBand(ELEMENTS, config, view, usage, { columns: 100, now: NOW, surface: 'desktop', ...opts }, actions);

// Every node with this key; the shared byKey is the first.
const keyed = (tree, key) => find(tree, (n) => n.props.key === key);
// The group holding Router: the band row's right group, found by its key rather than its depth.
const rightGroup = (tree) => find(tree, (n) => kids(n).some((child) => child?.props?.key === 'details'))[0];
const textOf = (node) =>
  typeof node?.props?.children === 'string' ? node.props.children : kids(node).map(textOf).join('');
const everything = (tree) => find(tree, () => true);
// The band's one row: the tree itself, or its first row when a second row follows.
const row = (tree) => (tree.props.flexDirection === 'column' ? kids(tree)[0] : tree);

test('no state has a hover reveal, a hidden box or a hover control', () => {
  for (const [name, { view, usage = null }] of Object.entries(BAND_STATES))
    for (const surface of SURFACES) {
      const tree = draw(view, usage, { surface });
      for (const node of everything(tree)) {
        assert.equal(node.props.hover, undefined, `${name} hover`);
        assert.notEqual(node.props.display, 'none', `${name} display`);
        assert.doesNotMatch(String(node.props.key), /^band-(detail|manual|pin-)/, name);
      }
    }
});

test('the right group ends with the pin Select, a route per tier, then Router, and each answers', () => {
  assert.equal(textOf(draw(ROUTED)).split('Opus 5.6 · xhigh').length, 2, 'the route reads once');
  const [select, router] = kids(rightGroup(draw(ROUTED))).slice(-2);
  assert.deepEqual([router.props.key, router.props.label], ['details', 'Router']);
  const [empty, ...tiers] = select.props.options;
  assert.deepEqual([empty.label, select.props.value], ['Pin to a tier', empty.value]);
  // Named as the Now tab's pins are: the family, a spaced dot, the effort.
  assert.deepEqual(
    tiers.map((o) => [o.value, o.label]),
    TIERS.map((tier, i) => [tier, ['Haiku · medium', 'Haiku · high', 'Opus · medium', 'Opus · xhigh'][i]]),
  );
  router.props.onPress();
  select.props.onSelect('low');
  // A pending pin selects its tier, and the empty option reads No pin and unpins.
  const pending = keyed(draw({ ...ROUTED, pendingPin: 'low' }), 'band-pin')[0];
  assert.deepEqual([pending.props.value, pending.props.options[0].label], ['low', 'No pin']);
  pending.props.onSelect(pending.props.options[0].value);
  assert.deepEqual(calls.splice(0), [['open'], ['pin', 'low'], ['unpin']]);
});

// The spec's state table: the control on the right of each state, with Router last.
const CONTROL = {
  routed: ['band-pin'],
  ready: ['band-pin'],
  choosing: [],
  'pending-pin': ['band-pin'],
  'native-fallback': ['band-pin'],
  'classifier-set-up': ['band-key'],
  'classifier-details': ['band-fix'],
  unavailable: ['band-fix'],
  off: ['band-auto'],
};
test('every state is one row with Router at 30 columns, and draws its control from the spec table before it', () => {
  for (const [name, { view, usage = null }] of Object.entries(BAND_STATES)) {
    const tree = draw({ ...view, bandDetail: false }, usage, { columns: 30 });
    assert.equal(tree.props.flexDirection, 'row', name);
    assert.equal(keyed(tree, 'details')[0]?.props.variant, 'secondary', name);
  }
  for (const [name, controls] of Object.entries(CONTROL))
    for (const surface of SURFACES) {
      const tree = draw({ ...BAND_STATES[name].view, bandDetail: false }, null, { surface });
      const keys = kids(rightGroup(tree))
        .map((n) => n.props.key)
        .filter((k) => k && k !== 'band-unpin');
      assert.deepEqual(keys, [...controls, 'details'], `${name} on ${surface}`);
    }
  // Turn on is a permanent primary Button.
  const [turnOn] = keyed(draw(BAND_STATES.off.view), 'band-auto');
  assert.deepEqual([turnOn.props.label, turnOn.props.variant], ['Turn on', 'primary']);
  turnOn.props.onPress();
  assert.deepEqual(calls.splice(0), [['mode', 'auto']]);
});

// The engine's mobile table always has a Select; an app that did not name it in `draws` is sent an empty Box, and a
// hook cannot tell which. The pending pin's own text and ✕ stay beside the Select there, and wherever none is drawn.
test('a pending pin keeps its ✕ where the Select is not drawn or draws nothing', () => {
  const emptySelect = { ...ELEMENTS, Select: () => ELEMENTS.Box({}) };
  const view = { ...ROUTED, pendingPin: 'low' };
  const at = (elements, props, columns, surface) =>
    renderBand(elements, DEFAULTS, props, CLAUDE, { columns, now: NOW, surface }, actions);
  for (const tree of [
    at(ELEMENTS, view, 100, 'mobile'),
    at(emptySelect, view, 100, 'mobile'),
    at(ELEMENTS, { ...view, error: 'missing-key' }, 100, 'desktop'),
  ]) {
    assert.match(textOf(row(tree)), /next/);
    assert.deepEqual(
      kids(rightGroup(tree))
        .map((n) => n.props.key)
        .slice(-1),
      ['details'],
    );
    keyed(tree, 'band-unpin')[0].props.onPress();
    assert.deepEqual(calls.splice(0), [['unpin']]);
  }
  // At phone width the pin's words give way, never its ✕.
  for (const columns of [60, 40, 30]) {
    const tree = at(emptySelect, view, columns, 'mobile');
    assert.equal(keyed(tree, 'band-unpin').length, 1, `mobile at ${columns}`);
    assert.equal(keyed(tree, 'details').length, 1, `mobile at ${columns}`);
  }
  // Desktop draws the Select, which shows the pin: no second ✕.
  assert.equal(keyed(draw(view), 'band-unpin').length, 0);
});

// The fit keeps room for the pin Select only where one is drawn.
test('the route keeps the Select’s room when no Select is drawn', () => {
  const route = 'y'.repeat(70);
  const config = {
    ...DEFAULTS,
    models: { ...DEFAULTS.models, opus: { ...DEFAULTS.models.opus, id: `claude-${route}-5-5` } },
  };
  const view = { ...BAND_STATES.off.view, nativeModel: `claude-${route}-5-5` };
  const tree = draw(view, CLAUDE, { columns: 100 }, config);
  assert.equal(keyed(tree, 'band-pin').length, 0);
  assert.doesNotMatch(textOf(row(tree)), /…/);
});

test('a long route label is truncated and Router stays', () => {
  const long = 'x'.repeat(90);
  const config = {
    ...DEFAULTS,
    models: { ...DEFAULTS.models, opus: { ...DEFAULTS.models.opus, id: `claude-${long}-5-5` } },
  };
  const tree = draw(
    { ...ROUTED, actualModel: `claude-${long}-5-5`, selectedModel: `claude-${long}-5-5` },
    CLAUDE,
    {},
    config,
  );
  const route = find(row(tree), (n) => n.type === 'Text' && textOf(n).includes('xxxxxxxxxx'))[0];
  assert.ok(route, 'route text drawn');
  assert.equal(route.props.wrap, 'truncate-end');
  assert.equal(keyed(tree, 'details').length, 1);
});

test('the detail row is a second row, never a third', () => {
  const { view, usage } = BAND_STATES.detail;
  const tree = draw(view, usage);
  const rows = kids(tree);
  assert.equal(rows.length, 2);
  assert.equal(row(tree).props.flexDirection, 'row');
  assert.match(textOf(rows[1]), /plan 5h/);
  assert.equal(keyed(draw({ ...view, bandDetail: false }, usage), 'router-band').length, 1);
  const off = BAND_STATES['detail-off'];
  const offRows = kids(draw(off.view, off.usage));
  assert.equal(offRows.length, 2);
  assert.match(textOf(offRows[1]), /plan 5h/);
});

test('no state prints NaN, undefined or a stray question mark', () => {
  const empty = { context: { tokens: Number.NaN }, rateLimits: [], cost: { usd: Number.NaN } };
  for (const [name, { view, usage = null }] of Object.entries(BAND_STATES))
    for (const u of [usage, null, empty]) {
      const text = goldenText(draw({ ...view, contextTokens: Number.NaN, cacheRead: Number.NaN }, u));
      assert.doesNotMatch(text, /NaN|undefined|\?/, name);
    }
});

test('the subagent band is one graphical row with no Router, and a Back button only where the caller can go back', () => {
  const agent = { routedModel: 'claude-haiku-5-5', coreModel: 'claude-opus-5-6', move: 'down', choice: 'router' };
  const controlsOf = (tree) => find(tree, (n) => ['Button', 'Select'].includes(n.type));
  for (const surface of SURFACES) {
    const tree = draw(ROUTED, null, { agentId: 'a1', agent, surface });
    assert.equal(tree.props.key, 'router-band');
    assert.equal(tree.props.flexDirection, 'row');
    assert.deepEqual(controlsOf(tree), []);
    assert.match(textOf(tree), /^agent.*Haiku 5\.5.*from Opus 5\.6/);
    const bare = draw(ROUTED, null, { agentId: 'a1', agent: null, surface });
    assert.match(textOf(bare), /^agent/);
    assert.deepEqual(controlsOf(bare), []);
    const returning = draw(ROUTED, null, { agentId: 'a1', agent, back: true, surface });
    assert.match(textOf(returning), /^agent.*Haiku 5\.5.*from Opus 5\.6/);
    const [back, ...rest] = controlsOf(returning);
    assert.deepEqual([back.props.key, rest.length], ['band-back', 0]);
    back.props.onPress();
    assert.deepEqual(calls.splice(0), [['back']]);
  }
  assert.equal(draw(ROUTED, null, { agentId: 'a1', agent, surface: 'terminal' }).props.key, undefined);
});

test('the running agents are a row of Buttons under the band, shown on both band sizes', () => {
  const record = { routedModel: 'claude-haiku-5-5', coreModel: 'claude-opus-5-6', move: 'down' };
  const agents = [
    { id: 'a1', type: 'Explore', description: 'retry usages', record },
    { id: 'a2', type: 'Plan', description: '', record: { ...record, move: null } },
  ];
  const pressed = [];
  const withActions = { ...actions, viewAgent: (id) => pressed.push(id) };
  for (const surface of SURFACES)
    for (const bandDetail of [false, true]) {
      const tree = renderBand(
        ELEMENTS,
        DEFAULTS,
        { ...ROUTED, bandDetail },
        CLAUDE,
        { columns: 100, now: NOW, surface, agents },
        withActions,
      );
      assert.equal(tree.props.key, 'router-band');
      const buttons = find(tree, (n) => n.type === 'Button' && n.props.key?.startsWith('band-agent-'));
      assert.deepEqual(
        buttons.map((n) => n.props.key),
        ['band-agent-a1', 'band-agent-a2'],
      );
      assert.equal(buttons[0].props.plain, undefined);
      buttons[1].props.onPress();
      assert.match(textOf(tree), /agents 2/);
    }
  assert.deepEqual(pressed, ['a2', 'a2', 'a2', 'a2']);
  const none = draw(ROUTED, CLAUDE, { surface: 'desktop', agents: [] });
  assert.equal(find(none, (n) => n.props.key?.startsWith('band-agent-')).length, 0);
  assert.equal(none.props.flexDirection, 'row');
});

test('the native fallback reads in the warning tone, choosing is a pending meter', () => {
  const fallback = draw(BAND_STATES['native-fallback'].view);
  const warning = toneColor('warning', 'graphical');
  assert.ok(find(fallback, (n) => n.type === 'Text' && /fallback/.test(textOf(n)) && n.props.color === warning).length);
  assert.equal(find(draw(BAND_STATES.choosing.view), (n) => n.type === 'Svg')[0].props.alt, 'Tier: choosing');
  assert.match(textOf(draw(BAND_STATES.choosing.view)), /choosing/);
});

function pane(surface, view = ROUTED, extra = {}) {
  return renderPanel(ELEMENTS, DEFAULTS, { ...view, tab: 'now', ...extra }, CLAUDE, actions, {
    columns: 100,
    now: NOW,
    surface,
  });
}
test('the Now tab offers the session row setting, named for a card on graphical surfaces and by the band’s rows on the terminal', () => {
  for (const surface of SURFACES) {
    const [toggle] = keyed(pane(surface), 'band-detail-toggle');
    assert.equal(toggle.props.label, 'Show session row in band');
    toggle.props.onPress();
    assert.deepEqual(calls.pop(), ['toggleDetail']);
    assert.equal(
      keyed(pane(surface, ROUTED, { bandDetail: true }), 'band-detail-toggle')[0].props.label,
      'Hide session row in band',
    );
  }
  for (const surface of ['terminal', undefined])
    assert.deepEqual(
      keyed(pane(surface), 'band-detail-toggle').map((node) => node.props.label),
      ['band: 2 rows'],
    );
});

test('tierMeter draws four bars, lit to the tier, and names what it shows', () => {
  const lit = tierMeter(ELEMENTS, 'medium', 'lit');
  const fills = [...lit.props.source.matchAll(/<rect [^>]*fill="([^"]+)"/g)];
  assert.deepEqual(
    fills.map((m) => m[1] === toneColor('tier:medium', 'graphical')),
    [true, true, true, false],
  );
  assert.equal(lit.props.alt, 'Tier: medium');
  assert.equal(tierMeter(ELEMENTS, null, 'off').props.alt, 'Tier: off');
  assert.equal(tierMeter(ELEMENTS, null, 'pending').props.alt, 'Tier: choosing');
});
