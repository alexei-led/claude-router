import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULTS } from '../lib/config.mjs';
import { renderPanel } from '../lib/panel.mjs';
import {
  emptySubagentStore,
  mergeSubagentStores,
  PASS_LABEL,
  PASS_REASONS,
  recordAgent,
  spawnRecord,
} from '../lib/subagents.mjs';
import { recordUsage } from '../lib/usage.mjs';
import { controls, ELEMENTS, recorder, screen } from './harness.mjs';
import { at, CACHE_SESSION, NOW, OTHER, reply, SESSION, STORE } from './usage-fixtures.mjs';

const LEGACY = {
  version: 1,
  since: 1,
  replies: 400,
  routedUsd: 41.18,
  yoursUsd: 52.6,
  cheaperUsd: -14.9,
  strongerUsd: 0,
  switchUsd: 3.48,
};

const view = (props = {}) => ({
  mode: 'auto',
  phase: 'routed',
  credentials: { jev: null },
  tab: 'usage',
  nativeModel: 'claude-opus-5-6',
  nativeEffort: 'xhigh',
  usageSession: SESSION,
  usageStore: STORE,
  savingsStore: LEGACY,
  usagePeriod: 'session',
  ...props,
});
const render = (props = {}, { columns = 100, actions = recorder().actions } = {}) =>
  renderPanel(ELEMENTS, DEFAULTS, view(props), null, actions, { columns, now: NOW });
const lines = (props, options) => screen(render(props, options));
const after = (all, head, count) => all.slice(all.indexOf(head), all.indexOf(head) + count);

test('the period row offers six periods, marks the one shown, and p presses the next one', () => {
  for (const [period, next] of [
    ['session', 'today'],
    ['today', '7d'],
    ['month', 'all'],
    ['all', 'session'],
  ]) {
    const { calls, actions } = recorder();
    const buttons = controls(render({ usagePeriod: period }, { actions })).filter((c) => c.key.startsWith('period-'));
    assert.deepEqual(
      buttons.map((b) => b.label),
      ['Session', 'Today', '7d', '30d', 'Month', 'All'],
    );
    assert.deepEqual(
      buttons.filter((b) => b.variant === 'primary').map((b) => b.key),
      [`period-${period}`],
    );
    assert.deepEqual(
      buttons.filter((b) => b.hotkey).map((b) => [b.key, b.hotkey]),
      [[`period-${next}`, 'p']],
    );
    buttons.find((b) => b.key === `period-${next}`).onPress();
    assert.deepEqual(calls, [['period', next]]);
  }
  assert.equal(lines()[3], '[ Session ] [ Today ] [ 7d ] [ 30d ] [ Month ] [ All ]   p next');
});

test('the scope line says whose replies the period holds and what each is compared with', () => {
  for (const [period, expected] of [
    ['session', 'this session · your model Opus 5.6 · xhigh'],
    ['today', 'all projects · today, Oct 13 · each session vs its own model'],
    ['7d', 'all projects · Oct 7 – Oct 13 · each session vs its own model'],
    ['30d', 'all projects · Sep 14 – Oct 13 · each session vs its own model'],
    ['month', 'all projects · Oct 1 – Oct 13 · each session vs its own model'],
    ['all', 'all projects · since Oct 1 · each session vs its own model'],
  ])
    assert.equal(lines({ usagePeriod: period })[4], expected, period);
});

test('the answer leads, then a cost table whose cents add up: cost − no routing = the difference, and its parts', () => {
  assert.deepEqual(after(lines(), '−$4.70 (−52%) vs unrouted', 12), [
    '−$4.70 (−52%) vs unrouted',
    '',
    '                              cost    vs unrouted    unrouted',
    'main · 20 replies           ≈$4.30         −$4.70      ≈$9.00',
    '  cheaper models                           −$4.92',
    '  cache rebuilds                           +$0.22   4% of the saving',
    '─────────────────────────────────────────────────────────────',
    'session · API estimate      ≈$4.30         −$4.70      ≈$9.00',
    '',
    '  20 replies · 10 turns · input 22.0K · cache hit 73% · output 200',
    '',
    'BY  [ Activity ] [ Model ] [ Tier ]   g next',
  ]);
});

