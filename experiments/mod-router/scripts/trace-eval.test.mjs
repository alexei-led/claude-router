import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluate, reasonHistogram, replaySession, TRACE_LADDER, teamSessionIds } from './trace-eval.mjs';

const TEAM = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const teamIds = teamSessionIds([`${TEAM}.jsonl`, TEAM, 'memory', 'sessions-index.json']);
const T0 = Date.parse('2026-10-01T12:00:00Z');
const at = (offsetMs) => new Date(T0 + offsetMs).toISOString();
const MINUTE = 60_000;

const decision = (offset, fields) => ({
  at: at(offset),
  session: TEAM,
  requestClass: 'main',
  tier: 'low',
  reason: 'tool-continuation',
  estimate: null,
  advice: null,
  ...fields,
});
const observed = (offset, fields) => ({
  at: at(offset),
  session: TEAM,
  observed: {
    model: 'claude-sonnet-5-6',
    tokens: 150_000,
    cacheReadTokens: 140_000,
    outputTokens: 1500,
    ttl: '5m',
    tier: 'low',
    effort: 'high',
    ...fields,
  },
});
const advice = (high) => ({
  choice: 'high',
  confidence: 0.8,
  probabilities: { micro: 0, low: 1 - high, medium: 0, high, uncertain: 0 },
  continuation: 0.1,
});

test('reason histogram buckets free text instead of passing it through', () => {
  const rows = [decision(0, { reason: 'hold' }), decision(1, { reason: 'Some prompt text here' })];
  assert.deepEqual(reasonHistogram(rows, teamIds).byRequestClass.main, { hold: 1, other: 1 });
});

const upgradeSession = () => [
  observed(-40 * MINUTE, { model: 'claude-opus-5-6', tier: 'high', effort: 'xhigh' }),
  observed(-10 * MINUTE, { tokens: 150_000 }),
  decision(0, { reason: 'upgrade-pending', advice: advice(0.83) }),
  decision(MINUTE, { reason: 'upgrade', tier: 'high', advice: advice(0.83), model: 'claude-opus-5-6' }),
];

test('replay finds the decision where native conservative costs withhold an upgrade legacy takes: a 0.83 vote clears the legacy bar, not the native one', () => {
  const [result] = [replaySession(upgradeSession(), TRACE_LADDER)];
  assert.equal(result.parity.checked, 2);
  assert.equal(result.parity.matched, 2);
  assert.equal(result.records.length, 2);
  const [pending, flipped] = result.records;
  assert.equal(pending.legacy.reason, 'upgrade-pending');
  assert.equal(pending.native.low.reason, 'upgrade-pending');
  assert.deepEqual(flipped.legacy, { tier: 'high', reason: 'upgrade' });
  assert.deepEqual(flipped.native.low, { tier: 'low', reason: 'upgrade-pending' });
  assert.equal(flipped.prefixSensitive, false);
  const [cost] = flipped.costs;
  assert.equal(cost.candidate, 'high');
  assert.ok(cost.minUsd <= cost.maxUsd);
  assert.ok(cost.maxUsd > 0);
});

test('evaluate reports an unavailable exact replay and never carries session ids', () => {
  const report = evaluate([...upgradeSession(), { ...decision(0, {}), session: OTHER }], teamIds);
  assert.equal(report.coverage.exactNativePrefixReplay.status, 'unavailable');
  assert.equal(report.coverage.exactNativePrefixReplay.replayed, 0);
  assert.deepEqual(report.coverage.boundedReplay, { num: 2, den: 2, ratio: 1 });
  assert.ok(report.limitations.length > 0);
  const text = JSON.stringify(report);
  assert.ok(!text.includes(TEAM) && !text.includes(OTHER));
  assert.match(report.label, /shadow estimate/);
});
