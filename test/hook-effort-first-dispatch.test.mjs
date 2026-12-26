import assert from 'node:assert/strict';
import test from 'node:test';
import { WIRE_EFFORT_FROM } from '../lib/wire-effort.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, start, step } from './harness.mjs';
import { jevResponse } from './helpers.mjs';
import { eachRow } from './table.mjs';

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

test('the cold write cap is rechecked after an effort override learns a second miss', () =>
  eachRow(
    ['classic', 'effort-first'],
    (autoPolicy) => `${autoPolicy} rechecks the cold write cap after an effort override learns a second miss`,
    async (autoPolicy) => {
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
    },
  ));

test('an overtaken step leaves the new pin alone', () =>
  eachRow(
    ['turn.start', 'off/on'],
    (interrupt) => `a step overtaken by ${interrupt} during its first loop read leaves the new pin alone`,
    async (interrupt) => {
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
      assert.equal(h.requests[1].model, 'claude-opus-5-6');
      assert.equal(h.view().pendingPin, null);
    },
  ));

test('a failed first write does not spend an effort override on a tool step', () =>
  eachRow(
    ['classic', 'effort-first'].flatMap((autoPolicy) =>
      ['settings', 'decision write'].map((failed) => [autoPolicy, failed]),
    ),
    ([autoPolicy, failed]) =>
      `${autoPolicy}: a failed first ${failed} does not spend an effort override on a tool step`,
    async ([autoPolicy, failed]) => {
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
      const first = await drain(h.step(request));
      h.$.settings.read = read;
      h.$.state.set = set;
      assert.equal(h.view().pendingEffort?.effort, 'high');
      const follow = { ...request, index: 1 };
      await drain(h.step(follow));
      if (failed === 'decision write' && autoPolicy === 'effort-first') {
        assert.match(first.answer, /No eligible model/);
        assert.deepEqual(h.requests.slice(1), [follow]);
      } else assert.deepEqual(h.requests.slice(1), [request, follow]);
      assert.equal(h.view().pendingEffort?.effort, 'high');
      assert.notEqual(h.loop()?.decision?.reason, 'effort-up');
      await h.event('turn.start', { turnId: 'again', text: 'Try again' });
      await drain(h.step({ ...request, turnId: 'again' }));
      assert.equal(h.requests.at(-1).effort, 'high');
      assert.equal(h.view().pendingEffort, null);
    },
  ));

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

test('an index-zero retry after an abandoned reservation gets its own choice', async () => {
  const h = fixture();
  await start(h);
  const { read } = h.$.settings;
  h.$.settings.read = async () => null;
  await drain(h.step(step));
  h.$.settings.read = read;
  await command(h, 'pin high');
  const delayed = { ...step };
  const { set } = h.$.state;
  h.$.state.set = async (ref, value, options) => {
    if (ref.id === 'main') {
      if (delayed.index === 1) return { isSet: false, version: 9 };
      delayed.index = 1;
    }
    return set(ref, value, options);
  };
  await drain(h.step(delayed));
  h.$.state.set = set;
  assert.equal(h.view().pendingPin, 'high');
  await command(h, 'pin low');
  const event = { ...step };
  await drain(h.step(event));
  assert.equal(h.loop().decision.requestedPin, 'low');
  assert.equal(h.requests.at(-1).model, step.model);
  assert.equal(h.view().pendingPin, null);
});

test('an effort command waits for the prior-state reservation and survives a late correction', () =>
  eachRow(
    ['pin high', 'effort up'],
    (action) => `${action} waits for the prior-state reservation and survives a late tool-step correction`,
    async (action) => {
      const h = fixture({ models: { haiku: { capability: { medium: 1 } } } });
      await start(h);
      await drain(h.step(step));
      await h.event('turn.complete', { turnId: step.turnId });
      await command(h, action);
      const event = { ...step, turnId: 'pending' };
      await h.event('turn.start', { turnId: event.turnId, text: 'New' });
      const before = structuredClone(h.loop().auto);
      const entered = Promise.withResolvers();
      const release = Promise.withResolvers();
      const { set } = h.$.state;
      h.$.state.set = async (ref, value, options) => {
        if (ref.id === 'main' && h.requests.length === 1) {
          entered.resolve();
          await release.promise;
        }
        return set(ref, value, options);
      };
      const pending = drain(h.step(event));
      await entered.promise;
      const sent = h.requests.length;
      const showing = h.view().phase;
      event.index = 1;
      release.resolve();
      await pending;
      assert.equal(sent, 1);
      assert.equal(showing, 'choosing');
      assert.deepEqual(h.requests.at(-1), event);
      assert.deepEqual(h.loop().auto, before);
      assert.equal(h.loop().turnId, step.turnId);
      assert.equal(h.view().pendingPin ?? h.view().pendingEffort?.effort, 'high');
      await h.event('turn.start', { turnId: 'next', text: 'Next' });
      await drain(h.step({ ...step, turnId: 'next' }));
      assert.equal(h.loop().decision.pinned, true);
      assert.equal(h.view().pendingPin, null);
      assert.equal(h.view().pendingEffort, null);
    },
  ));

test('a first-use effort substitution keeps external reentry', () =>
  eachRow(
    [
      ['classic', 'effort-first'],
      ['effort-first', 'classic'],
    ],
    ([from, to]) => `first-use effort substitution keeps external reentry from ${from} to ${to}`,
    async ([from, to]) => {
      const h = fixture({ autoPolicy: from });
      answering(h, jevResponse('low', { low: 0.57, micro: 0.43 }));
      await start(h);
      await command(h, 'off');
      await drain(h.step(step));
      await h.event('turn.complete', { turnId: step.turnId });
      await command(h, 'on');
      await command(h, 'effort up');
      await h.event('turn.start', { turnId: 'override', text: 'Next' });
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
      assert.ok(!h.loop().auto);
      assert.equal(h.loop().decision.beforeEffortExternal, true);
      await h.event('turn.complete', { turnId: 'override' });
      h.files.set(CONFIG, JSON.stringify({ routingEngine: 'auto', autoPolicy: to }));
      await h.event('session.start', { cwd: '/fixture' });
      await h.event('turn.start', { turnId: 'ordinary', text: 'Another' });
      await drain(h.step({ ...step, turnId: 'ordinary' }));
      assert.equal(h.loop().decision.reason, 'reentry');
      assert.equal(h.requests.at(-1).model, step.model);
      assert.equal(h.requests.at(-1).effort, 'high');
      assert.equal(h.loop().auto.state.turn, 1);
    },
  ));

test('a reload cannot reinstall the old profile', () =>
  eachRow(
    ['turn.start', 'lazy step'],
    (source) => `a reload during ${source} cannot reinstall the old profile`,
    async (source) => {
      const h = fixture();
      await h.event('session.start', { cwd: '/fixture' });
      const entered = Promise.withResolvers();
      const release = Promise.withResolvers();
      const id = h.$.session.id;
      h.$.session.id = async () => {
        h.$.session.id = id;
        entered.resolve();
        await release.promise;
        return id();
      };
      const pending =
        source === 'turn.start' ? h.event('turn.start', { turnId: step.turnId, text: 'First' }) : drain(h.step(step));
      await entered.promise;
      h.files.set(CONFIG, JSON.stringify({ routingEngine: 'auto', autoPolicy: 'classic' }));
      await h.event('session.start', { cwd: '/fixture' });
      release.resolve();
      await pending;
      await drain(h.step(step));
      assert.equal(h.loop().decision.auto.policy, undefined);
      assert.equal(h.loop().auto.version, 1);
    },
  ));