test('on a Claude plan every amount in the cost table is API estimate with ≈, and only the differences go without', () => {
  const usage = { rateLimits: [{ kind: 'five_hour', percentUsed: 40 }], cost: { usd: 4.5 } };
  // Claude Code's own /cost is not shown: the router's total is the only one.
  const all = screen(renderPanel(ELEMENTS, DEFAULTS, view(), usage, recorder().actions, { columns: 100, now: NOW }));
  assert.deepEqual(after(all, 'main · 20 replies           ≈$4.30         −$4.70      ≈$9.00', 6), [
    'main · 20 replies           ≈$4.30         −$4.70      ≈$9.00',
    '  cheaper models                           −$4.92',
    '  cache rebuilds                           +$0.22   4% of the saving',
    '─────────────────────────────────────────────────────────────',
    'session · API estimate      ≈$4.30         −$4.70      ≈$9.00',
    '',
  ]);
});

test('the footer says what $ and ≈ mean and that answer quality is not measured', () => {
  const all = lines();
  const at = all.indexOf('  ≈$ = tokens × configured API rates (list/custom)');
  assert.deepEqual(all.slice(at, at + 3), [
    '  ≈$ = tokens × configured API rates (list/custom)',
    '  not invoices or measured quota savings',
    '  answer quality not measured',
  ]);
});

test('every period counts the running turn’s replies in its answer, ledger and stats alike', () => {
  const live = {
    at: NOW,
    cell: 'balanced|code|low|claude-haiku-5-5@high',
    sums: [1, 0.1, 0.5, -0.4, 0, 0, 100, 0, 1],
    whatIf: {},
    yours: 'claude-opus-5-6',
  };
  for (const usagePeriod of ['session', 'today', 'all']) {
    const before = lines({ usagePeriod });
    const after = lines({ usagePeriod, usageLive: [live] });
    const answer = (shown) => shown.find((line) => line.endsWith(' vs unrouted'));
    const stats = (shown) => shown.find((line) => / replies · \d+ turns/.test(line));
    const cents = (line) => Math.round(Number(line.match(/\$(\d+\.\d\d)/)[1]) * 100);
    assert.equal(cents(answer(after)) - cents(answer(before)), 40, usagePeriod);
    const replies = (line) => Number(line.trim().split(' ')[0]);
    assert.equal(replies(stats(after)) - replies(stats(before)), 1, usagePeriod);
  }
});

test('a period sums every session’s days in it, and All adds the undated totals with a note', () => {
  const week = lines({ usagePeriod: '7d' });
  assert.ok(week.includes('−$4.90 (−52%) vs unrouted'), week.join('\n'));
  assert.ok(week.includes('7 days · API estimate       ≈$4.60         −$4.90      ≈$9.50'));
  const all = lines({ usagePeriod: 'all' });
  assert.deepEqual(after(all, '−$16.52 (−26%) vs unrouted', 10).slice(3), [
    'main · 422 replies         ≈$46.08        −$16.52     ≈$62.60',
    '  cheaper models                          −$20.26',
    '  cache rebuilds                           +$3.74   18% of the saving',
    '─────────────────────────────────────────────────────────────',
    'all · API estimate         ≈$46.08        −$16.52     ≈$62.60',
    'includes $41.18 routed before dated records, kept without a breakdown',
    '',
  ]);
  assert.ok(!lines({ usagePeriod: 'month' }).some((line) => line.includes('before dated records')));
});

test('after /model selects another model, the session still names the model its replies were priced against', () => {
  const all = lines({ nativeModel: 'claude-sonnet-5-6', mode: 'manual' });
  assert.equal(all[4], 'this session · your model Opus 5.6');
  assert.ok(all.includes('−$4.70 (−52%) vs unrouted'));
});

