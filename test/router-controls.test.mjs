import assert from 'node:assert/strict';
import test from 'node:test';
import { readDecisions } from '../lib/decisions.mjs';
import { replayTable } from '../lib/replay.mjs';
import { answering, drain, harness, JEV_KEY, step, traceOf } from './harness.mjs';
import { jevResponse } from './helpers.mjs';

const PATH = '/fixture/team/deepseek-router.json';
const MODEL = 'deepseek-flash[1m]';
const native = { ...step, model: MODEL, effort: 'low' };

async function run(engine, { rated = true, fixed = false } = {}) {
  const h = harness(JEV_KEY);
  h.env.set('CLAUDE_ROUTER_PROVIDER', 'deepseek');
  h.model(MODEL);
  h.files.set(
    PATH,
    JSON.stringify({
      routingEngine: engine,
      mode: 'quality',
      baselineTier: 'low',
      models: { flash: { capability: rated ? { low: 1, high: 2, max: 3 } : {} } },
      routes: { low: { model: 'flash', effort: 'low' } },
      policy: { reviewEveryRequests: 0 },
    }),
  );
  const calls = answering(h, jevResponse('low', { low: 1 }), jevResponse('high', { high: 1 }));
  await h.event('session.start', { cwd: '/fixture' });
  if (fixed) await h.event('command.run', { command: 'router', args: 'off' });
  await h.event('turn.start', { turnId: 't1', text: 'Synthetic task' });
  await drain(h.step(native));
  await h.event('turn.complete', { turnId: 't1' });
  return { h, calls };
}

test('fixed model with routing off sends the native request without classifier calls', async () => {
  const { h, calls } = await run('table', { fixed: true });
  assert.deepEqual(h.requests, [native]);
  assert.equal(calls.length, 0);
  assert.equal(h.loop().hasRoutedDecision, false);
});

test('table, shadow and classic auto characterize a rated one-model startup', async () => {
  const table = await run('table');
  const shadow = await run('shadow');
  const auto = await run('auto');
  assert.deepEqual(table.h.requests, [{ ...native, effort: 'high' }]);
  assert.deepEqual(shadow.h.requests, table.h.requests);
  assert.deepEqual(auto.h.requests, table.h.requests);
  assert.deepEqual([table.calls.length, shadow.calls.length, auto.calls.length], [1, 1, 1]);
  assert.deepEqual(shadow.h.loop().state, table.h.loop().state);
  assert.equal(table.h.loop().state.turn, 1);
  assert.equal(shadow.h.loop().shadow.state.demand, 1);
  assert.equal(auto.h.loop().auto.state.demand, 1);
  assert.equal(auto.h.loop().auto.state.routeCause, 'startup');
  const row = readDecisions(shadow.h.preferences.get('decisions:v1:s1')).rows.find((entry) => entry.kind === 'start');
  assert.equal(row.route, `${MODEL}@high`);
  assert.equal(row.alt.serve, 'flash@high');
  assert.equal(row.alt.move, 'startup');
  assert.deepEqual(replayTable(traceOf(shadow.h)).mismatches, []);
});

test('classic auto does not infer an unrated incumbent capability', async () => {
  const { h, calls } = await run('auto', { rated: false });
  assert.deepEqual(h.requests, [native]);
  assert.equal(calls.length, 1);
  assert.equal(h.loop().decision.auto.outcome, 'unknown-only');
  assert.equal(h.loop().decision.auto.capability, null);
  assert.equal(h.loop().auto.state.routeCause, 'classifier');
});

test('a harder second task raises effort on the same model without an intervention', async () => {
  const { h, calls } = await run('auto');
  await h.event('turn.start', { turnId: 't2', text: 'New synthetic task' });
  await drain(h.step({ ...native, turnId: 't2' }));
  assert.deepEqual(h.requests, [
    { ...native, effort: 'high' },
    { ...native, turnId: 't2', effort: 'max' },
  ]);
  assert.equal(calls.length, 2);
  assert.equal(h.loop().decision.reason, 'upgrade');
});

test('a manual effort change skips the second classifier call', async () => {
  const { h, calls } = await run('auto');
  await h.event('command.run', { command: 'router', args: 'effort up' });
  await h.event('turn.start', { turnId: 't2', text: 'Synthetic continuation' });
  await drain(h.step({ ...native, turnId: 't2' }));
  await h.event('turn.complete', { turnId: 't2' });
  assert.deepEqual(h.requests, [
    { ...native, effort: 'high' },
    { ...native, turnId: 't2', effort: 'max' },
  ]);
  assert.equal(h.loop().lastRequest.effort, 'max');
  assert.equal(h.loop().lastRequest.model, MODEL);
  assert.equal(calls.length, 1);
});
