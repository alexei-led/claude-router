import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { analyze } from '../experiments/adaptive/stage8-contrast.mjs';

const data = JSON.parse(readFileSync(new URL('../experiments/mod-router/results/stage7-screen.json', import.meta.url)));
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test('reconciles independent turn-15 receipts and calculates thresholds', () => {
  const result = analyze(data);
  near(result.sonnet.usd, 0.2170492);
  near(result.opus.usd, 0.5686214);
  assert.equal(result.sonnet.ms, 93829);
  assert.equal(result.opus.ms, 110080);
  for (const scenario of [...result.cost, ...result.time]) {
    near(scenario.first + scenario.q * scenario.retry, scenario.direct);
    assert.equal(scenario.feasible, true);
  }
  assert.equal(result.retryObserved, false);
  assert.equal(result.observedFailureProbability, null);
  assert.ok(result.cost[2].q < result.cost[0].q);
  assert.ok(result.time[2].q < result.time[0].q);
});