test('a models key that names another model later keeps the history under the model that ran', () => {
  const config = {
    ...DEFAULTS,
    models: { ...DEFAULTS.models, opus: { ...DEFAULTS.models.opus, id: 'claude-fable-5-1' } },
  };
  const all = screen(
    renderPanel(ELEMENTS, config, view({ usageGroup: 'model' }), null, recorder().actions, { columns: 100, now: NOW }),
  );
  assert.ok(
    all.some((line) => line.includes('▸ Opus 5.6')),
    all.join('\n'),
  );
  assert.ok(!all.some((line) => line.includes('Fable')));
});

test('a session whose /model changed names every model its replies were priced against', () => {
  const sonnet = { ...reply(at(2026, 10, 13, 14), 'explore'), yours: 'claude-sonnet-5-6' };
  const changed = recordUsage(SESSION, [sonnet], { now: at(2026, 10, 13, 14) });
  const all = lines({ usageSession: changed });
  assert.equal(all[4], 'this session · each reply vs the model /model selected: Opus 5.6, Sonnet 5.6');
  assert.ok(all.includes('session · API estimate      ≈$4.35         −$5.05      ≈$9.40'));
});

test('without routed replies the tab says why, and below ten replies the answer is marked early', () => {
  for (const [props, expected] of [
    [{ usagePeriod: 'today', usageStore: OTHER }, 'No routed replies today.'],
    [{ usageSession: null }, 'No routed replies this session.'],
    [{ usageSession: null, mode: 'manual' }, 'Routing is off: replies use your model and are not counted.'],
    [
      { usageSession: null, phase: 'unavailable' },
      'Routing is unavailable: replies use your model and are not counted.',
    ],
    [{ usageSession: null, nativeModel: 'claude-mythos-1' }, 'Mythos-1 has no list price in router.json models.'],
  ]) {
    const shown = lines(props);
    assert.equal(shown[shown.indexOf('', 4) + 1], expected, expected);
    assert.ok(!shown.some((line) => line.startsWith('BY ')), expected);
  }
  assert.ok(
    lines({ usagePeriod: '30d', usageStore: OTHER }).includes(
      '−$0.40 (−40%) vs unrouted   2 replies so far: one model switch can still move this a lot',
    ),
  );
});

test('the breakdown groups by activity, model or tier, g presses the next grouping, and a row opens to its parts', () => {
  const { calls, actions } = recorder();
  const tree = render({ usageOpen: 'activity:code' }, { actions });
  const groups = controls(tree).filter((c) => c.key.startsWith('group-'));
  assert.deepEqual(
    groups.map((g) => [g.label, g.variant, g.hotkey ?? null]),
    [
      ['Activity', 'primary', null],
      ['Model', 'secondary', 'g'],
      ['Tier', 'secondary', null],
    ],
  );
  const HEAD = '                         replies      cost    vs unrouted   mostly on';
  assert.deepEqual(after(screen(tree), HEAD, 6), [
    HEAD,
    '  ▾ code                      10    ≈$3.80         −$1.20   Sonnet 5.6 · high',
    '      Opus 5.6 · xhigh         4    ≈$2.00          $0.00',
    '      Sonnet 5.6 · high        6    ≈$1.80         −$1.20',
    '      cheaper −$1.32 · stronger $0.00 · cache rebuilds +$0.12 · input 11.0K · output 100',
    '  ▸ explore                   10    ≈$0.50         −$3.50   Haiku 5.5 · high',
  ]);
  controls(tree)
    .find((c) => c.key === 'row-activity:explore')
    .onPress();
  controls(tree)
    .find((c) => c.key === 'row-activity:code')
    .onPress();
  groups[1].onPress();
  assert.deepEqual(calls, [
    ['usageOpen', 'activity:explore'],
    ['usageOpen', null],
    ['usageGroup', 'model'],
  ]);
  const byModel = lines({ usageGroup: 'model' });
  assert.deepEqual(after(byModel, '                         replies      cost    vs unrouted   share', 4).slice(1), [
    '  ▸ Opus 5.6                   4    ≈$2.00          $0.00   47%',
    '  ▸ Sonnet 5.6                 6    ≈$1.80         −$1.20   42%',
    '  ▸ Haiku 5.5                 10    ≈$0.50         −$3.50   12%',
  ]);
  // By tier the rows run low to high, each named by its meter.
  const narrow = lines({ usageGroup: 'tier' }, { columns: 72 });
  assert.deepEqual(after(narrow, '                         replies      cost    vs unrouted', 4), [
    '                         replies      cost    vs unrouted',
    '  ▸ ▂▄                        10    ≈$0.50         −$3.50',
    '  ▸ ▂▄▆                        6    ≈$1.80         −$1.20',
    '  ▸ ▂▄▆█                       4    ≈$2.00          $0.00',
  ]);
});

