// The Usage tab on a graphical surface: the period control and its scope, a Summary card with the headline
// figure, a Trend card, a Breakdown table with inline bars and What if, Worth a look, Subagents, About these numbers,
// then Delete history on its own row. The terminal rows are pinned by ui-golden.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';

process.env.TZ = 'UTC';

const { DEFAULTS } = await import('../lib/config.mjs');
const { renderPanel } = await import('../lib/panel.mjs');
const { AGENTS, EARLY, EFFORT_ONLY, LEGACY, LOST, MIXED_BILLING } = await import('./ui-states.mjs');
const { graphicalKit } = await import('../lib/ui/graphical/kit.mjs');
const { kit } = await import('../lib/ui/terminal/kit.mjs');
const { toneColor } = await import('../lib/ui/tokens.mjs');
const { CLAUDE, ROUTED } = await import('./band-states.mjs');
const { byKey, controls, ELEMENTS, find, kids, recorder, texts, unique } = await import('./harness.mjs');
const { at, CACHE_SESSION, NOW, OTHER, reply, SESSION, STORE } = await import('./usage-fixtures.mjs');
const { emptyUsage, recordUsage, replyEntry } = await import('../lib/usage.mjs');

const surface = 'desktop';
const { actions, calls } = recorder();

const VIEW = {
  ...ROUTED,
  tab: 'usage',
  credentials: { jev: null },
  usageSession: SESSION,
  usageStore: STORE,
  subagentSession: AGENTS,
  subagentStore: AGENTS,
};
const draw = (props = {}, { surface = 'desktop', config = DEFAULTS, columns = 100, usage = CLAUDE } = {}) =>
  // Every tree a test draws holds each key and hotkey once.
  unique(renderPanel(ELEMENTS, config, { ...VIEW, ...props }, usage, actions, { columns, now: NOW, surface }));
const terminal = (props = {}, { config = DEFAULTS, columns = 100 } = {}) =>
  renderPanel(ELEMENTS, config, { ...VIEW, ...props }, CLAUDE, actions, { columns, now: NOW });

const isCard = (n) => n.props.borderStyle === 'round';
const titleOf = (n) => texts(kids(n)[0])[0];
const body = (tree) => byKey(tree, 'body');
const cards = (tree) => find(body(tree), isCard);
const card = (tree, title) => cards(tree).find((n) => titleOf(n) === title);
const svgs = (tree) => find(tree, (n) => n.type === 'Svg');

// One reply without a comparison, priced only as observed.
const UNCOMPARED = recordUsage(
  emptyUsage(),
  [
    replyEntry({
      at: NOW,
      mode: 'cost',
      activity: 'code',
      tier: 'low',
      route: 'claude-haiku-5-5@high',
      yours: 'claude-sonnet-5-6',
      reply: null,
      replies: {},
      observedUsd: 0.42,
      usage: { input_tokens: 100, cache_read_input_tokens: 800, cache_creation_input_tokens: 200, output_tokens: 10 },
    }),
  ],
  { now: NOW },
);
// A subagent record from before 1.14.0: undated totals only.
const UNDATED_AGENTS = {
  version: 1,
  since: at(2026, 10, 10),
  routed: {},
  passed: { fork: { agents: 3, requests: 9, pricedRequests: 9, usd: 2 } },
};

