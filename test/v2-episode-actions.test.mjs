import assert from 'node:assert/strict';
import test from 'node:test';
import { compareEpisodeActions } from '../experiments/adaptive/episode-actions.mjs';
import { DEFAULTS } from '../lib/config.mjs';
import { routeCacheKey } from '../lib/cost.mjs';

const now = 1_000_000;
const incumbent = { model: 'sonnet', effort: 'high' };
const haiku = { model: 'haiku', effort: 'high' };
const constraints = {
  available: true,
  history: true,
  context: true,
  images: true,
  cash: true,
  capability: true,
  permission: true,
};
const guards = {
  votes: true,
  holdClear: true,
  dwellAllowed: true,
  checkpointVerified: true,
  allowCheckpointException: true,
  applyCheckpointException: false,
  compaction: 'clear',
};
const request = (route, prefix = 100_000) => ({
  route,
  at: now,
  output: { min: 0, max: 0 },
  uncertainPrefix: false,
  facts: {
    contextTokens: 100_000,
    requests: 20,
    models: { [routeCacheKey(DEFAULTS, route)]: { prefixTokens: prefix, lastAt: now, requests: 19 } },
  },
});
const action = (id, kind, route, cost = 0) => ({
  id,
  kind,
  route,
  constraints: { ...constraints },
  cases: ['none', 'return', 're-escalation'].map((reversal) => ({
    id: reversal,
    reversal,
    horizon: 1,
    requests: [request(route)],
    other: { min: cost, max: cost },
  })),
});
const stay = () => action('stay', 'stay', incumbent);
const compare = (actions, options = {}) =>
  compareEpisodeActions(DEFAULTS, { incumbent, guards, reversalRisk: 'possible', actions, ...options });

test('compares explicit episode bounds and reports both dwell choices', () => {
  const actions = [stay(), action('switch', 'switch', haiku)];
  const result = compare(actions, { guards: { ...guards, dwellAllowed: false } });
  assert.equal(result.status, 'keep');
  assert.ok(Math.abs(result.comparisons[0].upperDifference - -0.009) < 1e-10);
  assert.deepEqual([result.normal, result.checkpoint], ['stay', 'switch']);
  assert.equal(
    compare(actions, { guards: { ...guards, dwellAllowed: false, applyCheckpointException: true } }).action,
    'switch',
  );
  assert.equal(
    compare(actions, {
      guards: { ...guards, dwellAllowed: false, checkpointVerified: false, applyCheckpointException: true },
    }).action,
    'stay',
  );
  assert.equal(compare(actions, { guards: { ...guards, compaction: 'near' } }).action, 'stay');
  assert.equal(compare(actions, { guards: { ...guards, compaction: 'unknown' } }).status, 'unknown');
});

test('a possible return or re-escalation can eliminate an apparent saving', () => {
  const change = action('switch', 'switch', haiku);
  change.cases[2].other = { min: 1, max: 1 };
  assert.equal(compare([stay(), change]).action, 'stay');
  const noRiskCase = action('switch', 'switch', haiku);
  noRiskCase.cases.pop();
  assert.equal(compare([stay(), noRiskCase]).status, 'unknown');
});

test('hard constraints, unknown values and ties never authorize a move', () => {
  for (const key of Object.keys(constraints)) {
    const change = action('switch', 'switch', haiku);
    change.constraints[key] = false;
    const result = compare([stay(), change]);
    assert.equal(result.action, 'stay', key);
    assert.equal(result.comparisons[0].reason, 'constraints');
    delete change.constraints[key];
    assert.equal(compare([stay(), change]).status, 'unknown', key);
  }
  const same = action('lower', 'lower', { model: 'sonnet', effort: 'medium' });
  assert.equal(compare([stay(), same]).action, 'stay');
  assert.equal(compare([stay(), action('switch', 'switch', haiku)], { reversalRisk: 'unknown' }).status, 'unknown');
});