test('c switches the trend for What if: the same tokens on each model alone, against yours', () => {
  const { calls, actions } = recorder();
  const trend = render({}, { actions });
  assert.ok(screen(trend).includes('COST BY HOUR █▁▂█  peak ≈$2.00   [ What if ]'), screen(trend).join('\n'));
  const toggle = controls(trend).find((c) => c.key === 'usage-compare');
  assert.equal(toggle.hotkey, 'c');
  toggle.onPress();
  assert.deepEqual(calls, [['usageCompare']]);
  const shown = lines({ usageCompare: true });
  assert.deepEqual(after(shown, 'WHAT IF · the same tokens on one model   [ Trend ]', 6), [
    'WHAT IF · the same tokens on one model   [ Trend ]',
    '  Haiku 5.5             ████                     ≈$1.80     −$7.20',
    '  Routed                ███████████              ≈$4.30',
    '  Sonnet 5.6            █████████████            ≈$5.40     −$3.60',
    '  Opus 5.6 · yours      ██████████████████████   ≈$9.00          —',
    '  same tokens and output on each model alone · answer quality not measured',
  ]);
  assert.ok(!shown.some((line) => line.startsWith('COST BY')));
});

test('what is worth a look links to the tab that changes it, and never names a model to use', () => {
  const { calls, actions } = recorder();
  const tree = render({}, { actions });
  assert.deepEqual(after(screen(tree), 'WORTH A LOOK · from the numbers; answer quality is not measured', 2), [
    'WORTH A LOOK · from the numbers; answer quality is not measured',
    '  code · ▂▄▆█ carried 47% of the cost · mostly Opus 5.6 · xhigh  [ Routes ]',
  ]);
  controls(tree)
    .find((c) => c.key === 'insight-cost')
    .onPress();
  assert.deepEqual(calls, [['openRoute', 'code.high']]);
  // Switch writes past 15% of the saving link to Policy, where the payback horizon is.
  const costly = recordUsage(SESSION, [reply(at(2026, 10, 13, 14), 'hard')], { now: NOW, switched: 'tier' });
  const heavy = { ...costly, days: structuredClone(costly.days) };
  for (const sums of Object.values(heavy.days['2026-10-13'].cells)) {
    sums[1] += 0.3;
    sums[5] += 0.3;
  }
  const switched = render({ usageSession: heavy }, { actions });
  assert.ok(
    screen(switched).includes('  Cache rebuilds used 23% of the cheaper-model saving  [ Policy ]'),
    screen(switched).join('\n'),
  );
  controls(switched)
    .find((c) => c.key === 'insight-switch')
    .onPress();
  assert.deepEqual(calls.at(-1), ['tab', 'policy']);
  assert.ok(!lines({ usageSession: OTHER }).some((line) => line.startsWith('WORTH A LOOK')));
});

test('Delete history and its question sit under the scope, where a short pane still shows them', () => {
  const at = (props, text) => lines(props).findIndex((line) => line.includes(text));
  const scope = at({}, 'this session · ');
  assert.ok(scope > 0);
  assert.equal(at({}, '[ Delete history ]'), scope + 1);
  assert.equal(at({ confirmDelete: true }, '[ Delete ] [ Keep ]'), scope + 1);
  assert.equal(lines().filter((line) => line.includes('Delete history')).length, 1);
});

