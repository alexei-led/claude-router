import assert from 'node:assert/strict';
import test from 'node:test';
import { compareSignal, projectWork } from '../experiments/adaptive/work-signals.mjs';

const base = {
  demand: 1,
  operation: 'describe',
  risk: 'normal',
  verification: 'fresh',
  duration: 'one-request',
  remaining: 4,
  goal: 'continuing',
};

test('matched operations give different advisory floors without changing the baseline', () => {
  for (const [left, right] of [
    ['describe', 'design'],
    ['apply', 'diagnose'],
    ['read', 'design'],
  ]) {
    const result = compareSignal(base, 'operation', left, right);
    assert.ok(result.right.capabilityFloor > result.left.capabilityFloor);
    assert.equal(result.changed, true);
    assert.equal(result.left.demand, 1);
    assert.equal(result.right.demand, 1);
  }
});

test('remaining work and difficult duration vary independently', () => {
  const duration = compareSignal(base, 'duration', 'one-request', 'bounded');
  assert.deepEqual(duration.left.scenario.difficultRequests, { min: 1, max: 1 });
  assert.deepEqual(duration.right.scenario.difficultRequests, { min: 1, max: 4 });
  const remaining = compareSignal(base, 'remaining', 2, 7);
  assert.equal(remaining.left.scenario.requests, 2);
  assert.equal(remaining.right.scenario.requests, 7);
  assert.deepEqual(remaining.right.scenario.returns, [false, true]);
});

test('first read and continuing design goal keep operation separate', () => {
  const input = { ...base, operation: 'read' };
  const result = compareSignal(input, 'goal', 'first', 'continuing-design');
  assert.equal(result.left.capabilityFloor, 1);
  assert.equal(result.right.capabilityFloor, 3);
});

test('stale checks and repeated failure raise advisory floor but not the baseline', () => {
  for (const signal of ['stale', 'repeated-failure']) {
    const result = compareSignal(base, 'verification', 'fresh', signal);
    assert.equal(result.right.capabilityFloor, 3);
    assert.equal(result.right.demand, 1);
  }
  assert.equal(projectWork({ ...base, risk: 'data-loss' }).capabilityFloor, 3);
});

test('missing and invalid evidence is unknown and cannot lower demand', () => {
  for (const operation of [undefined, null, 'unknown', 'invalid']) {
    const result = projectWork({ ...base, operation, risk: 'unknown', verification: 'unknown', goal: 'unknown' });
    assert.equal(result.capabilityFloor, null);
    assert.equal(result.demand, 1);
    assert.equal(result.effectiveDemand, 1);
  }
  for (const remaining of [undefined, 0, -1, 1.5, Infinity, 101])
    assert.equal(projectWork({ ...base, remaining }).scenario, null);
  assert.equal(projectWork({ ...base, duration: 'unknown' }).scenario, null);
});

test('matched synthetic grades expose both missed risk and false escalation', () => {
  const missing = compareSignal(base, 'operation', 'unknown', 'design', 3);
  assert.equal(missing.left.missed, true);
  assert.equal(missing.right.missed, false);
  const falseAlarm = compareSignal(base, 'operation', 'describe', 'design', 1);
  assert.equal(falseAlarm.left.falseEscalation, false);
  assert.equal(falseAlarm.right.falseEscalation, true);
});

test('projections are deterministic immutable and reject invalid comparison fields', () => {
  const input = structuredClone(base);
  assert.deepEqual(projectWork(base), projectWork(base));
  assert.deepEqual(base, input);
  assert.throws(() => compareSignal(base, 'prompt', 'a', 'b'), /signal/);
  assert.throws(() => projectWork({ ...base, demand: -1 }), /demand/);
  assert.throws(() => projectWork({ ...base, demand: undefined }), /demand/);
  assert.throws(() => compareSignal(base, 'risk', 'normal', 'data-loss', -1), /requirement/);
});

test('risk contrasts change only the advisory floor and preserve scenarios', () => {
  const result = compareSignal(base, 'risk', 'normal', 'data-loss');
  assert.equal(result.left.capabilityFloor, 1);
  assert.equal(result.right.capabilityFloor, 3);
  assert.deepEqual(result.left.scenario, result.right.scenario);
});