// Every state the terminal goldens draw the Usage tab in, and the notes only some periods have.
const STATES = {
  rich: {},
  'open-activity': { usageOpen: 'activity:code' },
  'open-model': { usageOpen: 'model:claude-haiku-5-5', usageGroup: 'model' },
  'open-tier': { usageOpen: 'tier:high', usageGroup: 'tier' },
  'open-subagent': { usageOpen: 'subagent:dev-flow:reviewer', usagePeriod: 'today' },
  'open-pass': { usageOpen: 'subagent-pass:workflow', usagePeriod: 'today' },
  compare: { usageCompare: true },
  'confirm-delete': { confirmDelete: true },
  today: { usagePeriod: 'today' },
  '7d': { usagePeriod: '7d' },
  '30d': { usagePeriod: '30d' },
  month: { usagePeriod: 'month' },
  all: { usagePeriod: 'all' },
  'all-compare': { usagePeriod: 'all', usageCompare: true },
  'other-session': { usagePeriod: '7d', usageStore: OTHER, subagentStore: null },
  empty: { usageSession: null, usageStore: null, subagentSession: null, subagentStore: null },
  off: { mode: 'manual', phase: 'manual', usageSession: null, subagentSession: null },
  unavailable: { phase: 'unavailable', error: 'bad router.json', usageSession: null, subagentSession: null },
  'unpriced-model': { usageSession: null, subagentSession: null, nativeModel: 'claude-unlisted-1' },
  legacy: { usagePeriod: 'all', savingsStore: LEGACY },
  early: { usageSession: EARLY },
  lost: { usageSession: emptyUsage(), usageLive: Array(10).fill(LOST) },
  uncompared: { usageSession: UNCOMPARED, usageCompare: true, nativeModel: 'claude-sonnet-5-6' },
  undated: { usagePeriod: 'all', subagentStore: UNDATED_AGENTS },
  older: { usagePeriod: '7d', subagentStore: UNDATED_AGENTS },
};
const SUBAGENTS_OFF = { ...DEFAULTS, subagentRouting: 'off' };

test(`${surface}: the cards in order, Delete history on its own row, and Cache writes where there are records`, () => {
  const tree = draw({}, { surface });
  const titles = ['Summary', 'Trend', 'Breakdown', 'Worth a look', 'Subagents', 'About these numbers'];
  assert.deepEqual(cards(tree).map(titleOf), titles);
  const last = kids(kids(body(tree))[0]).at(-1);
  assert.equal(byKey(last, 'delete-history').type, 'Button');
  assert.equal(find(last, isCard).length, 0);
  const cached = draw({ usageSession: CACHE_SESSION, usageStore: CACHE_SESSION }, { surface });
  assert.equal(cards(cached).map(titleOf)[3], 'Cache writes');
  const words = texts(card(cached, 'Cache writes'));
  for (const text of ['Return after TTL', '95.0K', '≈$0.36', 'Sonnet 5.6', 'Opus 5.6', '100%'])
    assert.ok(words.includes(text), text);
  assert.ok(words.includes('≈$0.82 above cache reads · ≈$0.70 of it a hit would have saved'), words.join('|'));
});

test(`${surface}: the period control is a row of Buttons, the shown period primary, with its scope under it`, () => {
  const tree = draw({ usagePeriod: '7d' }, { surface });
  const row = find(body(tree), (n) => kids(n).some((c) => c.props?.key === 'period-session'))[0];
  assert.deepEqual(
    kids(row).map((n) => [n.props.key, n.props.label, n.props.variant]),
    ['Session', 'Today', '7d', '30d', 'Month', 'All'].map((label) => [
      `period-${label.toLowerCase()}`,
      label,
      label === '7d' ? 'primary' : 'secondary',
    ]),
  );
  // `p` still steps to the next period; no `p next` words beside the Buttons.
  assert.equal(byKey(tree, 'period-30d').props.hotkey, 'p');
  for (const words of texts(body(tree))) assert.doesNotMatch(words, /\b[pgc] next\b/);
  assert.ok(texts(body(tree)).some((t) => /^All projects · Oct 7 – Oct 13 · each session vs its own model$/.test(t)));
});

test(`${surface}: Summary leads with the period's cost, its saving as a delta, then the parts as rows`, () => {
  const words = texts(card(draw({}, { surface }), 'Summary'));
  for (const one of ['≈$5.80', '−$5.70 (−50%) vs unrouted', 'This session · API estimate', '−$4.92'])
    assert.ok(words.includes(one), `${one} in ${words.join('|')}`);
  for (const label of ['Main · 20 replies', 'Cheaper models', 'Cache rebuilds'])
    assert.ok(words.includes(label), label);
  assert.ok(words.some((t) => /^20 replies · 10 turns · input 22\.0K/.test(t)));
});