test('each explicit case uses next-context, partial prefix and compaction facts', () => {
  const change = action('switch', 'switch', haiku);
  const first = change.cases[0].requests[0];
  first.facts.contextTokens = 200_000;
  first.facts.models[routeCacheKey(DEFAULTS, haiku)].prefixTokens = 10_000;
  assert.equal(compare([stay(), change]).action, 'stay');
  first.uncertainPrefix = undefined;
  const result = compare([stay(), change]);
  assert.equal(result.comparisons[0].status, 'unknown');
  assert.equal(result.status, 'unknown');
});

test('classifies effort and return actions without assuming effort changes output prices', () => {
  const low = { model: 'sonnet', effort: 'medium' };
  const high = { model: 'sonnet', effort: 'xhigh' };
  const result = compare([
    action('stay', 'stay', incumbent, 1),
    action('lower', 'lower', low),
    action('raise', 'raise', high, 1),
    action('return', 'return', haiku, 0.5),
  ]);
  assert.equal(result.action, 'lower'); // return does not beat the feasible lower-effort action
  assert.equal(result.comparisons.find((x) => x.id === 'return').status, 'not-favorable');
  assert.equal(compare([stay(), action('bad', 'raise', low)]).status, 'unknown');
});

test('votes, holds and explicit checkpoint exception gate every optional action', () => {
  const actions = [stay(), action('switch', 'switch', haiku)];
  for (const key of ['votes', 'holdClear']) {
    const result = compare(actions, { guards: { ...guards, [key]: false, applyCheckpointException: true } });
    assert.equal(result.action, 'stay', key);
  }
  const result = compare(actions, {
    guards: { ...guards, dwellAllowed: false, allowCheckpointException: false, applyCheckpointException: true },
  });
  assert.equal(result.action, 'stay');
});

test('actual return and re-escalation requests are priced as part of the episode', () => {
  const baseline = stay();
  const change = action('switch', 'switch', haiku);
  for (const c of baseline.cases) {
    c.horizon = 3;
    c.requests = [request(incumbent), request(incumbent), request(incumbent)];
  }
  for (const c of change.cases) {
    c.horizon = 3;
    c.requests = [request(haiku), request(haiku), request(haiku)];
  }
  assert.equal(compare([baseline, change]).action, 'switch');
  const returning = request(incumbent, 0);
  returning.uncertainPrefix = true;
  change.cases[2].requests = [request(haiku), returning, request(haiku, 0)];
  assert.equal(compare([baseline, change]).action, 'stay');
});

test('an unknown alternative blocks a winner rather than guessing the cheapest action', () => {
  const unknown = action('return', 'return', { model: 'opus', effort: 'high' });
  unknown.cases[0].other = null;
  const result = compare([stay(), action('switch', 'switch', haiku), unknown]);
  assert.equal(result.status, 'unknown');
  assert.equal(result.action, 'stay');
});

test('episode payback needs 19 later requests when 18 only break even', () => {
  const config = {
    ...DEFAULTS,
    models: {
      ...DEFAULTS.models,
      sonnet: { ...DEFAULTS.models.sonnet, input: 2, cacheRead: 1, output: 1 },
      haiku: { ...DEFAULTS.models.haiku, input: 2, cacheRead: 0.5, output: 1 },
    },
  };
  const calculate = (later) => {
    const base = stay();
    const change = action('switch', 'switch', haiku);
    for (const c of base.cases) {
      c.horizon = later + 1;
      c.requests = Array(later + 1).fill(request(incumbent));
    }
    for (const c of change.cases) {
      const first = request(haiku);
      first.output = { min: 50_000, max: 50_000 }; // cancel the first request's $0.05 saving
      c.horizon = later + 1;
      c.requests = [first, ...Array(later).fill(request(haiku))];
      c.other = { min: 0.9, max: 0.9 }; // $0.60 entry difference and $0.30 return
    }
    return compareEpisodeActions(config, { incumbent, guards, reversalRisk: 'possible', actions: [base, change] });
  };
  assert.equal(calculate(18).action, 'stay');
  assert.equal(calculate(19).action, 'switch');
});
