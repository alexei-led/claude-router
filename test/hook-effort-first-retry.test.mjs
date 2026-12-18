import assert from 'node:assert/strict';
import test from 'node:test';
import { WIRE_EFFORT_FROM } from '../lib/wire-effort.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, start, step } from './harness.mjs';
import { jevResponse } from './helpers.mjs';

const sonnet = 'claude-sonnet-5-5';
const low = jevResponse('low', { low: 1 });
const high = jevResponse('high', { high: 1 });
const turn = (h, turnId) => h.event('turn.start', { turnId, text: 'Next' });
const command = (h, args) => h.event('command.run', { command: 'router', args });

function fixture(config = {}, previous = undefined) {
  const h = harness(JEV_KEY, previous?.preferences, previous?.state);
  h.version(WIRE_EFFORT_FROM);
  h.files.set(
    CONFIG,
    previous?.files.get(CONFIG) ??
      JSON.stringify({
        routingEngine: 'auto',
        autoPolicy: 'effort-first',
        policy: { reviewEveryRequests: 0 },
        models: {
          haiku: { capability: { medium: 1 } },
          sonnet: { capability: { high: 3 } },
          opus: { capability: { medium: 3, xhigh: 3 } },
        },
        ...config,
      }),
  );
  answering(h, low);
  return h;
}

for (const reload of [false, true]) {
  for (const choice of ['automatic', 'pin high', 'effort up']) {
    test(`classic Auto keeps the second turn's ${choice} choice after a lost reply write${reload ? ' and reload' : ''}`, async () => {
      const pinned = choice !== 'automatic';
      const model = choice === 'effort up' ? step.model : sonnet;
      const h = fixture({ autoPolicy: 'classic' });
      await start(h);
      await drain(h.step(step));
      await h.event('turn.complete', { turnId: step.turnId });
      const previous = h.loop().firstAttempt;
      if (pinned) await command(h, choice);
      else answering(h, high);
      const request = { ...step, turnId: 'second' };
      await turn(h, request.turnId);
      const { set } = h.$.state;
      h.$.state.set = async (ref, value, options) =>
        ref.id === 'main' && value.requests > 1 ? { isSet: false, version: 99 } : set(ref, value, options);
      await drain(h.step(request));
      h.$.state.set = set;
      assert.equal(h.loop().requests, 1);
      assert.deepEqual(h.requests.at(-1), { ...request, model, effort: 'high' });
      const saved = h.loop().firstAttempt;
      const first = h.state.get('loops:first').value;
      const next = reload ? fixture({}, h) : h;
      await drain(next.step({ ...request, index: 1 }));
      assert.deepEqual(next.requests.at(-1), { ...request, index: 1, model, effort: 'high' });
      assert.notEqual(saved, previous);
      assert.equal(saved, first.attempt);
      assert.equal(next.loop().suspended, false);
      assert.equal(next.loop().decision.pinned, pinned);
    });
  }
}
