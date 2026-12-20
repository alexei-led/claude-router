import assert from 'node:assert/strict';
import test from 'node:test';
import { reconcileUsage } from '../experiments/adaptive/stage6-evidence.mjs';

const req = (id, model, input, cacheRead, cacheWrite, output) => ({
  id,
  replyId: id,
  model,
  replyModel: model,
  final: true,
  usage: { input, cacheRead, cacheWrite, output },
});
const zero = () => ({
  inputTokens: 0,
  cacheReadInputTokens: 0,
  cacheCreationEphemeral5mInputTokens: 0,
  cacheCreationEphemeral1hInputTokens: 0,
  outputTokens: 0,
  costUSD: 0,
});
const before = { 'claude-sonnet-5-5': zero(), 'claude-opus-5-5': zero() };
const after = {
  'claude-sonnet-5-5': {
    inputTokens: 10,
    cacheReadInputTokens: 4,
    cacheCreationEphemeral5mInputTokens: 3,
    cacheCreationEphemeral1hInputTokens: 2,
    outputTokens: 6,
    costUSD: 0.001,
  },
  'claude-opus-5-5': {
    inputTokens: 5,
    cacheReadInputTokens: 1,
    cacheCreationEphemeral5mInputTokens: 0,
    cacheCreationEphemeral1hInputTokens: 0,
    outputTokens: 2,
    costUSD: 0.002,
  },
};
const requests = [req('r1', 'claude-sonnet-5-5', 10, 4, 5, 6), req('r2', 'claude-opus-5-5', 5, 1, 0, 2)];
const turnUsage = { input: 15, cacheRead: 5, cacheWrite: 5, output: 8 };

test('exact stream, turn usage and per-model cumulative deltas reconcile by model and cache class', () => {
  const result = reconcileUsage({ requests, turnUsage, modelUsageBefore: before, modelUsageAfter: after });
  assert.equal(result.complete, true);
  assert.deepEqual(result.main, {
    ...turnUsage,
    byModel: {
      'claude-sonnet-5-5': { input: 10, cacheRead: 4, cacheWrite: 5, output: 6 },
      'claude-opus-5-5': { input: 5, cacheRead: 1, cacheWrite: 0, output: 2 },
    },
    cacheWriteClass: {
      'claude-sonnet-5-5': { fiveMinute: 3, oneHour: 2 },
      'claude-opus-5-5': { fiveMinute: 0, oneHour: 0 },
    },
  });
  assert.equal(result.reportedModelUsageCostUSD, 0.003);
  assert.deepEqual(result.diagnostics.issues, []);
});

for (const [name, mutate, issue] of [
  [
    'missing final marker',
    (x) => {
      x.requests[0].final = false;
    },
    'request-invalid-or-unpaired',
  ],
  [
    'duplicate request id',
    (x) => {
      x.requests[1].id = x.requests[0].id;
    },
    'request-invalid-or-unpaired',
  ],
  [
    'unpaired model',
    (x) => {
      x.requests[0].model = 'other-model';
    },
    'request-invalid-or-unpaired',
  ],
  [
    'missing counter',
    (x) => {
      delete x.requests[0].usage.output;
    },
    'request-invalid-or-unpaired',
  ],
  [
    'negative counter',
    (x) => {
      x.requests[0].usage.cacheWrite = -1;
    },
    'request-invalid-or-unpaired',
  ],
  [
    'turn disagreement',
    (x) => {
      x.turnUsage.output++;
    },
    'stream-turn-disagreement',
  ],
  [
    'missing turn usage',
    (x) => {
      x.turnUsage = null;
    },
    'turn-usage-invalid',
  ],
  [
    'missing cumulative baseline',
    (x) => {
      x.modelUsageBefore = null;
    },
    'model-usage-before-missing',
  ],
  [
    'missing cumulative model usage',
    (x) => {
      x.modelUsageAfter = null;
    },
    'model-usage-invalid',
  ],
  [
    'unpaired response identity',
    (x) => {
      x.requests[0].replyId = 'other';
    },
    'request-invalid-or-unpaired',
  ],
  [
    'decreasing cumulative counter',
    (x) => {
      x.modelUsageBefore['claude-sonnet-5-5'] = { ...x.modelUsageAfter['claude-sonnet-5-5'], inputTokens: 12 };
      x.modelUsageAfter['claude-sonnet-5-5'].inputTokens = 11;
    },
    'model-usage-delta-invalid',
  ],
]) {
  test(`${name} is rejected without inventing overhead`, () => {
    const input = structuredClone({ requests, turnUsage, modelUsageBefore: before, modelUsageAfter: after });
    mutate(input);
    const result = reconcileUsage(input);
    assert.equal(result.complete, false);
    assert.ok(result.diagnostics.issues.includes(issue));
    if (issue !== 'stream-turn-disagreement') assert.equal(result.overhead, null);
  });
}

