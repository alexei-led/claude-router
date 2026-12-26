// The Now tab on a graphical surface: cards for Current route, Plan usage beside Context when the pane is wide,
// This session and Recent decisions. The terminal rows are pinned by ui-golden.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';

process.env.TZ = 'UTC';

const { DEFAULTS } = await import('../lib/config.mjs');
const { graphicalKit } = await import('../lib/ui/graphical/kit.mjs');
const { graphicalNow } = await import('../lib/ui/graphical/now.mjs');
const { nowOf } = await import('../lib/ui/model/now.mjs');
const { kit } = await import('../lib/ui/terminal/kit.mjs');
const { terminalNow } = await import('../lib/ui/terminal/now.mjs');
const { renderPanel } = await import('../lib/panel.mjs');
const { toneColor } = await import('../lib/ui/tokens.mjs');
const { CLAUDE, ROUTED } = await import('./band-states.mjs');
const { byKey, ELEMENTS, find, kids, recorder, texts, unique } = await import('./harness.mjs');
const { NOW, SESSION, STORE } = await import('./usage-fixtures.mjs');

const surface = 'desktop';
const KEYS_SET = { jev: null, clef: null, 'clef-flash': null, 'clef-omni': null };
const { actions, calls } = recorder();
const RICH = {
  ...ROUTED,
  tab: 'now',
  credentials: KEYS_SET,
  probabilities: { high: 0.88, medium: 0.07, low: 0.03 },
  estimate: { threshold: 0.82, upgradeMass: 0.88, taxUsd: 0.476 },
  inputTokens: 1000,
  cacheRead: 900,
  usageSession: SESSION,
  usageStore: STORE,
  strip: { per: 1, cells: [{ low: 2 }, { medium: 1 }, { high: 1, low: 1 }, { none: 1 }] },
};
const draw = (props = {}, { surface = 'desktop', usage = CLAUDE, columns = 100 } = {}) =>
  // Every tree a test draws holds each key and hotkey once.
  unique(renderPanel(ELEMENTS, DEFAULTS, { ...RICH, ...props }, usage, actions, { columns, now: NOW, surface }));

const card = (tree, title) =>
  find(tree, (n) => n.props.borderStyle === 'round' && texts(kids(n)[0]).includes(title))[0];
const all = (tree) => texts(tree).join('\n');

test(`${surface}: each pin is its tier meter, a Button named by its route and its support; none primary with no pin`, () => {
  const next = card(draw({}, { surface }), 'Current route');
  const tiers = ['micro', 'low', 'medium', 'high'];
  const group = (tier) => find(next, (n) => kids(n).includes(byKey(next, `pin-${tier}`)))[0];
  assert.deepEqual(
    tiers.map((tier) => {
      const pin = byKey(next, `pin-${tier}`);
      const [meter] = find(group(tier), (n) => n.type === 'Svg');
      const support = kids(group(tier)).at(-1);
      return [meter.props.alt, pin.props.label, pin.props.variant, support.type === 'Text' && support.props.children];
    }),
    [
      ['Tier: micro', 'Haiku · medium', 'secondary', false],
      ['Tier: low', 'Haiku · high', 'secondary', '3%'],
      ['Tier: medium', 'Opus · medium', 'secondary', '7%'],
      // The tier that runs now says current before its support, with no dot.
      ['Tier: high', 'Opus · xhigh', 'secondary', 'current · 88%'],
    ],
  );
  const words = texts(next);
  assert.ok(!words.some((t) => /[▂▄▆█●]/.test(t)), words.join(' | '));
  assert.ok(words.indexOf('Pin next turn to a tier') < words.indexOf('Haiku · medium'));
  assert.ok(words.indexOf('Opus · xhigh') < words.indexOf('Other models: /model, with routing off'));
});