test(`${surface}: empty states are one plain sentence each`, () => {
  const empty = draw(STATES.empty, { surface });
  assert.ok(texts(card(empty, 'Summary')).includes('No routed replies this session.'));
  assert.equal(card(empty, 'Breakdown'), undefined);
  assert.equal(card(empty, 'Trend'), undefined);
  const off = draw(STATES.off, { surface });
  assert.ok(texts(card(off, 'Summary')).includes('Routing is off: replies use your model and are not counted.'));
  const unpriced = draw(STATES['unpriced-model'], { surface });
  for (const words of texts(body(unpriced))) assert.doesNotMatch(words, /router\.json/);
  const notRecorded = draw({}, { surface, config: SUBAGENTS_OFF });
  assert.ok(texts(card(notRecorded, 'Subagents')).length > 1);
});

test(`${surface}: the Trend card draws the period’s buckets as an Svg line, and one bucket in words`, () => {
  const trend = card(draw({ usagePeriod: '7d' }, { surface }), 'Trend');
  const [svg] = svgs(trend);
  assert.match(svg.props.alt, /first .*last .*peak/);
  assert.doesNotMatch(svg.props.source, /NaN|var\(|subtle|suggestion/);
  assert.ok(texts(trend).includes('Oct 7') && texts(trend).includes('Oct 13'));
  const one = card(draw({ usageStore: EARLY, usagePeriod: 'all' }, { surface }), 'Trend');
  assert.ok(texts(one).includes('One day so far'));
  assert.deepEqual(svgs(one), []);
});

test(`${surface}: Breakdown is a table with bars; What if adds rows and an open row lists its models`, () => {
  const breakdown = card(draw({}, { surface }), 'Breakdown');
  for (const key of ['group-activity', 'group-model', 'group-tier', 'usage-compare'])
    assert.ok(byKey(breakdown, key), key);
  assert.equal(byKey(breakdown, 'group-activity').props.label, 'By activity');
  assert.equal(byKey(breakdown, 'group-activity').props.variant, 'primary');
  for (const words of ['Replies', 'Cost', 'Vs unrouted', 'Share', '≈$3.80'])
    assert.ok(texts(breakdown).includes(words), words);
  const compared = card(draw({ usageCompare: true }, { surface }), 'Breakdown');
  assert.equal(byKey(compared, 'usage-compare').props.variant, 'primary');
  for (const words of ['What if', 'Routed', 'Opus 5.6 · yours']) assert.ok(texts(compared).includes(words), words);
  const open = card(draw({ usageOpen: 'activity:code' }, { surface }), 'Breakdown');
  assert.equal(byKey(open, 'row-activity:code').props.label, '▾');
  assert.ok(texts(open).includes('Sonnet 5.6 · high'));
  assert.ok(texts(open).some((t) => /^Cheaper −\$1\.32 · stronger \$0\.00/.test(t)));
});

test(`${surface}: Subagents lists each type with its squares, agents and verdict, and opens to its models`, () => {
  const tree = draw({ usagePeriod: 'today', usageOpen: 'subagent:dev-flow:reviewer' }, { surface });
  const agents = card(tree, 'Subagents');
  const words = texts(agents);
  for (const one of ['dev-flow:reviewer', 'Explore', 'Workflow agent', 'Routed', 'Not routed'])
    assert.ok(words.includes(one), one);
  assert.ok(
    words.some((t) => /^Routing [−+]\$\d/.test(t)),
    words.join('|'),
  );
  for (const svg of svgs(agents)) assert.ok(svg.props.alt.trim(), 'squares have an alt');
  assert.ok(svgs(agents).length >= 2);
  assert.ok(words.includes('Haiku 5.5'), 'the open row lists its models');
  for (const one of words) assert.doesNotMatch(one, /vs CC|subagentRouting|router\.json|color:/);
});

test(`${surface}: the notes sit in their own card and Delete history asks before it deletes`, () => {
  const tree = draw({}, { surface });
  assert.deepEqual(texts(card(tree, 'About these numbers')).slice(1), [
    '≈$ = tokens × configured API rates (list/custom)',
    'Not invoices or measured quota savings',
    'Answer quality not measured',
  ]);
  assert.equal(byKey(tree, 'delete-confirm'), undefined);
  // The first press only asks: nothing is deleted before the second.
  calls.length = 0;
  byKey(tree, 'delete-history').props.onPress();
  assert.deepEqual(calls, [['confirmDelete', true]]);
  const asking = draw({ confirmDelete: true }, { surface });
  assert.equal(byKey(asking, 'delete-history'), undefined);
  assert.equal(byKey(asking, 'delete-confirm').props.variant, 'primary');
  assert.ok(byKey(asking, 'delete-keep'));
  const question = find(
    body(asking),
    (n) =>
      n.type === 'Text' && n.props.children === 'Delete the usage, activity and subagent history of every session?',
  )[0];
  assert.equal(question.props.color, toneColor('warning', 'graphical'));
});

test(`${surface}: presses call the same actions with the same arguments as the terminal's`, () => {
  // Cache rebuilds past 15% of the cheaper-model saving point to Policy.
  const costly = recordUsage(SESSION, [reply(at(2026, 10, 13, 14), 'hard')], { now: NOW, switched: 'tier' });
  const heavy = { ...costly, days: structuredClone(costly.days) };
  for (const sums of Object.values(heavy.days['2026-10-13'].cells)) {
    sums[1] += 0.3;
    sums[5] += 0.3;
  }
  const open = { confirmDelete: true, usageOpen: 'activity:code' };
  for (const [props, keys] of [
    [{}, ['period-7d', 'period-session', 'group-model', 'row-activity:code', 'usage-compare', 'row-subagent:Explore']],
    [{}, ['insight-cost', 'delete-history']],
    [open, ['delete-confirm', 'delete-keep', 'row-activity:code']],
    [{ usagePeriod: 'today' }, ['group-tier', 'row-subagent-pass:workflow']],
    [{ usageSession: heavy }, ['insight-switch']],
    [STATES.lost, ['session-policy']],
    [{ ...STATES.lost, tab: 'now' }, ['session-policy']],
  ]) {
    const press = (tree) => {
      calls.length = 0;
      for (const key of keys) byKey(tree, key).props.onPress();
      return [...calls];
    };
    const graphical = press(draw(props, { surface }));
    assert.equal(graphical.length, keys.length, keys.join(' '));
    assert.deepEqual(graphical, press(terminal(props)), keys.join(' '));
  }
});

test(`${surface}: every terminal key is drawn, each once, and no text is NaN, undefined or a stray ?, in any state`, () => {
  const readings = { context: { tokens: Number.NaN }, rateLimits: [], cost: { usd: Number.NaN } };
  const blank = { usageSession: null, usageStore: null, subagentSession: null, subagentStore: null };
  const wrong = [];
  const check = (name, tree, ask) => {
    const keys = controls(body(tree)).map((c) => c.key);
    if (new Set(keys).size !== keys.length) wrong.push(`${name}: repeated keys ${keys}`);
    const shell = new Set(controls(tree).map((c) => c.key));
    for (const control of controls(ask)) if (!shell.has(control.key)) wrong.push(`${name}: no ${control.key}`);
    for (const words of texts(body(tree))) if (/NaN|undefined|^\?$|\$\?/.test(words)) wrong.push(`${name}: ${words}`);
    for (const svg of svgs(tree))
      if (!svg.props.alt.trim() || /NaN|undefined/.test(`${svg.props.source}${svg.props.alt}`))
        wrong.push(`${name}: Svg ${svg.props.alt}`);
  };
  for (const [name, props] of Object.entries(STATES))
    for (const config of [DEFAULTS, SUBAGENTS_OFF, EFFORT_ONLY, MIXED_BILLING])
      check(name, draw(props, { surface, config }), terminal(props, { config }));
  for (const usage of [null, readings])
    for (const usagePeriod of ['session', '7d', 'all']) {
      const tree = draw({ ...blank, usagePeriod }, { surface, usage, columns: 80 });
      check(`blank ${usagePeriod}`, tree, terminal({ ...blank, usagePeriod }));
    }
  assert.deepEqual(wrong, []);
});

test(`${surface}: the notes only some periods have draw in plain words, their controls kept`, () => {
  const words = (props, config = DEFAULTS) => texts(body(draw(props, { surface, config })));
  assert.ok(words({}, MIXED_BILLING).includes('Credits estimate'));
  const effort = draw({ subagentSession: null }, { surface, config: EFFORT_ONLY });
  assert.ok(
    texts(card(effort, 'Summary')).includes(
      'Effort routing on one model: no saving is estimated; cost uses configured API rates.',
    ),
  );
  assert.ok(!texts(card(effort, 'Breakdown')).includes('Vs unrouted'));
  assert.ok(words(STATES.legacy).includes('Includes $41.18 routed before dated records, kept without a breakdown'));
  assert.ok(words(STATES.early).some((t) => /^1 reply so far: one model switch can still move this a lot$/.test(t)));
  const lost = draw(STATES.lost, { surface });
  assert.ok(texts(card(lost, 'Summary')).includes('Switches cost more than they saved'));
  assert.equal(byKey(card(lost, 'Summary'), 'session-policy').props.label, 'Policy');
  const uncompared = card(draw(STATES.uncompared, { surface }), 'Breakdown');
  assert.ok(texts(uncompared).includes('What if unavailable: some replies have no comparable cache history.'));
  assert.ok(!texts(uncompared).some((t) => /No routed replies/.test(t)));
  assert.ok(
    words(STATES.undated).some((t) => /^\+ 3 agents from before 1\.14\.0, not split by model · ≈\$2\.00$/.test(t)),
  );
  assert.ok(words(STATES.older).includes('Agents from before 1.14.0 have no date: All shows them.'));
  // A pass-through's reason sits under its row, whole, not in a narrow column.
  const why = find(
    card(draw({ usagePeriod: 'today' }, { surface }), 'Subagents'),
    (n) => n.props.children === 'The workflow sets it',
  )[0];
  assert.equal(why.props.wrap, 'wrap');
});

test(`${surface}: a narrow pane drops each table's least important columns`, () => {
  const narrow = draw({ usageCompare: true }, { surface, columns: 60 });
  const breakdown = card(narrow, 'Breakdown');
  assert.ok(!texts(breakdown).includes('Replies'));
  assert.ok(!texts(breakdown).includes('Share'));
  assert.ok(texts(breakdown).includes('Cost'));
  assert.ok(!texts(card(narrow, 'Summary')).includes('Unrouted'));
  assert.ok(texts(card(draw({}, { surface, columns: 100 }), 'Summary')).includes('Unrouted'));
  const unbounded = draw({}, { surface, columns: null });
  assert.ok(!texts(card(unbounded, 'Breakdown')).includes('Replies'));
});

test('the trend Svg stays under the size limit with 400 points, and states its first, last and peak', () => {
  const ui = graphicalKit(ELEMENTS);
  const points = Array.from({ length: 400 }, (_, i) => (i % 7) * 1.234567);
  const labels = ['Oct 1', 'Nov 4'];
  const tree = ui.trend({ points, labels, alt: 'Cost by day: first $0, last $1, peak $7', tone: 'accent' });
  const [svg] = svgs(tree);
  assert.ok(svg.props.source.length < 131_072, `${svg.props.source.length}`);
  assert.equal(svg.props.alt, 'Cost by day: first $0, last $1, peak $7');
  // All zero, a NaN or a single point still draws numbers only.
  for (const odd of [[0, 0, 0], [Number.NaN, 2], [3]])
    assert.doesNotMatch(
      svgs(ui.trend({ points: odd, labels, alt: 'x', tone: 'accent' }))[0].props.source,
      /NaN|Infinity/,
    );
  // The terminal draws the same points as one row of blocks, a dot for an empty bucket.
  assert.equal(kit(ELEMENTS).trend({ points: [0, 1, 2], labels, alt: 'x', tone: 'accent' }).props.children, '·▅█');
  // A reading that is not a finite number is an empty bucket, as the Svg draws it.
  assert.equal(
    kit(ELEMENTS).trend({ points: [Number.NaN, 2, Number.POSITIVE_INFINITY], labels, alt: 'x', tone: 'accent' }).props
      .children,
    '·█·',
  );
});

test('a bar figure wider than its column grows the column instead of wrapping', () => {
  const ui = graphicalKit(ELEMENTS);
  for (const figure of ['$0.42', '≈$1234.56']) {
    const meter = ui.meter({ label: 'Main', value: 0.5, tone: 'accent', text: figure });
    const [text] = find(meter, (n) => n.type === 'Text' && n.props.children === figure);
    const column = find(meter, (n) => n.type === 'Box' && kids(n).includes(text))[0];
    assert.equal(column.props.width, undefined, figure);
    assert.ok(column.props.minWidth >= 7, figure);
    assert.equal(column.props.flexShrink, 0, figure);
  }
});
