import assert from 'node:assert/strict';
import test from 'node:test';
import { expectedMs, recordSpeed } from '../lib/session-speed.mjs';

const observation = (elapsedMs, at, model = 'claude-sonnet-5-5', effort = 'high') => ({ model, effort, elapsedMs, at });
const estimate = (samples, at, model = 'claude-sonnet-5-5', effort = 'high') =>
  expectedMs(samples, { model, effort, at });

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
    version: 1,
    routes: [
      {
        model: 'model',
        effort: null,
        values: [
          { at: 0, elapsedMs: 100 },
          { at: 1, elapsedMs: 10 },
          { at: 2, elapsedMs: 40 },
          { at: 3, elapsedMs: 20 },
          { at: 4, elapsedMs: -1 },
          { at: 5, elapsedMs: 1e50 },
          { at: 500, elapsedMs: 999 },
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