test(`${surface}: a pin without a reading draws no percent and no dash`, () => {
  const next = card(draw({ probabilities: null }, { surface }), 'Current route');
  const group = (tier) => find(next, (n) => kids(n).includes(byKey(next, `pin-${tier}`)))[0];
  assert.deepEqual(
    kids(group('low')).map((n) => n.type),
    ['Box', 'Button'],
  );
  assert.equal(kids(group('high')).at(-1).props.children, 'current');
  assert.doesNotMatch(texts(next).join(' '), /—/);
});

test(`${surface}: a 90-character model name keeps its pin group shrinkable and draws without a throw`, () => {
  const name = `Custom ${'Long '.repeat(16)}Model`.slice(0, 90);
  const config = {
    ...DEFAULTS,
    models: { ...DEFAULTS.models, long: { ...DEFAULTS.models.haiku, id: `vendor/${name}`, name } },
    routes: { ...DEFAULTS.routes, low: { model: 'long', effort: 'high' } },
  };
  const tree = unique(renderPanel(ELEMENTS, config, { ...RICH }, CLAUDE, actions, { columns: 60, now: NOW, surface }));
  const next = card(tree, 'Current route');
  const pin = byKey(next, 'pin-low');
  assert.ok(pin.props.label.length > 40, pin.props.label);
  assert.equal(kids(pin)[0].props.wrap, 'truncate-end');
  const group = find(next, (n) => kids(n).includes(pin))[0];
  assert.equal(group.props.flexShrink, 1);
  assert.equal(group.props.minWidth, 0);
});

test(`${surface}: a pending pin is shown on its button, which unpins on a second press, with no extra row`, () => {
  const tree = draw({ pendingPin: 'low' }, { surface });
  const next = card(tree, 'Current route');
  // Only the pending pin is primary; the current tier (high) keeps its word and stays secondary.
  assert.deepEqual(
    ['micro', 'low', 'medium', 'high'].filter((tier) => byKey(next, `pin-${tier}`).props.variant === 'primary'),
    ['low'],
  );
  // The current tier's group still says so beside its secondary Button.
  const high = find(next, (n) => kids(n).includes(byKey(next, 'pin-high')))[0];
  assert.ok(texts(high).some((t) => /^current/.test(t)));
  assert.equal(byKey(tree, 'unpin'), undefined);
  assert.doesNotMatch(all(tree), /⏵|unpin/);
  const plain = card(draw({}, { surface }), 'Current route');
  assert.equal(kids(next).length, kids(plain).length);
  calls.length = 0;
  byKey(next, 'pin-low').props.onPress();
  byKey(next, 'pin-medium').props.onPress();
  assert.deepEqual(calls, [['unpin'], ['pin', 'medium']]);
});

test(`${surface}: the headline is the route with the why line, and a turn without a tier says so`, () => {
  const next = card(draw({ reason: 'upgrade' }, { surface }), 'Current route');
  assert.ok(texts(next).includes('Opus 5.6 · xhigh'));
  assert.match(all(next), /Jev 88% ≥ 82% · switch ≈ \$0\.48/);
  const first = card(draw({ tier: null, reason: null, probabilities: null }, { surface }), 'Current route');
  assert.ok(texts(first).includes('No routed turn yet — the first reply sets the route.'));
  assert.ok(byKey(first, 'pin-high'), 'pins stay without a tier');
});

test(`${surface}: with routing off the card names the model and offers no pins`, () => {
  const next = card(draw({ mode: 'manual', phase: 'manual' }, { surface }), 'Next turn');
  assert.match(all(next), /routing off/i);
  assert.equal(byKey(next, 'pin-high'), undefined);
});

test(`${surface}: plan bars carry their percent beside them, filled in the plan tone over the shared track`, () => {
  const plan = card(draw({}, { surface }), 'Plan usage');
  assert.ok(plan, 'Plan usage card');
  const words = texts(plan);
  assert.ok(words.includes('5h') && words.includes('7d'));
  assert.ok(words.includes('37%') && words.includes('81%'));
  const tracks = find(plan, (n) => n.props.backgroundColor === 'rgba(127,127,127,0.18)');
  assert.equal(tracks.length, 2);
  assert.deepEqual(
    tracks.map((t) => [kids(t)[0].props.width, kids(t)[0].props.backgroundColor]),
    [
      ['37%', toneColor('success', 'graphical')],
      ['81%', toneColor('warning', 'graphical')],
    ],
  );
  const figure = find(plan, (n) => n.props.children === '37%')[0];
  assert.equal(figure.props.tabular, true);
});