test('nonnegative modelUsage excess is separated only after exact stream-turn agreement and marks incomplete', () => {
  const extra = structuredClone(after);
  extra['claude-opus-5-5'].inputTokens += 3;
  extra['claude-opus-5-5'].cacheCreationEphemeral1hInputTokens += 2;
  extra['claude-opus-5-5'].costUSD += 0.004;
  const result = reconcileUsage({ requests, turnUsage, modelUsageBefore: before, modelUsageAfter: extra });
  assert.equal(result.diagnostics.streamTurnMatches, true);
  assert.equal(result.complete, false);
  assert.equal(result.main.cacheWriteClass, null);
  assert.deepEqual(result.overhead, {
    input: 3,
    cacheRead: 0,
    cacheWrite: 2,
    output: 0,
    reportedCostUSD: null,
    cacheWriteClass: null,
    byModel: {
      'claude-opus-5-5': { input: 3, cacheRead: 0, cacheWrite: 2, output: 0 },
      'claude-sonnet-5-5': { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 },
    },
  });
  assert.equal(result.reportedModelUsageCostUSD, 0.007);
  assert.ok(result.diagnostics.issues.includes('unassigned-overhead'));
});

test('a discrepancy cannot be rebranded as overhead even when modelUsage is larger', () => {
  const result = reconcileUsage({
    requests,
    turnUsage: { ...turnUsage, output: 1 },
    modelUsageBefore: before,
    modelUsageAfter: after,
  });
  assert.equal(result.complete, false);
  assert.equal(result.overhead, null);
  assert.equal(result.reportedModelUsageCostUSD, null);
});

test('input object is not mutated and diagnostics contain only sanitized counters', () => {
  const input = { requests, turnUsage, modelUsageBefore: before, modelUsageAfter: after };
  const original = structuredClone(input);
  const result = reconcileUsage(input);
  assert.deepEqual(input, original);
  assert.equal(JSON.stringify(result).includes('prompt'), false);
});

test('diagnostics project only validated native counters, never arbitrary turn fields', () => {
  const result = reconcileUsage({
    requests,
    turnUsage: { ...turnUsage, prompt: 'secret text', extra: 9 },
    modelUsageBefore: before,
    modelUsageAfter: after,
  });
  assert.equal(JSON.stringify(result).includes('secret text'), false);
  assert.deepEqual(result.diagnostics.turn, turnUsage);
});

test('a missing per-model baseline row is not silently treated as zero', () => {
  const result = reconcileUsage({
    requests,
    turnUsage,
    modelUsageBefore: { 'claude-sonnet-5-5': before['claude-sonnet-5-5'] },
    modelUsageAfter: after,
  });
  assert.equal(result.complete, false);
  assert.ok(result.diagnostics.issues.includes('model-usage-baseline-missing'));
});

test('zero-token request and zero-delta model rows are not accepted as evidence', () => {
  const fake = req('zero', 'claude-sonnet-5-5', 0, 0, 0, 0);
  const zeros = { 'claude-sonnet-5-5': zero() };
  const result = reconcileUsage({
    requests: [fake],
    turnUsage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 },
    modelUsageBefore: zeros,
    modelUsageAfter: zeros,
  });
  assert.equal(result.complete, false);
  assert.ok(result.diagnostics.issues.includes('request-zero-usage'));
});

test('unsafe aggregate sums fail closed instead of rounding counters', () => {
  const largeA = req('a', 'claude-sonnet-5-5', Number.MAX_SAFE_INTEGER, 0, 0, 0);
  const largeB = req('b', 'claude-sonnet-5-5', 1, 0, 0, 0);
  const modelUsage = { 'claude-sonnet-5-5': { ...zero(), inputTokens: Number.MAX_SAFE_INTEGER } };
  const result = reconcileUsage({
    requests: [largeA, largeB],
    turnUsage: { input: Number.MAX_SAFE_INTEGER, cacheRead: 0, cacheWrite: 0, output: 0 },
    modelUsageBefore: { 'claude-sonnet-5-5': zero() },
    modelUsageAfter: modelUsage,
  });
  assert.equal(result.complete, false);
  assert.ok(result.diagnostics.issues.includes('aggregate-overflow'));
});
