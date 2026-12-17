import assert from 'node:assert/strict';
import test from 'node:test';
import { WIRE_EFFORT_FROM } from '../lib/wire-effort.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, start, step } from './harness.mjs';
import { jevResponse } from './helpers.mjs';

const command = (h, args) => h.event('command.run', { command: 'router', args });
const low = jevResponse('low', { low: 1 });
const tool = { ...step, index: 1, messageCount: 3 };

function fixture(config = {}) {
  const h = harness(JEV_KEY);
  h.version(WIRE_EFFORT_FROM);
  h.files.set(
    CONFIG,
    JSON.stringify({
      routingEngine: 'auto',
      autoPolicy: 'effort-first',
      policy: { reviewEveryRequests: 0 },
      ...config,
    }),
  );
  answering(h, low);
  return h;
}

for (const autoPolicy of ['classic', 'effort-first']) {
  test(`${autoPolicy} rechecks the cold write cap after an effort override learns a second miss`, async () => {
    const h = fixture({
      autoPolicy,
      models: { haiku: { input: 10, billing: 'credits' } },
      cache: { mode: 'automatic', effortScope: 'shared', lifetimeMs: 3600000 },
      policy: { reviewEveryRequests: 0, cashCapUsd: 0 },
    });
    h.settings({ availableModels: ['haiku'] });
    const miss = {
      usage: {
        model: step.model,
        input_tokens: 1000,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
        output_tokens: 10,
      },
    };
    await start(h);
    await drain(h.step(step, miss));
    await drain(h.step(tool, miss));
    await h.event('turn.complete', { turnId: step.turnId });
    await command(h, 'effort up');
    await h.event('turn.start', { turnId: 'override', text: 'Next' });
    const request = { ...step, turnId: 'override', messageCount: 4 };
    await drain(h.step(request, miss));
    assert.equal(h.requests.at(-1).effort, 'high');
    assert.equal(h.loop().decision.reason, 'effort-up');
    // The first observed miss still gives a warm estimate. The second drops it below half.
    await drain(h.step({ ...request, index: 1 }, miss));
    assert.equal(h.requests.at(-1).effort, 'medium');
    assert.equal(h.loop().decision.reason, 'effort-unavailable');
  });
}

for (const interrupt of ['turn.start', 'off/on']) {
  test(`a step overtaken by ${interrupt} during its first loop read leaves the new pin alone`, async () => {
    const h = fixture();
    await start(h);
    const entered = Promise.withResolvers();
    const resume = Promise.withResolvers();
    const { get } = h.$.state;
    h.$.state.get = async (ref) => {
      const snapshot = await get(ref);
      if (ref.id === 'main') {
        h.$.state.get = get;
        entered.resolve();
        await resume.promise;
      }
      return snapshot;
    };
    const old = drain(h.step(step));
    await entered.promise;
    const replacement = { ...step, turnId: 'replacement' };
    if (interrupt === 'turn.start') await h.event('turn.start', { turnId: 'replacement', text: 'Next' });
    else {
      await command(h, 'off');
      await command(h, 'on');
    }
    await command(h, 'pin high');
    resume.resolve();
    await old;
    assert.deepEqual(h.requests, [step]);
    assert.equal(h.view().pendingPin, 'high');
    assert.ok(!h.loop()?.hasRoutedDecision);
    if (interrupt !== 'turn.start') await h.event('turn.start', { turnId: 'replacement', text: 'Next' });
    await drain(h.step(replacement));
    assert.equal(h.requests[1].model, 'claude-opus-5-5');
    assert.equal(h.view().pendingPin, null);
  });
}

for (const autoPolicy of ['classic', 'effort-first']) {
  for (const failed of ['settings', 'decision write']) {
    test(`${autoPolicy}: a failed first ${failed} does not spend an effort override on a tool step`, async () => {
      const h = fixture({ autoPolicy, models: { haiku: { capability: { medium: 1 } } } });
      await start(h);
      await drain(h.step(step));
      await h.event('turn.complete', { turnId: step.turnId });
      await command(h, 'effort up');
      const request = { ...step, turnId: 'miss' };
      await h.event('turn.start', { turnId: 'miss', text: 'Next' });
      const { set } = h.$.state;
      const { read } = h.$.settings;
      if (failed === 'settings') h.$.settings.read = async () => null;
      else
        h.$.state.set = async (ref, value, options) =>
          ref.id === 'main' ? { isSet: false, version: 99 } : set(ref, value, options);
      await drain(h.step(request));
      h.$.settings.read = read;
      h.$.state.set = set;
      assert.equal(h.view().pendingEffort?.effort, 'high');
      const follow = { ...request, index: 1 };
      await drain(h.step(follow));
      assert.deepEqual(h.requests.slice(1), [request, follow]);
      assert.equal(h.view().pendingEffort?.effort, 'high');
      assert.notEqual(h.loop()?.decision?.reason, 'effort-up');
      await h.event('turn.start', { turnId: 'again', text: 'Try again' });
      await drain(h.step({ ...request, turnId: 'again' }));
      assert.equal(h.requests.at(-1).effort, 'high');
      assert.equal(h.view().pendingEffort, null);
    });
  }
}

test('a hold discovered at the last check cannot consume a delayed effort override', async () => {
  const h = fixture({ models: { haiku: { capability: { medium: 1 } } } });
  await start(h);
  await drain(h.step(step));
  await h.event('turn.complete', { turnId: step.turnId });
  await command(h, 'effort up');
  const event = { ...step, turnId: 'retry' };
  await h.event('turn.start', { turnId: event.turnId, text: 'Another' });
  const { read } = h.$.settings;
  h.$.settings.read = async () => null;
  await drain(h.step({ ...event }));
  h.$.settings.read = read;
  const { set } = h.$.state;
  h.$.state.set = async (ref, value, options) => {
    const result = await set(ref, value, options);
    if (ref.id === 'main') event.index = 1;
    return result;
  };
  await drain(h.step(event));
  assert.deepEqual(h.requests.at(-1), event);
  assert.equal(h.view().pendingEffort?.effort, 'high');
  assert.notEqual(h.loop().decision.reason, 'effort-up');
});