test(`${surface}: the session card has its total, its bars and the strip as tier-coloured cells with counts`, () => {
  const tree = draw({}, { surface });
  const session = card(tree, 'This session');
  assert.ok(byKey(session, 'usage-session'));
  const figures = find(card(draw({ subagentsRunning: 2 }, { surface }), 'This session'), (n) => n.props.tabular);
  const even = figures.map((n) => String(n.props.children)).join('|');
  assert.match(even, /● 2 running/, 'digits of one width');
  assert.match(even, /repl(y|ies)/, 'digits of one width');
  assert.ok(byKey(kids(session)[0], 'band-detail-toggle'), 'the band toggle is in the card header');
  const words = texts(session);
  assert.ok(words.some((t) => /^≈\$/.test(t)));
  assert.ok(words.includes('Main'));
  for (const tier of ['low', 'medium', 'high'])
    assert.ok(
      find(session, (n) => n.type === 'Box' && n.props.backgroundColor === toneColor(`tier:${tier}`, 'graphical'))
        .length,
      tier,
    );
  for (const legend of ['Low 3', 'Medium 1', 'High 1', 'not routed 1']) assert.ok(words.includes(legend), legend);
});

test(`${surface}: empty states read as words`, () => {
  const empty = draw(
    { usageSession: null, strip: null, contextTokens: null, inputTokens: 0 },
    { surface, usage: null },
  );
  assert.ok(texts(card(empty, 'This session')).includes('No routed replies yet'));
  assert.ok(texts(card(empty, 'Context')).includes('No reading yet'));
  const nan = {
    usageDetail: true,
    history: [Number.NaN],
    strip: { per: 1, cells: [] },
    probabilities: { low: Number.NaN },
  };
  assert.doesNotMatch(all(draw(nan, { surface, usage: null })), /NaN|undefined|\?/);
});

test(`${surface}: each effort button steps the way its label says`, () => {
  const tree = draw({}, { surface });
  calls.length = 0;
  const labels = ['effort-down', 'effort-up'].map((key) => {
    const { label, onPress } = byKey(tree, key).props;
    onPress();
    return label;
  });
  assert.deepEqual(labels, ['−', '+']);
  assert.deepEqual(calls, [
    ['effort', 'down'],
    ['effort', 'up'],
  ]);
});

test(`${surface}: details in Context still opens the readings, and the old keys answer`, () => {
  const closed = draw({}, { surface });
  const context = card(closed, 'Context');
  assert.ok(byKey(context, 'usage-detail'));
  calls.length = 0;
  byKey(context, 'usage-detail').props.onPress();
  assert.deepEqual(calls, [['usageDetail']]);
  const open = draw(
    {
      usageDetail: true,
      comparison: { incumbent: 'low', candidate: 'high', minUsd: -0.02, maxUsd: 0.03, paybackTurns: 3 },
    },
    { surface },
  );
  assert.ok(texts(open).includes('−$0.02 to +$0.03'));
});

