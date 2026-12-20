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

test('admission reserves every retry immediately and classifier calls count as requests', () => {
  const guard = createTrialLimits(config());
  guard.admit(request());
  guard.admit(request({ kind: 'classifier', now: 11 }));
  guard.admit(request({ now: 12 }));
  assert.deepEqual(guard.totals(), { requests: 3, classifierCalls: 1, input: 6, output: 3, microUsd: 21 });
  assert.throws(() => guard.admit(request({ now: 13 })));
  assert.equal(guard.totals().requests, 3);
});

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

test('untrusted configuration, arithmetic overflow and inherited model keys fail closed', () => {
  for (const change of [
    { maxRequests: -1 },
    { maxInput: 1.5 },
    { deadlineMs: Infinity },
    { models: null },
    { models: { synthetic: { input: -1, output: 1 } } },
    { models: { synthetic: { input: 1 } } },
  ])
    assert.throws(() => createTrialLimits({ ...config(), ...change }));
  const guard = createTrialLimits({
    ...config(),
    maxInput: Number.MAX_SAFE_INTEGER,
    maxMicroUsd: Number.MAX_SAFE_INTEGER,
    models: { synthetic: { input: Number.MAX_SAFE_INTEGER, output: 0 } },
  });
  assert.throws(() => guard.admit(request({ input: 2, output: 0 })));
  assert.throws(() => guard.admit(request({ model: 'toString' })));
  assert.equal(guard.totals().requests, 0);
});

test('snapshots are immutable from caller mutations and zero values are valid', () => {
  const input = config();
  const guard = createTrialLimits(input);
  input.models.synthetic.input = 0;
  input.maxRequests = 99;
  const r = request({ input: 0, output: 0, now: 0 });
  guard.admit(r);
  r.input = 100;
  const snapshot = guard.totals();
  snapshot.requests = 99;
  guard.admit(request({ now: 1 }));
  assert.deepEqual(guard.totals(), { requests: 2, classifierCalls: 0, input: 2, output: 1, microUsd: 7 });
});

test('each cumulative cap is enforced at its exact boundary', () => {
  for (const [limit, value, second] of [
    ['maxRequests', 1, request({ input: 0, output: 0, now: 11 })],
    ['maxClassifierCalls', 1, request({ kind: 'classifier', input: 0, output: 0, now: 11 })],
    ['maxInput', 2, request({ input: 1, output: 0, now: 11 })],
    ['maxOutput', 1, request({ input: 0, output: 1, now: 11 })],
    ['maxMicroUsd', 7, request({ input: 0, output: 1, now: 11 })],
  ]) {
    const guard = createTrialLimits({ ...config(), [limit]: value });
    guard.admit(request({ kind: limit === 'maxClassifierCalls' ? 'classifier' : 'main' }));
    const before = guard.totals();
    assert.throws(() => guard.admit(second), limit);
    assert.deepEqual(guard.totals(), before, limit);
  }
});

test('a rejected future time cannot rewind the clock to avoid a deadline', () => {
  const guard = createTrialLimits(config());
  assert.throws(() => guard.admit(request({ now: 101 })));
  assert.throws(() => guard.admit(request({ now: 100 })));
  assert.deepEqual(guard.totals(), { requests: 0, classifierCalls: 0, input: 0, output: 0, microUsd: 0 });
});

test('zero caps and zero-priced tokens are enforced independently', () => {
  const free = createTrialLimits({
    ...config(),
    maxInput: 0,
    maxOutput: 0,
    maxMicroUsd: 0,
    models: { synthetic: { input: 0, output: 0 } },
  });
  free.admit(request({ input: 0, output: 0 }));
  assert.throws(() => free.admit(request({ input: 1, output: 0 })));
  const pricedFree = createTrialLimits({ ...config(), maxMicroUsd: 0, models: { synthetic: { input: 0, output: 0 } } });
  pricedFree.admit(request());
  assert.equal(pricedFree.totals().microUsd, 0);
});
