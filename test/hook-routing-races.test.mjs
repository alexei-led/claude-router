import assert from 'node:assert/strict';
import test from 'node:test';
import { answering, band, CONFIG, controls, drain, harness, JEV_KEY, start, step } from './harness.mjs';
import { jevResponse, user } from './helpers.mjs';
import { eachRow } from './table.mjs';

const cancel = {
  band: async (h) => (await band(h)).controls.find((item) => item.key === 'band-unpin').onPress,
  pane: async (h) => {
    const pin = controls(await h.render()).find((item) => item.key === 'pin');
    return () => pin.onSelect('none');
  },
};

test('a freshly mounted surface can cancel a saved pin before initialization', () =>
  eachRow(
    Object.entries(cancel),
    ([surface]) => `a freshly mounted ${surface} can cancel a saved pin before session initialization`,
    async ([, unpin]) => {
      const prior = harness(JEV_KEY);
      await start(prior);
      await prior.event('command.run', { command: 'router', args: 'pin low' });
      const h = harness(JEV_KEY, prior.preferences, prior.state);
      const cancelPin = await unpin(h);
      assert.equal(h.view().pendingPin, 'low');
      await cancelPin();
      assert.equal(h.view().pendingPin, null);
    },
  ));

test('unpin cancels a captured pin before the decision claims it', () =>
  eachRow(
    Object.entries(cancel),
    ([surface]) => `unpin in the ${surface} cancels a captured pin before the decision claims it`,
    async ([, unpin]) => {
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
    },
  ));

test('unpin does not acknowledge cancellation of a claimed pin', () =>
  eachRow(
    Object.entries(cancel),
    ([surface]) => `unpin in the ${surface} does not acknowledge cancellation of a claimed pin`,
    async ([, unpin]) => {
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
      assert.equal(h.requests[0].model, 'claude-opus-5-6');
      assert.equal(h.view().pendingPin, null);
    },
  ));

test('a failed profile reload fences an in-flight answer', () =>
  eachRow(
    ['classic', 'effort-first'],
    (autoPolicy) => `a failed profile reload fences an in-flight ${autoPolicy} answer`,
    async (autoPolicy) => {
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
    },
  ));

test('a stale unpin cannot cancel a newer identical pin', () =>
  eachRow(
    Object.entries(cancel),
    ([surface]) => `a stale ${surface} unpin cannot cancel a newer identical pin`,
    async ([, unpin]) => {
      const h = harness(JEV_KEY);
      await start(h);
      await h.event('command.run', { command: 'router', args: 'pin high' });
      const old = await unpin(h);
      await h.event('command.run', { command: 'router', args: 'pin high' });
      await old();
      assert.equal(h.view().pendingPin, 'high');
      await drain(h.step(step));
      assert.equal(h.loop().decision.pinned, true);
    },
  ));

test('a late unpin view write cannot erase an acknowledged newer pin', async () => {
  const h = harness(JEV_KEY);
  await start(h);
  await h.event('command.run', { command: 'router', args: 'pin high' });
  const old = await cancel.band(h);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const { set } = h.$.state;
  let waiting = true;
  h.$.state.set = async (ref, value, options) => {
    if (waiting && ref.key === 'view' && !value.pendingPin) {
      waiting = false;
      entered.resolve();
      await release.promise;
    }
    return set(ref, value, options);
  };
  const clear = old();
  await entered.promise;
  await h.event('command.run', { command: 'router', args: 'pin high' });
  release.resolve();
  await clear;
  const next = harness(JEV_KEY, h.preferences, h.state);
  await next.event('session.start', { cwd: '/fixture' });
  assert.equal(next.view().pendingPin, 'high');
});

test('a stale pane cancel cannot erase a newer effort change', async () => {
  const h = harness(JEV_KEY);
  answering(h, jevResponse('low', { low: 1 }));
  await start(h);
  await drain(h.step(step));
  await h.event('turn.complete', { turnId: 't1' });
  await h.event('command.run', { command: 'router', args: 'effort up' });
  const old = controls(await h.render()).find((item) => item.key === 'effort-cancel').onPress;
  await h.event('command.run', { command: 'router', args: 'effort down' });
  const newer = h.view().pendingEffort.effort;
  await old();
  assert.equal(h.view().pendingEffort.effort, newer);
});