test('Delete history asks once more before every session’s records go', () => {
  const { calls, actions } = recorder();
  const ask = controls(render({}, { actions })).find((c) => c.key === 'delete-history');
  assert.deepEqual([ask.label, ask.dimColor], ['Delete history', true]);
  ask.onPress();
  const confirm = render({ confirmDelete: true }, { actions });
  assert.ok(
    screen(confirm).includes('Delete the usage, activity and subagent history of every session?  [ Delete ] [ Keep ]'),
  );
  controls(confirm)
    .find((c) => c.key === 'delete-keep')
    .onPress();
  controls(confirm)
    .find((c) => c.key === 'delete-confirm')
    .onPress();
  assert.deepEqual(calls, [['confirmDelete', true], ['confirmDelete', false], ['resetStats']]);
});

// Subagent records for the Usage tab: `[day, type or pass reason, model, core model]` per agent, one flush each.
function agentStore(agents) {
  let store = emptySubagentStore();
  for (const [day, kind, model, core] of agents) {
    const pass = kind.startsWith('pass:') ? kind.slice(5) : null;
    const agent = {
      ...spawnRecord({
        sessionId: 's1',
        spawn: { subagentType: pass ? 'x' : kind },
        pass,
        choice: pass ? null : 'haiku',
        routedModel: model,
        coreModel: core,
        move: model === core || pass ? null : model.includes('opus') ? 'up' : 'down',
      }),
      requests: 2,
      pricedRequests: 2,
      actualUsd: model.includes('opus') ? 0.5 : 0.1,
      otherUsd: pass ? 0 : model === core ? 0.1 : core.includes('opus') ? 0.5 : 0.2,
    };
    store = recordAgent(store, agent, at(2026, 10, day));
  }
  return store;
}
const AGENTS = agentStore([
  [9, 'Explore', 'claude-haiku-5-5', 'claude-opus-5-6'],
  [11, 'Explore', 'claude-haiku-5-5', 'claude-opus-5-6'],
  [13, 'Explore', 'claude-haiku-5-5', 'claude-opus-5-6'],
  [13, 'dev-flow:reviewer', 'claude-opus-5-6', 'claude-sonnet-5-6'],
  [13, 'dev-flow:reviewer', 'claude-sonnet-5-6', 'claude-sonnet-5-6'],
  [13, 'pass:workflow', 'claude-opus-5-6', null],
]);
const agentLines = (period, props = {}, options = {}) => {
  const all = lines({ usagePeriod: period, subagentStore: AGENTS, subagentSession: AGENTS, ...props }, options);
  const from = all.findIndex((line) => line.startsWith('SUBAGENTS'));
  return all.slice(from, all.indexOf('', from + 4) + 1 || undefined);
};

test('the subagent block follows the period, with a strip by model, the verdict and a table by type', () => {
  const today = agentLines('today');
  assert.equal(today[0], 'SUBAGENTS · all projects · today, Oct 13   subagent routing on');
  assert.equal(today[1], '  ■□■□  Haiku 5.5 1 · Sonnet 5.6 1 · Opus 5.6 2');
  assert.equal(today[2], '  4 agents · ■ 2 moved by the router · □ 2 on Claude Code’s pick');
  assert.equal(today[3], '  routing −$0.10 (−13%) vs Claude Code’s picks on 3 routed agents');
  const table = lines({ usagePeriod: 'today', subagentStore: AGENTS });
  assert.ok(table.includes('  ▸ dev-flow:reviewer  □■            2   ≈$0.60   +$0.30 ▲'), table.join('\n'));
  assert.ok(table.includes('  ▸ Explore            ■             1   ≈$0.10   −$0.40 ▼'));
  assert.ok(table.includes('  ▸ workflow agent     □             1   ≈$0.50  the workflow sets it'));
  const week = agentLines('7d');
  assert.equal(week[0], 'SUBAGENTS · all projects · Oct 7 – Oct 13   subagent routing on');
  assert.equal(week[2], '  6 agents · ■ 4 moved by the router · □ 2 on Claude Code’s pick');
  assert.equal(week[4], '  per day ··▃·▃·█  peak 4 on Oct 13');
});