// The Context card keeps the accent fill and plain cache figure until a reading warns: past 60% the fill warns, past
// 80% it is in danger (display.mjs bar()); a cache reuse below 60% warns from 20%.
test(`${surface}: the Context card keeps the accent until the fill or the cache warns`, () => {
  const fill = (contextTokens) => {
    const context = card(draw({ contextTokens, inputTokens: 1000, cacheRead: 900 }, { surface }), 'Context');
    return find(context, (n) => n.type === 'Box' && /%$/.test(String(n.props.width)) && n.props.backgroundColor).map(
      (n) => [n.props.width, n.props.backgroundColor],
    );
  };
  assert.deepEqual(fill(400_000), [['40%', toneColor('accent', 'graphical')]]);
  assert.deepEqual(fill(700_000), [['70%', toneColor('warning', 'graphical')]]);
  assert.deepEqual(fill(850_000), [['85%', toneColor('danger', 'graphical')]]);
  assert.deepEqual(fill(950_000), [['95%', toneColor('danger', 'graphical')]]);
  const figure = (cacheRead, text) => {
    const context = card(draw({ inputTokens: 1000, cacheRead }, { surface }), 'Context');
    return find(context, (n) => n.type === 'Text' && n.props.children === text)[0].props.color;
  };
  assert.equal(figure(900, '90%'), toneColor('primary', 'graphical'));
  assert.equal(figure(100, '10%'), toneColor('primary', 'graphical'));
  assert.equal(figure(300, '30%'), toneColor('warning', 'graphical'));
});

// The input per reply behind Details is a trend chart, not block glyphs in proportional text.
test(`${surface}: the input per reply is a trend with its alt, never glyphs`, () => {
  const context = card(
    draw({ usageDetail: true, history: [12_000, 48_000, 30_000], tiers: ['low', 'high', 'medium'] }, { surface }),
    'Context',
  );
  const [chart] = find(context, (n) => n.type === 'Svg' && n.props.height === 48);
  assert.ok(chart, 'a trend Svg');
  assert.match(chart.props.alt, /12\.0K/);
  assert.match(chart.props.alt, /48\.0K/);
  for (const word of texts(context)) assert.doesNotMatch(word, /[▁▂▃▄▅▆▇█]/, word);
  assert.ok(texts(context).includes('12.0K lowest · 48.0K highest'));
  const none = card(draw({ usageDetail: true, history: [] }, { surface }), 'Context');
  assert.ok(texts(none).includes('No replies yet'));
});

test('the strip splits into whole percents that sum to 100, however many runs it has', () => {
  const cells = Array.from({ length: 60 }, (_, i) => ({ [['low', 'medium', 'high', 'none'][i % 4]]: 1 }));
  const tree = draw({ strip: { per: 1, cells } }, { columns: 100 });
  const session = card(tree, 'This session');
  const row = find(
    session,
    (n) => n.props.flexDirection === 'row' && n.props.height === 1 && !n.props.backgroundColor,
  )[0];
  const widths = kids(row).map((n) => Number(n.props.width.slice(0, -1)));
  assert.equal(widths.length, 60);
  assert.ok(widths.every((w) => Number.isInteger(w) && w > 0));
  assert.equal(
    widths.reduce((a, b) => a + b, 0),
    100,
  );
  assert.doesNotMatch(all(session), /replies per cell/);
});

test('whole percents give every non-empty part at least 1, and a small bar value is never an empty bar', async () => {
  const { wholePercents } = await import('../lib/ui/graphical/charts.mjs');
  const widths = wholePercents([1000, 1, 1, 1]);
  assert.equal(
    widths.reduce((a, b) => a + b, 0),
    100,
  );
  assert.ok(widths.every((w) => w >= 1));
  assert.deepEqual(wholePercents([0, 0]), [0, 0]);
  const tree = draw({ subagentSession: null }, {});
  const session = card(tree, 'This session');
  const fills = find(session, (n) => n.props.backgroundColor === 'rgba(127,127,127,0.18)').map(
    (t) => kids(t)[0].props.width,
  );
  assert.ok(fills.every((w) => w !== '0%'));
  const { graphicalKit } = await import('../lib/ui/graphical/kit.mjs');
  const meter = graphicalKit(ELEMENTS).meter({ label: 'Agents', value: 0.001, tone: 'accent', text: '$0.01' });
  assert.equal(kids(kids(meter)[1])[0].props.width, '1%');
  assert.equal(graphicalKit(ELEMENTS).strip({ per: 1, cells: [] }, { columns: 80, now: 0 }), null);
});

