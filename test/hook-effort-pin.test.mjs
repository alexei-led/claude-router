import assert from 'node:assert/strict';
import test from 'node:test';
import { answering, CONFIG, drain, harness, JEV_KEY, start, step } from './harness.mjs';
import { jevResponse } from './helpers.mjs';

test('an effort turn after an Auto tier pin clears its saved checkpoint and starts a physical checkpoint', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'auto', policy: { reviewEveryRequests: 0 } }));
  answering(h, jevResponse('low', { low: 1 }));
  await start(h);
  await h.event('command.run', { command: 'router', args: 'pin low' });
  await drain(h.step(step));
  await h.event('turn.complete', { turnId: step.turnId });
  await h.event('command.run', { command: 'router', args: 'effort up' });
  const id = 'effort-after-pin';
  await h.event('turn.start', { turnId: id, text: 'Synthetic continuation.' });
  await drain(h.step({ ...step, turnId: id }));
  assert.equal(h.loop().decision.reason, 'effort-up');
  assert.equal(h.loop().auto.savedPin, null);
  assert.equal(h.loop().switchedAt.requests, h.loop().requests);
});

test('a first-use effort substitution gives the next ordinary Auto decision external provenance', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'auto', policy: { reviewEveryRequests: 0 } }));
  answering(h, jevResponse('low', { low: 0.57, micro: 0.43 }));
  await start(h);
  await h.event('command.run', { command: 'router', args: 'off' });
  await drain(h.step(step));
  await h.event('turn.complete', { turnId: step.turnId });
  await h.event('command.run', { command: 'router', args: 'on' });
  await h.event('command.run', { command: 'router', args: 'effort up' });
  await h.event('turn.start', { turnId: 'override', text: 'Synthetic continuation.' });
  await drain(
    h.step(
      { ...step, turnId: 'override' },
      {
        usage: {
          model: 'claude-sonnet-5-6',
          input_tokens: 100,
          cache_read_input_tokens: 800,
          cache_creation_input_tokens: 200,
          output_tokens: 10,
        },
      },
    ),
  );
  assert.equal(h.loop().lastRequest.effort, null);
  await h.event('turn.complete', { turnId: 'override' });
  await h.event('turn.start', { turnId: 'ordinary', text: 'Synthetic task.' });
  await drain(h.step({ ...step, turnId: 'ordinary' }));
  assert.equal(h.loop().decision.reason, 'reentry');
  assert.equal(h.requests.at(-1).model, step.model);
});