test('an open subagent row splits its agents and cost by model and lists its requests', () => {
  const open = lines({ usagePeriod: 'today', subagentStore: AGENTS, usageOpen: 'subagent:dev-flow:reviewer' });
  const at_ = open.findIndex((line) => line.startsWith('  ▾ dev-flow:reviewer'));
  assert.ok(at_ >= 0, open.join('\n'));
  assert.deepEqual(open.slice(at_ + 1, at_ + 4), [
    '      □ Sonnet 5.6     1 kept            ≈$0.10        —',
    '      ■ Opus 5.6       1 moved up        ≈$0.50   +$0.30 ▲',
    '      2.0 requests per agent · none respawned within 10 min',
  ]);
});

test('a narrow pane drops the cost column and the reasons, and moves the model names under the strip', () => {
  const narrow = agentLines('today', {}, { columns: 40 });
  assert.equal(narrow[1], '  ■□■□');
  assert.equal(narrow[2], '  Haiku 5.5 1 · Sonnet 5.6 1 · Opus 5.6 2');
  assert.deepEqual(narrow.slice(3, 7), [
    '  4 agents · ■ 2 moved by the router',
    '  □ 2 on Claude Code’s pick',
    '  routing −$0.10 (−13%) vs Claude Code’s picks',
    '  on 3 routed agents',
  ]);
  const table = lines({ usagePeriod: 'today', subagentStore: AGENTS }, { columns: 50 });
  assert.ok(table.includes('  ▸ Explore            ■             1   −$0.40 ▼'), table.join('\n'));
  assert.ok(table.includes('  ▸ workflow agent     □             1'));
});

test('records from before 1.14.0 show under All and Session only, and an empty period says where they are', () => {
  const old = {
    version: 1,
    since: 1,
    routed: { on: {} },
    passed: { fork: { agents: 3, requests: 9, pricedRequests: 9, usd: 2 } },
  };
  const store = mergeSubagentStores([old]);
  assert.deepEqual(agentLines('today', { subagentStore: store }).slice(1, 3), [
    '  No subagents today.',
    '  Agents from before 1.14.0 have no date: All shows them.',
  ]);
  assert.deepEqual(agentLines('all', { subagentStore: store }).slice(1, 3), [
    '  No subagents yet.',
    '  + 3 agents from before 1.14.0, not split by model · ≈$2.00',
  ]);
  const off = lines({ usagePeriod: 'today', subagentStore: null }, {});
  assert.ok(off.includes('  No subagents today.'));
});

test('every pass-through reason fits its row unclipped', () => {
  const store = agentStore(PASS_REASONS.map((reason) => [13, `pass:${reason}`, 'claude-opus-5-6', null]));
  const all = lines({ usagePeriod: 'today', subagentStore: store });
  for (const reason of PASS_REASONS)
    assert.ok(
      all.some((line) => line.startsWith(`  ▸ ${PASS_LABEL[reason]} `)),
      `${reason}: ${all.join('\n')}`,
    );
});

test('the cache writes list each cause with its cost, then each model’s read share and hit rate', () => {
  const all = lines({ usageSession: CACHE_SESSION, usageStore: CACHE_SESSION });
  const head = all.findIndex((line) => line.startsWith('CACHE WRITES'));
  assert.ok(head >= 0);
  const block = all.slice(head, head + 14).map((line) => line.trim().replace(/\s+/g, ' '));
  assert.ok(block.includes('return after TTL 1 95.0K ≈$0.36'));
  assert.ok(block.includes('first request on a model 1 90.0K ≈$0.34'));
  assert.ok(block.includes('new context 1 4.0K ≈$0.12'));
  assert.ok(block.some((line) => line.startsWith('≈$0.82 above cache reads · ≈$0.70 of it a hit would have saved')));
  assert.ok(block.some((line) => line.startsWith('Sonnet 5.6 2 ') && line.includes(' 0% ')));
  assert.ok(block.some((line) => line.startsWith('Opus 5.6 1 ') && line.endsWith('100% ≈$0.12')));
});

test('a period whose replies kept no cache record draws no cache writes', () => {
  assert.ok(!lines({}).some((line) => line.includes('CACHE WRITES')));
});
