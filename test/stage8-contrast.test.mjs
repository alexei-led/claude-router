import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { analyze, breakEven } from '../experiments/adaptive/stage8-contrast.mjs';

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

test('reports infeasible and boundary thresholds without clamping', () => {
  assert.equal(breakEven(10, 10, 2).q, 0);
  assert.equal(breakEven(0, 10, 0).q, 1);
  assert.equal(breakEven(11, 10, 2).feasible, false);
  assert.throws(() => breakEven(1, 0, 0));
  assert.throws(() => breakEven(1, 2, -1));
  assert.throws(() => breakEven(NaN, 2, 0));
});

test('rejects missing, mixed, corrupted and failed receipts', () => {
  const edit = (f) => {
    const copy = structuredClone(data);
    f(copy);
    return copy;
  };
  assert.throws(() =>
    analyze(
      edit((x) => {
        x.rows = x.rows.filter((r) => r.arm !== 'episode');
      }),
    ),
  );
  assert.throws(() =>
    analyze(
      edit((x) => {
        x.rows.find((r) => r.arm === 'episode' && !r.probe).turns[14][x.fields.indexOf('served')] = 'SSSSSSSS';
      }),
    ),
  );
  assert.throws(() =>
    analyze(
      edit((x) => {
        x.rows.find((r) => r.arm === 'episode' && !r.probe).turns[14][x.fields.indexOf('usd')] = 0;
      }),
    ),
  );
  assert.throws(() =>
    analyze(
      edit((x) => {
        x.rows.find((r) => r.arm === 'episode' && !r.probe).turns[14][x.fields.indexOf('grade')] = [6, 7, false, true];
      }),
    ),
  );
});
