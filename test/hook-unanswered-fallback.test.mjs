import assert from 'node:assert/strict';
import test from 'node:test';
import { replayEffortFirst } from '../lib/replay.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, start, step, traceOf } from './harness.mjs';
import { jevResponse } from './helpers.mjs';

const sonnet = 'claude-sonnet-5-5';
const opus = 'claude-opus-5-5';
const failed = { usage: null, stopReason: null };

async function fixture(routingEngine, autoPolicy) {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ routingEngine, autoPolicy, policy: { reviewEveryRequests: 0 } }));
  answering(h, jevResponse('high', { high: 1 }));
  await start(h);
  return h;
}

for (const autoPolicy of ['classic', 'effort-first']) {
  for (const pinned of [true, false]) {
    test(`${autoPolicy} keeps the responding model after an unanswered fallback (pin: ${pinned})`, async () => {
      const h = await fixture('auto', autoPolicy);
      if (pinned) await h.event('command.run', { command: 'router', args: 'pin high' });
      await drain(
        h.step(step, {
          usage: {
            model: sonnet,
            input_tokens: 10,
            output_tokens: 1,
            cache_read_input_tokens: 0,
            cache_creation_input_tokens: 0,
          },
        }),
      );
      assert.equal(h.requests[0].model, opus);
      const owner = () => (pinned ? h.loop().auto.fallback : h.loop().auto);
      assert.equal(owner().incumbentId, sonnet);
      await drain(h.step({ ...step, index: 1 }, failed));
      assert.equal(h.requests[1].model, step.model);
      assert.equal(h.loop().requests, 2);
      assert.equal(h.loop().suspended, true);
      assert.equal(owner().incumbentId, sonnet);
      assert.equal(owner().incumbent.effort, null);
    });
  }
}

for (const routingEngine of ['auto', 'shadow']) {
  test(`${routingEngine}: an unanswered request cannot authorize external reentry`, async () => {
    const h = await fixture(routingEngine, 'effort-first');
    await drain(h.step(step));
    await h.event('turn.complete', { turnId: 't1' });
    h.settings({ availableModels: [] });
    await h.event('turn.start', { turnId: 'missing', text: 'Try again.' });
    await drain(h.step({ ...step, model: sonnet, turnId: 'missing' }, failed));
    await h.event('turn.complete', { turnId: 'missing' });
    h.settings({});
    await h.event('turn.start', { turnId: 'next', text: 'Continue.' });
    await drain(h.step({ ...step, turnId: 'next' }));
    await h.event('turn.complete', { turnId: 'next' });
    if (routingEngine === 'auto') {
      assert.equal(h.loop().decision.reason, 'same-route');
      assert.equal(h.requests.at(-1).model, opus);
    } else {
      const record = traceOf(h);
      const side = Object.fromEntries(
        record.events
          .filter((e) => e.type === 'request')
          .map((e) => [e.seq, e.operations.map(() => ({ effortPerMessage: false, learned: { models: {} } }))]),
      );
      const result = replayEffortFirst(record, side);
      assert.equal(result.status, 'ok', result.reason);
      assert.equal(result.rows[1].reason, 'no-route-native');
      assert.equal(result.rows[2].reason, 'same-route');
      assert.equal(result.rows[2].pair.model, opus);
    }
  });
}
