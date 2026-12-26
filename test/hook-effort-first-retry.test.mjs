import assert from 'node:assert/strict';
import test from 'node:test';
import { WIRE_EFFORT_FROM } from '../lib/wire-effort.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, start, step } from './harness.mjs';
import { jevResponse } from './helpers.mjs';
import { eachRow } from './table.mjs';

const sonnet = 'claude-sonnet-5-6';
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

test("classic Auto keeps the second turn's choice after a lost reply write", () =>
  eachRow(
    [false, true].flatMap((reload) => ['automatic', 'pin high', 'effort up'].map((choice) => [reload, choice])),
    ([reload, choice]) =>
      `classic Auto keeps the second turn's ${choice} choice after a lost reply write${reload ? ' and reload' : ''}`,
    async ([reload, choice]) => {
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
    },
  ));

function unreadable(h, failure) {
  const { get } = h.$.state;
  h.$.state.get = (ref) => {
    if (ref.id !== 'first') return get(ref);
    h.$.state.get = get;
    if (failure === 'throw') throw new Error('synthetic read failure');
    return Promise.reject(new Error('synthetic read failure'));
  };
}

test('a failed index-zero FIRST read preserves suspension', () =>
  eachRow(
    ['classic', 'effort-first'].flatMap((autoPolicy) => ['throw', 'reject'].map((failure) => [autoPolicy, failure])),
    ([autoPolicy, failure]) => `${autoPolicy} preserves suspension when an index-zero FIRST read fails: ${failure}`,
    async ([autoPolicy, failure]) => {
      const h = fixture({ autoPolicy });
      await start(h);
      await command(h, 'pin high');
      const { set } = h.$.state;
      h.$.state.set = async (ref, value, options) =>
        ref.id === 'main' && value.requests > 0 ? { isSet: false, version: 99 } : set(ref, value, options);
      await drain(h.step(step, { usage: { model: 'claude-opus-5-6' } }));
      assert.equal(h.loop().suspended, false);
      const first = structuredClone(h.state.get('loops:first'));
      assert.equal(first.value.suspended, true);
      const next = fixture({}, h);
      await next.event('session.start', { cwd: '/fixture' });
      await command(next, 'pin low');
      const main = structuredClone(next.state.get('loops:main'));
      unreadable(next, failure);
      await drain(next.step(step, { stopReason: null, usage: null }));
      assert.deepEqual(next.requests, [step]);
      assert.deepEqual(next.state.get('loops:first'), first);
      assert.deepEqual(next.state.get('loops:main'), main);
      assert.equal(next.view().pendingPin, 'low');
      await drain(next.step(step));
      assert.deepEqual(next.requests, [step, step]);
      assert.equal(next.loop().suspended, true);
      assert.equal(next.view().pendingPin, 'low');
      await turn(next, 'fresh');
      await drain(next.step({ ...step, turnId: 'fresh' }));
      assert.equal(next.loop().decision.requestedPin, 'low');
      assert.equal(next.view().pendingPin, null);
    },
  ));

test('an unreadable dispatch record cannot grant startup after a competing hold won publication', async () => {
  const h = fixture({ mode: 'quality' });
  await start(h);
  await command(h, 'pin high');
  const { set } = h.$.state;
  let won;
  h.$.state.set = async (ref, value, options) => {
    if (ref.id === 'main' && value.decision?.pinned && !won)
      won = await set(ref, { ...h.loop(), held: { 'claude-opus-5-6': { until: Date.now() + 60000 } } }, options);
    return set(ref, value, options);
  };
  await drain(h.step(step));
  assert.equal(won?.isSet, true);
  assert.equal(h.loop().hasRoutedDecision, false);
  const first = structuredClone(h.state.get('loops:first'));
  assert.equal(first.value.startupSpent, true);
  const next = fixture({}, h);
  const calls = answering(next, low);
  await turn(next, 'uncertain');
  unreadable(next, 'reject');
  const incoming = { ...step, turnId: 'uncertain' };
  await drain(next.step(incoming));
  assert.deepEqual(next.requests, [incoming]);
  assert.equal(calls.length, 0);
  assert.deepEqual(next.state.get('loops:first'), first);
  assert.equal(next.state.get('loops:main').version, won.version);
  await turn(next, 'verified');
  await drain(next.step({ ...step, turnId: 'verified' }));
  assert.equal(next.loop().decision.reason, 'no-evidence');
  assert.equal(next.requests.at(-1).model, step.model);
});

test('a FIRST read defers or allows a pending first pin', () =>
  eachRow(
    [false, true],
    (failure) =>
      `a ${failure ? 'failed' : 'successful, empty'} FIRST read ${failure ? 'defers' : 'allows'} a pending first pin`,
    async (failure) => {
      const h = fixture();
      await start(h);
      await command(h, 'pin high');
      if (failure) unreadable(h, 'reject');
      await drain(h.step(step));
      if (failure) {
        assert.deepEqual(h.requests, [step]);
        assert.equal(h.state.has('loops:first'), false);
        assert.equal(h.view().pendingPin, 'high');
        await turn(h, 'retry');
        await drain(h.step({ ...step, turnId: 'retry' }));
      }
      assert.equal(h.requests.at(-1).model, sonnet);
      assert.equal(h.loop().decision.requestedPin, 'high');
      assert.equal(h.view().pendingPin, null);
    },
  ));

test('a classic index-zero retry keeps its pinned pair when the retry reply write loses', async () => {
  const h = fixture({ autoPolicy: 'classic' });
  await start(h);
  await command(h, 'pin high');
  await drain(h.step(step));
  const { set } = h.$.state;
  h.$.state.set = async (ref, value, options) =>
    ref.id === 'main' && value.requests > 1 ? { isSet: false, version: 99 } : set(ref, value, options);
  await drain(h.step(step));
  assert.equal(h.loop().requests, 1);
  assert.equal(h.requests.at(-1).model, sonnet);
  const next = fixture({}, h);
  await drain(next.step({ ...step, index: 1 }));
  assert.deepEqual(next.requests, [{ ...step, index: 1, model: sonnet, effort: 'high' }]);
});
