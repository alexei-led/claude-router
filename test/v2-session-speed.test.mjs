import assert from 'node:assert/strict';
import test from 'node:test';
import { compareSpeed, expectedMs, recordSpeed } from '../lib/session-speed.mjs';

const observation = (elapsedMs, at, model = 'claude-sonnet-5-5', effort = 'high') => ({
  model,
  effort,
  elapsedMs,
  at,
  provider: 'anthropic',
  activity: 'code',
  inputTokens: 1000,
  outputTokens: 200,
  cacheReadTokens: 900,
});
const estimate = (samples, at, model = 'claude-sonnet-5-5', effort = 'high') =>
  expectedMs(samples, {
    model,
    effort,
    at,
    provider: 'anthropic',
    activity: 'code',
    inputTokens: 1000,
    outputTokens: 200,
    cacheReadTokens: 900,
  });

test('needs three recent replies and returns the median by exact model and effort', () => {
  let samples = recordSpeed(null, observation(30, 100));
  samples = recordSpeed(samples, observation(10, 101));
  assert.equal(estimate(samples, 101), null);
  const old = structuredClone(samples);
  const next = recordSpeed(samples, observation(20, 102));
  assert.deepEqual(samples, old);
  assert.notEqual(next, samples);
  assert.equal(estimate(next, 102), 20);
  assert.equal(estimate(next, 102, 'claude-sonnet-5-5[1m]'), null);
  assert.equal(estimate(next, 102, 'claude-sonnet-5-5', 'medium'), null);
  assert.equal(estimate(next, 102, 'claude-sonnet-5-5', null), null);
});

test('round trips through JSON and isolates null and numeric effort', () => {
  let samples = null;
  for (const effort of [null, 2000])
    for (let i = 0; i < 3; i++)
      samples = recordSpeed(samples, observation(10 + i, 100 + i + (effort === null ? 0 : 3), 'model', effort));
  samples = JSON.parse(JSON.stringify(samples));
  assert.equal(estimate(samples, 106, 'model', null), 11);
  assert.equal(estimate(samples, 106, 'model', 2000), 11);
  assert.equal(estimate(samples, 106, 'model', '2000'), null);
});

test('malformed observations and untrusted records do not yield a guessed speed', () => {
  assert.equal(expectedMs(null, null), null);
  assert.equal(expectedMs(null), null);
  for (const change of [
    { model: '' },
    { model: 'private text\n' },
    { effort: 'invalid' },
    { elapsedMs: 0 },
    { elapsedMs: Infinity },
    { at: -1 },
    { at: 1.1 },
  ]) {
    const samples = recordSpeed(null, { ...observation(10, 100), ...change });
    assert.equal(estimate(samples, 100), null);
  }
  for (const samples of [
    null,
    {},
    { version: 99, routes: [] },
    { version: 1, routes: [{ model: 'model', effort: null, values: [null, {}, {}] }] },
  ])
    assert.equal(estimate(samples, 100, 'model', null), null);
});

test('future and expired samples do not contribute, and routes and samples are bounded', () => {
  let samples = null;
  for (let i = 0; i < 50; i++) samples = recordSpeed(samples, observation(i + 1, 1000 + i, `model-${i}`, null));
  assert.ok(samples.routes.length <= 24);
  for (let i = 0; i < 30; i++) samples = recordSpeed(samples, observation(i + 1, 2000 + i, 'model-49', null));
  assert.ok(samples.routes.find((r) => r.model === 'model-49').values.length <= 9);
  assert.equal(estimate(samples, 2001, 'model-49', null), null);
  assert.equal(estimate(samples, 2000 + 30 + 3_600_000, 'model-49', null), null);
});

test('even medians, expiry boundary and corrupt values are handled without mutation', () => {
  const data = {
    version: 2,
    routes: [
      {
        model: 'model',
        effort: null,
        provider: 'anthropic',
        activity: 'code',
        inputBand: 512,
        outputBand: 128,
        cacheBand: 'warm',
        values: [
          { at: 0, elapsedMs: 100, inputTokens: 1000, outputTokens: 200, cacheReadTokens: 900 },
          { at: 1, elapsedMs: 10, inputTokens: 1000, outputTokens: 200, cacheReadTokens: 900 },
          { at: 2, elapsedMs: 40, inputTokens: 1000, outputTokens: 200, cacheReadTokens: 900 },
          { at: 3, elapsedMs: 20, inputTokens: 1000, outputTokens: 200, cacheReadTokens: 900 },
          { at: 4, elapsedMs: -1, inputTokens: 1000, outputTokens: 200, cacheReadTokens: 900 },
          { at: 5, elapsedMs: 1e50, inputTokens: 1000, outputTokens: 200, cacheReadTokens: 900 },
          { at: 500, elapsedMs: 999, inputTokens: 1000, outputTokens: 200, cacheReadTokens: 900 },
        ],
      },
    ],
  };
  const before = structuredClone(data);
  assert.equal(estimate(data, 3, 'model', null), 30);
  assert.equal(estimate(data, 3_600_001, 'model', null), 30);
  assert.deepEqual(data, before);
});