const HELD = {
  holds: {
    accounts: {
      plan: { kind: 'window', window: 'five_hour', error: 'rate_limit', since: NOW, until: NOW + 3600e3, streak: 1 },
    },
    models: {
      'claude-sonnet-5-6': { kind: 'availability', error: 'overloaded', since: NOW, until: NOW + 600e3, streak: 2 },
    },
  },
};

test(`${surface}: a Held out card after Current route lists each hold with its cause, end and covered models`, () => {
  for (const holds of [undefined, { accounts: {}, models: {} }])
    assert.equal(card(draw({ holds }, { surface }), 'Held out'), undefined);
  const tree = draw(HELD, { surface });
  const words = texts(card(tree, 'Held out'));
  for (const line of [
    'Routing skips these until they are back',
    'Claude plan',
    '5h limit · back 17:00',
    'Covers Fable 5.2, Opus 5.6, Sonnet 5.6, Haiku 5.5',
    'Sonnet 5.6',
    'overloaded ×2 · back 16:10',
  ])
    assert.ok(words.includes(line), line);
  assert.ok(words.at(-1)?.startsWith('Fallback chains are set in router.json → fallbacks.'));
  const titles = find(tree, (n) => n.props.borderStyle === 'round').map((n) => texts(kids(n)[0])[0]);
  assert.ok(titles.indexOf('Current route') < titles.indexOf('Held out'));
  assert.ok(titles.indexOf('Held out') < titles.indexOf('Plan usage'));
});

test(`${surface}: Release on a Held out row asks to release that account or model, and no other`, () => {
  calls.length = 0;
  const held = card(draw(HELD, { surface }), 'Held out');
  const buttons = find(held, (n) => n.type === 'Button');
  assert.deepEqual(
    buttons.map((b) => [b.props.key, b.props.label]),
    [
      ['release-account-plan', 'Release'],
      ['release-model-claude-sonnet-5-6', 'Release'],
    ],
  );
  for (const button of buttons) button.props.onPress();
  assert.deepEqual(calls, [
    ['release', 'account', 'plan'],
    ['release', 'model', 'claude-sonnet-5-6'],
  ]);
});

test(`${surface}: the why line names the held model and the chain step`, () => {
  const next = card(
    draw({ ...HELD, reason: 'model-held', fallback: { from: 'opus', step: 1, of: 2 } }, { surface }),
    'Current route',
  );
  assert.ok(texts(next).some((line) => line.startsWith('↷ Opus 5.6 held · fallback 1 of 2')));
});

for (const surface of ['terminal', 'graphical'])
  for (const columns of [40, 60]) {
    test(`${surface} ${columns}: decision evidence and controls`, () => {
      const calls = [];
      const model = nowOf({ config: DEFAULTS, view: ROUTED, usage: CLAUDE, actions: recorder().actions, now: 0 });
      Object.assign(model.next, {
        billing: 'plan',
        explanation: ['Auto target · Sonnet high', 'Dwell met · no fresh check'],
        details: { key: 'route-details', label: 'Hide candidates', hotkey: 'd', press: () => calls.push('details') },
        candidates: ['sonnet@high · 2.5 · plan · target'],
        pendingEffort: 'Opus high · cache shared',
        efforts: [{ key: 'effort-up', label: '+', press: () => calls.push('up') }],
      });
      const tree =
        surface === 'terminal'
          ? terminalNow(kit(ELEMENTS), model, { columns, now: 0 })
          : graphicalNow(graphicalKit(ELEMENTS), model, { columns, now: 0 });
      const root = ELEMENTS.Box({ children: tree });
      const words = texts(root).join(' ');
      for (const word of ['plan', 'Auto target', 'Dwell met', 'sonnet@high', 'Effort', 'cache shared'])
        assert.ok(words.includes(word), word);
      for (const key of ['route-details', 'effort-up']) {
        assert.ok(byKey(root, key));
        byKey(root, key).props.onPress();
      }
      assert.deepEqual(calls, ['details', 'up']);
    });
  }
