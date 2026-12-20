import assert from 'node:assert/strict';
import test from 'node:test';
import { compareScenarios } from '../experiments/adaptive/effort-scenarios.mjs';
import { simulateReturnWindow } from '../experiments/adaptive/return-window.mjs';
import { DEFAULTS } from '../lib/config.mjs';
import { inputBounds, routeCacheKey } from '../lib/cost.mjs';

const incumbent = { model: 'opus', effort: 'high' },
  target = { model: 'haiku', effort: 'high' },
  now = 10_000_000;
const constraints = {
  available: true,
  history: true,
  context: true,
  images: true,
  cash: true,
  capability: true,
  permission: true,
};
const zero = { min: 0, max: 0 };
const guards = {
  votes: true,
  holdClear: true,
  dwellAllowed: false,
  checkpointVerified: true,
  allowCheckpointException: true,
  applyCheckpointException: false,
  compaction: 'clear',
};
const fixture = () => ({
  incumbent,
  returnRoute: target,
  guards,
  initial: {
    at: now,
    requests: 100,
    models: { [routeCacheKey(DEFAULTS, incumbent)]: { prefixTokens: 100_000, lastAt: now, requests: 100 } },
  },
  returnPrefixTokens: 100_000,
  agesMs: [0, 300_000],
  ttl: '5m',
  steps: Array.from({ length: 64 }, (_, i) => ({
    contextTokens: 100_000,
    output: zero,
    delayMs: i ? 1000 : 0,
    compacted: false,
  })),
  stayConstraints: constraints,
  returnConstraints: constraints,
  stayOther: zero,
  returnOther: zero,
  writeEvidence: 'full',
  reentry: 'none',
  expiredReturnDelayMs: 3_600_000,
});
const run = (input) => simulateReturnWindow(DEFAULTS, input);

test('actual away cursors are 1/6/7/8/9/20 and TTL is varied independently', () => {
  const result = run(fixture());
  assert.equal(result.status, 'simulated');
  assert.deepEqual(
    result.results.map((r) => r.away),
    [1, 6, 7, 8, 9, 20, 1, 6, 7, 8, 9, 20],
  );
  for (const row of result.results) {
    const req = row.generated.actions[1].cases[0].requests[0];
    const state = req.facts.models[routeCacheKey(DEFAULTS, target)];
    assert.equal(req.facts.requests - state.requests, row.away);
    assert.equal(req.at - state.lastAt, row.ageMs);
  }
  const read = (i) => {
    const req = result.results[i].generated.actions[1].cases[0].requests[0];
    return inputBounds(DEFAULTS, target, req.facts.contextTokens, req.facts, req.at).max;
  };
  assert.ok(read(0) < read(2)); // six-request cache lookback
  assert.ok(read(0) < read(6)); // same away count, expired TTL
  const hour = fixture();
  hour.ttl = '1h';
  const hourReq = run(hour).results[6].generated.actions[1].cases[0].requests[0];
  assert.ok(inputBounds(DEFAULTS, target, hourReq.facts.contextTokens, hourReq.facts, hourReq.at).max < read(6));
});

test('a fresh checkpoint may show an early alternative but does not bypass normal dwell or hold', () => {
  const favorable = () => {
    const input = fixture();
    input.steps[0].output = { min: 100_000, max: 100_000 };
    return input;
  };
  const result = run(favorable()).results[0].generated.comparison;
  assert.equal(result.normal, 'stay');
  assert.equal(result.action, 'stay');
  assert.equal(result.checkpoint, 'return');
  for (const patch of [{ checkpointVerified: false }, { holdClear: false }, { compaction: 'near' }]) {
    const input = favorable();
    input.guards = { ...guards, ...patch, applyCheckpointException: true };
    assert.equal(run(input).results[0].generated.comparison.action, 'stay');
  }
  const allowed = favorable();
  allowed.guards = { ...guards, applyCheckpointException: true };
  assert.equal(run(allowed).results[0].generated.comparison.action, 'return');
  const normal = favorable();
  normal.guards = { ...guards, dwellAllowed: true };
  assert.equal(run(normal).results[0].generated.comparison.normal, 'return');
});

test('partial and full miss plus re-escalation price each request once', () => {
  const input = fixture();
  input.returnPrefixTokens = 25_000;
  const row = run(input).results[0].generated;
  const base = row.actions[0].cases.find((c) => c.id === 're-escalation');
  const change = row.actions[1].cases.find((c) => c.id === 're-escalation');
  assert.deepEqual(
    change.requests.slice(0, 3).map((r) => r.route.model),
    ['haiku', 'opus', 'haiku'],
  );
  const first = change.requests[0];
  const rates = DEFAULTS.models.haiku;
  const multiplier = Math.max(...Object.values(DEFAULTS.cache.writeMultiplier));
  const expected = (25_000 * rates.cacheRead + 75_000 * rates.input * multiplier) / 1e6;
  assert.ok(Math.abs(inputBounds(DEFAULTS, target, 100_000, first.facts, first.at).max - expected) < 1e-10);
  const sum = change.requests.reduce(
    (n, request) =>
      n + inputBounds(DEFAULTS, request.route, request.facts.contextTokens, request.facts, request.at).max,
    0,
  );
  const priced = compareScenarios(DEFAULTS, [{ horizon: change.horizon, stay: base, change }]);
  assert.ok(Math.abs(priced.scenarios[0].change.max - sum) < 1e-9);
  input.returnPrefixTokens = 0;
  const cold = run(input).results[0].generated.actions[1].cases[0].requests[0];
  assert.ok(inputBounds(DEFAULTS, target, 100_000, cold.facts, cold.at).max > expected);
});

test('unknown horizon, missing prices, or forced reentry cannot approve an early return', () => {
  const missing = fixture();
  missing.steps = null;
  assert.equal(run(missing).status, 'unknown');
  const tooShort = fixture();
  tooShort.steps = tooShort.steps.slice(0, 2);
  assert.equal(run(tooShort).results[0].generated.status, 'unknown');
  const badTtl = fixture();
  badTtl.ttl = 'unpriced';
  assert.equal(run(badTtl).reason, 'ttl');
  const forced = fixture();
  forced.reentry = 'required';
  assert.equal(run(forced).results[0].generated.reason, 'forced-reentry');
  const unpriced = fixture();
  unpriced.returnOther = null;
  assert.equal(run(unpriced).results[0].generated.comparison.status, 'unknown');
  assert.equal(run(unpriced).results[0].generated.comparison.action, 'stay');
});
