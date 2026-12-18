import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyMetrics, METRICS_PREFIX, recordMetrics } from '../lib/activity-stats.mjs';
import { SAVINGS_RESET_KEY } from '../lib/savings.mjs';
import { answering, drain, harness, JEV_KEY, step } from './harness.mjs';
import { jevResponse, user } from './helpers.mjs';

const report = async (h) => (await h.event('command.run', { command: 'router', args: 'report' })).text;

async function start(h) {
  answering(h, jevResponse('high', { micro: 0, low: 0, medium: 0.05, high: 0.95, uncertain: 0 }));
  await h.event('session.start', { cwd: '/fixture' });
  const text = 'private-prompt';
  await h.event('turn.start', { turnId: 't1', text });
  h.messages(async () => [user(text)]);
}

test('report counts priced replies on completion, never from an attempted request or another session', async () => {
  const h = harness(JEV_KEY);
  await start(h);
  assert.match(await report(h), /Priced replies: 0.*unknown/);
  await drain(h.step({ ...step, turnId: 't1' }));
  const live = await report(h);
  assert.match(live, /Priced replies: 0.*unknown/);
  assert.match(live, /Pending priced replies: 1/);
  await h.event('turn.complete', { turnId: 't1' });
  const done = await report(h);
  assert.match(done, /Priced replies: 1.*\$0\.0*\d+/);
  assert.match(done, /Recent decisions: 1 of 1 replies priced/);
  assert.doesNotMatch(done, /Pending|private-prompt|savings|success/i);
  h.clear();
  await h.event('session.start', { cwd: '/fixture' });
  assert.match(await report(h), /Priced replies: 0.*unknown/);
});

test('report distinguishes unpriced replies and honors a reset from another session', async () => {
  const h = harness(JEV_KEY);
  await start(h);
  h.$.session.usage = async () => {
    throw new Error('private-error');
  };
  await drain(h.step({ ...step, turnId: 't1' }));
  await h.event('turn.complete', { turnId: 't1' });
  assert.match(await report(h), /Recent decisions: 0 of 1 replies priced/);
  h.preferences.set(SAVINGS_RESET_KEY, Date.now() + 1);
  const cleared = await report(h);
  assert.doesNotMatch(cleared, /of 1|private-error|\$/);
  assert.match(cleared, /Priced replies: 0.*unknown/);
});

test('report reads only session counters, never classifier names, error text or transcripts', async () => {
  const h = harness(JEV_KEY);
  h.preferences.set(
    `${METRICS_PREFIX}s1`,
    recordMetrics(emptyMetrics(), {
      now: Date.now(),
      moved: true,
      event: 'escalated',
      classifier: 'private-name',
      adviceMs: 30,
    }),
  );
  await h.event('session.start', { cwd: '/fixture' });
  const before = structuredClone(h.preferences);
  let reads = 0;
  h.$.session.messages = async () => {
    reads++;
    return [];
  };
  h.$.http.fetch = async () => {
    reads++;
    throw new Error('network');
  };
  const printed = await report(h);
  assert.match(printed, /Cheaper moves: 1.*1 escalated/);
  assert.doesNotMatch(printed, /private-name/);
  assert.deepEqual(h.preferences, before);
  assert.equal(reads, 0);
  h.$.store.get = async () => {
    throw new Error('private-error');
  };
  assert.equal(await report(h), 'Session report could not be read.');
});
