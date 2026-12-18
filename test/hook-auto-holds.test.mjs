import assert from 'node:assert/strict';
import test from 'node:test';
import { answering, CONFIG, drain, harness, JEV_KEY, start, step } from './harness.mjs';
import { jevResponse } from './helpers.mjs';

const id = 'claude-haiku-5-5';
const settings = (model = id) => ({
  routingEngine: 'auto',
  autoPolicy: 'effort-first',
  policy: { reviewEveryRequests: 0 },
  models: { haiku: { id: model, capability: { medium: 1 } }, sonnet: { capability: { medium: 2, high: 3 } } },
});
const create = (config, previous) => {
  const h = harness(JEV_KEY, previous?.preferences, previous?.state);
  h.files.set(CONFIG, JSON.stringify(config));
  answering(h, jevResponse('low', { low: 1 }));
  return h;
};

for (const [configured, held, native, blocked] of [
  [id, 'haiku', id, true],
  [id, id, 'haiku', true],
  [id, 'haiku[1m]', `${id}[1m]`, true],
  [id, 'haiku', 'haiku[1m]', true],
  ['claude-haiku-4-5', 'haiku', 'claude-haiku-4-5-20251001', true],
  ['claude-haiku-4-5', 'claude-haiku-4-5-20251001', 'haiku', true],
  [id, 'claude-opus-5-5', id, false],
  ['claude-haiku-4-5', 'claude-haiku-4-5-20251002', 'claude-haiku-4-5-20251001', false],
]) {
  test(`reservation conflict held ${held} against native ${native}`, async () => {
    const h = create(settings(configured));
    h.model(configured);
    await start(h);
    await drain(h.step({ ...step, model: configured }));
    await drain(h.step({ ...step, turnId: 'agent', agentId: 'a1', model: held }, { usage: undefined }));
    await h.event('turn.start', { turnId: 'next', text: 'Next' });
    await h.event('command.run', { command: 'router', args: 'pin high' });
    const { set } = h.$.state;
    let injected = false;
    h.$.state.set = async (ref, value, options) => {
      if (!injected && ref.id === 'main') {
        injected = true;
        await h.event('classic.StopFailure', { hook_event_name: 'StopFailure', agent_id: 'a1', error: 'overloaded' });
      }
      return set(ref, value, options);
    };
    const count = h.requests.length;
    const result = await drain(h.step({ ...step, turnId: 'next', model: native }));
    assert.equal(injected, true);
    assert.ok(h.loop().held[held]);
    if (blocked) {
      assert.equal(h.requests.length, count);
      assert.match(result.answer, /No eligible model/);
    } else assert.equal(h.requests.at(-1).model, native);
  });
}

for (const mode of ['auto', 'manual']) {
  for (const policy of ['classic', 'effort-first']) {
    test(`resumed ${mode} ${policy} view read failure respects native exclusion`, async () => {
      const config = { ...settings(), autoPolicy: policy, models: { haiku: { autoUse: { balanced: 'never' } } } };
      const h = create(config);
      await start(h);
      if (mode === 'manual') await h.event('command.run', { command: 'router', args: 'off' });
      const resumed = create(config, h);
      await resumed.event('session.start', { cwd: '/fixture' });
      const get = resumed.$.state.get;
      resumed.$.state.get = async (ref) => {
        if (ref.key === 'view') throw new Error('synthetic view failure');
        return get(ref);
      };
      const incoming = { ...step, index: 1, model: 'haiku' };
      const result = await drain(resumed.step(incoming));
      if (mode === 'auto') {
        assert.equal(resumed.requests.length, 0);
        assert.match(result.answer, /routing mode/i);
      } else assert.deepEqual(resumed.requests, [incoming]);
    });
  }
}

test('resumed Auto with an allowed native alias still passes through a failed view read', async () => {
  const config = settings();
  const h = create(config);
  await start(h);
  const resumed = create(config, h);
  await resumed.event('session.start', { cwd: '/fixture' });
  const get = resumed.$.state.get;
  resumed.$.state.get = async (ref) => {
    if (ref.key === 'view') throw new Error('synthetic view failure');
    return get(ref);
  };
  const incoming = { ...step, index: 1, model: 'haiku' };
  await drain(resumed.step(incoming));
  assert.deepEqual(resumed.requests, [incoming]);
});

for (const held of ['haiku', 'haiku[1m]', id]) {
  test(`a prior agent hold under ${held} excludes the physical model from Auto ranking`, async () => {
    const h = create(settings());
    h.model(id);
    await start(h);
    await drain(h.step(step));
    await drain(h.step({ ...step, turnId: 'agent', agentId: 'a1', model: held }, { usage: undefined }));
    await h.event('classic.StopFailure', { hook_event_name: 'StopFailure', agent_id: 'a1', error: 'overloaded' });
    assert.ok(h.loop().held[held]);
    await h.event('turn.start', { turnId: 'next', text: 'Next' });
    await drain(h.step({ ...step, turnId: 'next' }));
    assert.notEqual(h.requests.at(-1).model, id);
    assert.equal(h.loop().decision.reason, 'forced');
  });
}
