import assert from 'node:assert/strict';
import test from 'node:test';
import { createTrialLimits } from '../experiments/adaptive/trial-limits.mjs';

const config = () => ({
  maxRequests: 3,
  maxClassifierCalls: 1,
  maxInput: 10,
  maxOutput: 8,
  maxMicroUsd: 40,
  deadlineMs: 100,
  models: { synthetic: { input: 2, output: 3 } },
});
const request = (extra = {}) => ({ kind: 'main', model: 'synthetic', input: 2, output: 1, now: 10, ...extra });

test('all caps, deadlines, unknowns and time regressions reject without changing totals', () => {
  for (const change of [
    { kind: 'unknown' },
    { model: 'missing' },
    { input: -1 },
    { output: 1.5 },
    { now: 101 },
    { input: 11 },
    { output: 9 },
    { input: 9, output: 8 },
    { now: NaN },
  ]) {
    const guard = createTrialLimits(config());
    const before = guard.totals();
    assert.throws(() => guard.admit(request(change)), JSON.stringify(change));
    assert.deepEqual(guard.totals(), before);
  }
  const guard = createTrialLimits(config());
  guard.admit(request({ kind: 'classifier', now: 100 }));
  assert.throws(() => guard.admit(request({ now: 99 })));
  assert.throws(() => guard.admit(request({ kind: 'classifier', now: 100 })));
  assert.equal(guard.totals().requests, 1);
});
