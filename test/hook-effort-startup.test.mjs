import assert from 'node:assert/strict';
import test from 'node:test';
import { answering, CONFIG, drain, harness, JEV_KEY, start, step } from './harness.mjs';
import { jevResponse } from './helpers.mjs';
import { eachRow } from './table.mjs';

function setup() {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'auto', policy: { reviewEveryRequests: 0 } }));
  return h;
}

test('Auto restores the manual incumbent after one-turn effort changes', () =>
  eachRow(
    [1, 2],
    (overrides) => `Auto restores the manual incumbent after one-turn effort changes (count: ${overrides})`,
    async (overrides) => {
      const h = setup();
      answering(h, jevResponse('low', { low: 1 }));
      await start(h);
      await h.event('command.run', { command: 'router', args: 'off' });
      await drain(h.step(step)); // Native medium response while routing is off.
      await h.event('turn.complete', { turnId: step.turnId });
      await h.event('command.run', { command: 'router', args: 'on' });
      assert.equal(h.requests[0].effort, 'medium');
      for (let index = 0; index < overrides; index++) {
        const turnId = `override-${index}`;
        await h.event('command.run', { command: 'router', args: 'effort up' });
        await h.event('turn.start', { turnId, text: 'Synthetic continuation.' });
        await drain(h.step({ ...step, turnId }));
        assert.equal(h.requests.at(-1).effort, index === 0 ? 'high' : 'xhigh');
        assert.equal(h.loop().hasRoutedDecision, true);
        await h.event('turn.complete', { turnId });
      }
      answering(h, jevResponse('low', { low: 0.57, micro: 0.43 }));
      await h.event('turn.start', { turnId: 'ordinary', text: 'Synthetic continuation.' });
      await drain(h.step({ ...step, turnId: 'ordinary' }));
      assert.equal(h.requests.at(-1).effort, 'medium', 'ordinary low advice must not reuse startup mass-1 upgrade');
      assert.deepEqual(h.loop().auto.incumbent, { model: 'haiku', effort: 'medium' });
      assert.deepEqual(h.loop().auto.state.votes, [1]);
    },
  ));

test('an initialized Auto incumbent and votes survive an effort override', async () => {
  const h = setup();
  answering(h, jevResponse('low', { low: 1 }));
  await start(h);
  await drain(h.step(step));
  const previous = structuredClone({ incumbent: h.loop().auto.incumbent, votes: h.loop().auto.state.votes });
  await h.event('turn.complete', { turnId: step.turnId });
  await h.event('command.run', { command: 'router', args: 'effort up' });
  await h.event('turn.start', { turnId: 'override', text: 'Synthetic continuation.' });
  await drain(h.step({ ...step, turnId: 'override' }));
  assert.deepEqual(h.loop().auto.incumbent, previous.incumbent);
  assert.deepEqual(h.loop().auto.state.votes, previous.votes);
  await h.event('turn.complete', { turnId: 'override' });
});
