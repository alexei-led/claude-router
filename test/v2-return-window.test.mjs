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
