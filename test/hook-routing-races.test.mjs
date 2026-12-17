import assert from 'node:assert/strict';
import test from 'node:test';
import { answering, band, CONFIG, controls, drain, harness, JEV_KEY, start, step } from './harness.mjs';
import { jevResponse, user } from './helpers.mjs';

const cancel = {
  band: async (h) => (await band(h)).controls.find((item) => item.key === 'band-unpin').onPress,
  pane: async (h) => {
    const pin = controls(await h.render()).find((item) => item.key === 'pin');
    return () => pin.onSelect('none');
  },
};

for (const [surface, unpin] of Object.entries(cancel)) {
  test(`a freshly mounted ${surface} can cancel a saved pin before session initialization`, async () => {
    const prior = harness(JEV_KEY);
    await start(prior);
    await prior.event('command.run', { command: 'router', args: 'pin low' });
    const h = harness(JEV_KEY, prior.preferences, prior.state);
    const cancelPin = await unpin(h);
    assert.equal(h.view().pendingPin, 'low');
    await cancelPin();
    assert.equal(h.view().pendingPin, null);
  });

  test(`unpin in the ${surface} cancels a captured pin before the decision claims it`, async () => {
    const h = harness(JEV_KEY);
    const calls = answering(h, jevResponse('low', { low: 1 }));
    await start(h);
    await h.event('command.run', { command: 'router', args: 'pin high' });
    const entered = Promise.withResolvers();
    const resume = Promise.withResolvers();
    h.messages(async () => {
      entered.resolve();
      await resume.promise;
      return [user('One edit.')];
    });
    const cancelPin = await unpin(h);
    const pending = drain(h.step(step));
    await entered.promise;
    await cancelPin();
    resume.resolve();
    await pending;
    assert.equal(h.view().pendingPin, null);
    assert.equal(h.loop().decision.pinned, false);
    assert.equal(h.requests[0].model, step.model);
    assert.equal(calls.length, 1);
  });

  test(`unpin in the ${surface} does not acknowledge cancellation of a claimed pin`, async () => {
    const h = harness(JEV_KEY);
    await start(h);
    await h.event('command.run', { command: 'router', args: 'pin high' });
    const { set } = h.$.state;
    const entered = Promise.withResolvers();
    const resume = Promise.withResolvers();
    h.$.state.set = async (ref, value, options) => {
      if (ref.key === 'loops') {
        entered.resolve();
        await resume.promise;
      }
      return set(ref, value, options);
    };
    const cancelPin = await unpin(h);
    const pending = drain(h.step(step));
    await entered.promise;
    await cancelPin();
    const duringWrite = h.view().pendingPin;
    resume.resolve();
    await pending;
    assert.equal(duringWrite, 'high');
    assert.equal(h.requests[0].model, 'claude-opus-5-5');
    assert.equal(h.view().pendingPin, null);
  });
}

for (const autoPolicy of ['classic', 'effort-first']) {
  test(`a failed profile reload fences an in-flight ${autoPolicy} answer`, async () => {
    const h = harness(JEV_KEY);
    h.files.set(CONFIG, JSON.stringify({ routingEngine: 'auto', autoPolicy }));
    const entered = Promise.withResolvers();
    const answer = Promise.withResolvers();
    h.http(() => {
      entered.resolve();
      return answer.promise;
    });
    await start(h);
    const pending = drain(h.step(step));
    await entered.promise;
    h.files.set(CONFIG, '{');
    await h.event('session.start', { cwd: '/fixture' });
    assert.equal(h.view().phase, 'unavailable');
    answer.resolve({ ok: true, status: 200, headers: {}, text: JSON.stringify(jevResponse('high', { high: 1 })) });
    await pending;
    assert.deepEqual(h.requests, [step]);
    assert.equal(h.view().phase, 'unavailable');
    assert.ok(!h.loop()?.auto);
  });
}
