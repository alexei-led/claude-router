import assert from 'node:assert/strict';
import test from 'node:test';
import { compareScenarios } from '../experiments/adaptive/effort-scenarios.mjs';
import { generateEpisodeComparison } from '../experiments/adaptive/episode-generator.mjs';
import { DEFAULTS } from '../lib/config.mjs';
import { inputBounds, routeCacheKey } from '../lib/cost.mjs';

const incumbent = { model: 'sonnet', effort: 'high' };
const cheap = { model: 'haiku', effort: 'high' };
const now = 10_000_000;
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
  allowCheckpointException: false,
  applyCheckpointException: false,
  compaction: 'clear',
};
const zero = { min: 0, max: 0 };
function fixture(horizon = 3) {
  const models = {};
  for (const route of [incumbent, cheap])
    models[routeCacheKey(DEFAULTS, route)] = { prefixTokens: 100_000, lastAt: now, requests: 20 };
  return {
    incumbent,
    guards,
    initial: { at: now, requests: 20, models },
    reentry: 'none',
    reversalRisk: 'possible',
    writeEvidence: 'full',
    expiredReturnDelayMs: 3_600_000,
    steps: Array.from({ length: horizon }, (_, i) => ({
      contextTokens: 100_000,
      output: zero,
      delayMs: i ? 1000 : 0,
      compacted: false,
    })),
    actions: [
      { id: 'stay', kind: 'stay', route: incumbent, constraints, other: zero },
      { id: 'switch', kind: 'switch', route: cheap, constraints, other: zero },
    ],
  };
}
const build = (input, config = DEFAULTS) => generateEpisodeComparison(config, input);

test('generates matched warm and expired returns and prices the first miss only once', () => {
  const input = fixture();
  const before = structuredClone(input);
  const result = build(input);
  assert.equal(result.status, 'generated');
  assert.deepEqual(input, before);
  const change = result.actions[1];
  const warm = change.cases.find((x) => x.id === 'return-warm');
  const expired = change.cases.find((x) => x.id === 'return-expired');
  assert.deepEqual(
    warm.requests.map((r) => r.route.model),
    ['haiku', 'sonnet', 'sonnet'],
  );
  const w = warm.requests[1],
    e = expired.requests[1];
  const warmCost = inputBounds(DEFAULTS, incumbent, 100_000, w.facts, w.at).max;
  const coldCost = inputBounds(DEFAULTS, incumbent, 100_000, e.facts, e.at).max;
  assert.ok(coldCost > warmCost);
  assert.deepEqual(expired.other, zero);
  const priced = compareScenarios(DEFAULTS, [{ horizon: 3, stay: result.actions[0].cases[2], change: expired }]);
  const handSum = expired.requests.reduce(
    (sum, row) => sum + inputBounds(DEFAULTS, row.route, row.facts.contextTokens, row.facts, row.at).max,
    0,
  );
  assert.ok(Math.abs(priced.scenarios[0].change.max - handSum) < 1e-10);
  const sonnet = DEFAULTS.models.sonnet;
  const multiplier = Math.max(...Object.values(DEFAULTS.cache.writeMultiplier));
  const independent =
    (100_000 * (DEFAULTS.models.haiku.cacheRead + sonnet.input * multiplier + sonnet.cacheRead)) / 1e6;
  assert.ok(Math.abs(priced.scenarios[0].change.max - independent) < 1e-10);
  assert.equal(result.comparison.action, 'stay');
});

test('effort-specific provider cache keys never borrow another effort prefix', () => {
  const config = { ...DEFAULTS, effortSplitsCache: true };
  const input = fixture();
  input.actions[1] = {
    id: 'lower',
    kind: 'lower',
    route: { model: 'sonnet', effort: 'medium' },
    constraints,
    other: zero,
  };
  const result = build(input, config);
  assert.equal(result.status, 'generated');
  const first = result.actions[1].cases[0].requests[0];
  assert.equal(first.facts.models[routeCacheKey(config, first.route)], undefined);
  assert.ok(inputBounds(config, first.route, 100_000, first.facts, first.at).max > 0.01);
});

test('forced reentry blocks cost selection and unknown reentry does not invent a route', () => {
  assert.deepEqual(build({ ...fixture(), reentry: 'required' }), { status: 'blocked', reason: 'forced-reentry' });
  assert.deepEqual(build({ ...fixture(), reentry: 'unknown' }), { status: 'unknown', reason: 'reentry' });
});

test('explicit compaction clears all reusable prefixes and changes next context', () => {
  const input = fixture();
  input.steps[1] = { ...input.steps[1], compacted: true, contextTokens: 20_000 };
  const result = build(input);
  const step = result.actions[1].cases[1].requests[1];
  assert.deepEqual(step.facts.models, {});
  assert.equal(step.facts.contextTokens, 20_000);
  assert.equal(result.comparison.action, 'stay');
});

test('short and long horizons are bounded and do not invent reversal paths', () => {
  const short = fixture(1);
  assert.equal(build(short).reason, 'input');
  short.reversalRisk = 'none';
  const one = build(short);
  assert.equal(one.actions[0].cases.length, 1);
  assert.equal(one.actions[0].cases[0].requests.length, 1);
  const long = build(fixture(30));
  assert.equal(long.actions[1].cases[3].requests.length, 30);
  assert.equal(build(fixture(65)).status, 'unknown');
});

test('partial prefixes and unknown writes or costs stay conservative', () => {
  const input = fixture();
  input.initial.models[routeCacheKey(DEFAULTS, cheap)].prefixTokens = 10_000;
  const known = build(input);
  const r = known.actions[1].cases[0].requests[0];
  const rates = DEFAULTS.models.haiku;
  const expected =
    (10_000 * rates.cacheRead + 90_000 * rates.input * Math.max(...Object.values(DEFAULTS.cache.writeMultiplier))) /
    1e6;
  assert.ok(Math.abs(inputBounds(DEFAULTS, cheap, 100_000, r.facts, r.at).max - expected) < 1e-9);
  const unknown = build({ ...input, writeEvidence: 'unknown' });
  assert.equal(unknown.actions[1].cases[0].requests[1].uncertainPrefix, true);
  assert.equal(unknown.comparison.action, 'stay');
  input.actions[1].other = null;
  assert.equal(build(input).comparison.status, 'unknown');
  assert.equal(build({ ...input, expiredReturnDelayMs: 1000 }).reason, 'return-delay');
});

test('a cold entry can fail to pay back in one request and repay on a longer episode', () => {
  const short = fixture(1);
  short.reversalRisk = 'none';
  delete short.initial.models[routeCacheKey(DEFAULTS, cheap)];
  const long = fixture(10);
  long.reversalRisk = 'none';
  delete long.initial.models[routeCacheKey(DEFAULTS, cheap)];
  assert.equal(build(short).comparison.action, 'stay');
  assert.equal(build(long).comparison.action, 'switch');
});