test('route and sample caps retain newest observations and never accept extra free text', () => {
  let samples = null;
  for (let i = 0; i < 30; i++)
    samples = recordSpeed(samples, { ...observation(i + 1, 100 + i, 'model', null), text: 'PRIVATE' });
  assert.equal(samples.routes[0].values.length, 9);
  assert.equal(estimate(samples, 129, 'model', null), 26);
  assert.doesNotMatch(JSON.stringify(samples), /PRIVATE/);
  for (let i = 0; i < 25; i++) samples = recordSpeed(samples, observation(10, 200 + i, `other-${i}`, null));
  assert.equal(samples.routes.length, 24);
  assert.equal(
    samples.routes.some((r) => r.model === 'model'),
    false,
  );
});

test('cohorts separate size powers, cache ratios, provider and activity', () => {
  let samples = null;
  const base = observation(10, 100);
  for (let i = 0; i < 3; i++) samples = recordSpeed(samples, { ...base, at: 100 + i, elapsedMs: 10 + i });
  const query = { ...base, at: 102 };
  assert.equal(expectedMs(samples, { ...query, inputTokens: 512, outputTokens: 128, cacheReadTokens: 410 }), 11);
  for (const changed of [
    { inputTokens: 1024 },
    { outputTokens: 256 },
    { cacheReadTokens: 0 },
    { cacheReadTokens: 799 },
    { provider: 'openai' },
    { activity: 'debug' },
    { inputTokens: -1 },
    { outputTokens: null },
    { cacheReadTokens: 1001 },
    { provider: 'private text' },
    { activity: 'unknown' },
  ])
    assert.equal(expectedMs(samples, { ...query, ...changed }), null, JSON.stringify(changed));
  assert.equal(expectedMs(samples, { ...query, cacheReadTokens: 800 }), 11);
});

test('shadow comparison requires actual observed size triples for both routes and enough comparable samples', () => {
  let samples = null;
  for (let i = 0; i < 3; i++) {
    samples = recordSpeed(samples, observation(10 + i, 100 + i, 'model-a', 'high'));
    samples = recordSpeed(samples, observation(20 + i, 100 + i, 'model-b', 'high'));
  }
  const baseline = { ...observation(0, 102, 'model-a', 'high') };
  const candidate = { ...observation(0, 102, 'model-b', 'high') };
  assert.deepEqual(compareSpeed(samples, { baseline, candidate }), { baselineMs: 11, candidateMs: 21, ratio: 21 / 11 });
  assert.equal(compareSpeed(samples, null), null);
  assert.equal(compareSpeed(samples, { baseline, candidate: { ...candidate, at: 103 } }), null);
  assert.equal(compareSpeed(samples, { baseline, candidate: { ...candidate, inputTokens: 999 } }), null);
  assert.equal(compareSpeed(samples, { baseline, candidate: { ...candidate, outputTokens: 256 } }), null);
  assert.equal(compareSpeed(samples, { baseline, candidate: { ...candidate, activity: 'debug' } }), null);
  assert.equal(compareSpeed(samples, { baseline, candidate: { ...candidate, at: 3_600_103 } }), null);
  assert.equal(expectedMs({ version: 1, routes: samples.routes }, baseline), null);
});

test('cold, partial and warm cohorts need three independent observations each', () => {
  let samples = null;
  const base = observation(30, 100);
  for (const [i, cacheReadTokens] of [0, 500, 800].entries()) {
    for (let j = 0; j < 3; j++)
      samples = recordSpeed(samples, { ...base, at: 100 + 3 * i + j, cacheReadTokens, elapsedMs: 10 * (i + 1) + j });
  }
  for (const [cacheReadTokens, expected] of [
    [0, 11],
    [500, 21],
    [800, 31],
  ])
    assert.equal(expectedMs(samples, { ...base, at: 109, cacheReadTokens }), expected);
  const a = { ...base, at: 109, cacheReadTokens: 0 };
  assert.equal(compareSpeed(samples, { baseline: a, candidate: { ...a, cacheReadTokens: 500 } }), null);
  assert.equal(expectedMs(samples, { ...base, at: 109 + 3_600_000 }), null);
});
