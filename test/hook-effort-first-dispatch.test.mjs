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

test('the cold write cap is rechecked after an effort override learns a second miss', async () => {
  const h = fixture({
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
    [
      ['classic', 'settings'],
      ['effort-first', 'decision write'],
    ],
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
  await drain(h.step({ ...step }));
  assert.equal(h.loop().decision.requestedPin, 'low');
  assert.equal(h.requests.at(-1).model, step.model);
  assert.equal(h.view().pendingPin, null);
});

test('a first-use effort substitution keeps external reentry across a policy change', async () => {
  const h = fixture({ autoPolicy: 'classic' });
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
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'auto', autoPolicy: 'effort-first' }));
  await h.event('session.start', { cwd: '/fixture' });
  await h.event('turn.start', { turnId: 'ordinary', text: 'Another' });
  await drain(h.step({ ...step, turnId: 'ordinary' }));
  assert.equal(h.loop().decision.reason, 'reentry');
  assert.equal(h.requests.at(-1).model, step.model);
  assert.equal(h.requests.at(-1).effort, 'high');
  assert.equal(h.loop().auto.state.turn, 1);
});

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
      const pending = Promise.resolve(
        source === 'turn.start' ? h.event('turn.start', { turnId: step.turnId, text: 'First' }) : drain(h.step(step)),
      );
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

const sonnet = 'claude-sonnet-5-6';

async function boundaryFixture(mode = 'balanced', version = undefined) {
  const h = harness(JEV_KEY);
  if (version) h.version(version);
  h.files.set(
    CONFIG,
    JSON.stringify({
      routingEngine: 'auto',
      autoPolicy: 'effort-first',
      mode,
      policy: { reviewEveryRequests: 0 },
      models: { haiku: { capability: { medium: 1 } }, sonnet: { capability: { medium: 2, high: 3 } } },
    }),
  );
  answering(h, jevResponse('low', { low: 1 }));
  await start(h);
  return h;
}

test('an interrupt sees only committed state at the authorization boundary', () =>
  eachRow(
    ['compact', 'off/on'],
    (interrupt) => `${interrupt} can see only committed state at the authorization boundary`,
    async (interrupt) => {
      const h = await boundaryFixture('quality');
      if (interrupt === 'compact') await command(h, 'pin high');
      const { set } = h.$.state;
      let seen;
      h.$.state.set = async (ref, value, options) => {
        const result = await set(ref, value, options);
        if (ref.id === 'main' && !seen && h.requests.length === 0) {
          seen = structuredClone(h.loop());
          if (interrupt === 'compact') await h.event('session.compact', { trigger: 'manual' });
          else if (interrupt === 'reload') await h.event('session.start', { cwd: '/fixture' });
          else {
            await command(h, 'off');
            await command(h, 'on');
          }
        }
        return result;
      };
      await drain(h.step(step));
      assert.ok(seen);
      assert.deepEqual(h.requests, [step]);
      assert.equal(seen.hasRoutedDecision, false);
      assert.equal(seen.decision, null);
      assert.ok(!seen.auto?.savedPin);
      assert.ok(!h.loop().hasRoutedDecision);
      assert.ok(!h.loop().auto?.savedPin);
      await h.event('turn.start', { turnId: 'next', text: 'Fresh' });
      await drain(h.step({ ...step, turnId: 'next' }));
      if (interrupt === 'compact') assert.equal(h.loop().decision.pinned, true);
      else {
        assert.equal(h.loop().decision.reason, 'startup');
        assert.equal(h.requests.at(-1).model, sonnet);
      }
    },
  ));

test('a same-model agent hold around a reservation prevents dispatch', () =>
  eachRow(
    [
      ['start', 'before'],
      ['continuation', 'after'],
    ],
    ([where, race]) => `a same-model agent hold ${race} the ${where} reservation prevents dispatch`,
    async ([where, race]) => {
      const h = await boundaryFixture();
      await drain(h.step(step));
      await drain(h.step({ ...step, turnId: 'agent', agentId: 'a1' }, { usage: undefined }));
      const original = h.requests.length;
      const event = where === 'start' ? { ...step, turnId: 'next' } : tool;
      if (where === 'start') {
        await h.event('turn.start', { turnId: 'next', text: 'Next' });
        await command(h, 'pin low');
      }
      const { set } = h.$.state;
      let injected = false;
      const fail = () =>
        h.event('classic.StopFailure', { hook_event_name: 'StopFailure', error: 'overloaded', agent_id: 'a1' });
      h.$.state.set = async (ref, value, options) => {
        if (ref.id !== 'main' || injected) return set(ref, value, options);
        injected = true;
        if (race === 'before') await fail();
        const written = await set(ref, value, options);
        if (race === 'after') await fail();
        return written;
      };
      const reply = await drain(h.step(event));
      assert.ok(injected);
      assert.ok(h.loop().held[step.model]);
      assert.equal(h.requests.length, original);
      assert.match(reply.answer, /No eligible model/);
      assert.equal(h.loop().turnId, step.turnId);
      if (where === 'start') assert.equal(h.view().pendingPin, 'low');
    },
  ));

test('a synchronously rejected reservation cannot run the selected model through native fallback', async () => {
  const h = await boundaryFixture();
  const { set } = h.$.state;
  h.$.state.set = (ref, value, options) => {
    if (ref.id === 'main') throw new Error('revision unavailable');
    return set(ref, value, options);
  };
  const reply = await drain(h.step(step));
  assert.deepEqual(h.requests, []);
  assert.match(reply.answer, /No eligible model/);
});

test('startup after a competing hold defeats pin publication', () =>
  eachRow(
    ['after reload', 'after a native prefix and reload', 'after clear'],
    (recovery) => `startup after a competing hold defeats pin publication: ${recovery}`,
    async (recovery) => {
      const version = recovery === 'after reload' ? undefined : WIRE_EFFORT_FROM;
      const h = await boundaryFixture('quality', version);
      await command(h, 'pin high');
      const { set } = h.$.state;
      const held = { 'claude-opus-5-6': { until: Date.now() + 60000 } };
      let won;
      h.$.state.set = async (ref, value, options) => {
        if (ref.id === 'main' && value.decision?.pinned && !won) won = await set(ref, { ...h.loop(), held }, options);
        return set(ref, value, options);
      };
      await drain(h.step(step));
      assert.equal(won?.isSet, true);
      assert.equal(h.requests[0].model, sonnet);
      assert.equal(h.view().pendingPin, null);
      assert.equal(h.state.get('loops:main').version, won.version);
      assert.equal(h.loop().hasRoutedDecision, false);
      assert.deepEqual(h.loop().held, held);
      h.$.state.set = set;
      if (recovery === 'after a native prefix and reload') {
        const { read } = h.$.settings;
        h.$.settings.read = async () => null;
        await turn(h, 'gap');
        await drain(h.step({ ...step, turnId: 'gap' }));
        h.$.settings.read = read;
      }
      if (recovery === 'after clear') {
        await h.event('session.end', { reason: 'clear' });
        h.clear();
      }
      const reload = recovery.includes('reload');
      const next = reload ? harness(JEV_KEY, h.preferences, h.state) : h;
      if (reload) {
        if (version) next.version(version);
        next.files.set(CONFIG, h.files.get(CONFIG));
        answering(next, jevResponse('low', { low: 1 }));
        await next.event('session.start', { cwd: '/fixture' });
      }
      await next.event('turn.start', { turnId: 'ordinary', text: 'Next' });
      await drain(next.step({ ...step, turnId: 'ordinary' }));
      if (recovery === 'after clear') {
        assert.equal(next.loop().decision.reason, 'startup');
        assert.equal(next.requests.at(-1).model, sonnet);
        return;
      }
      assert.equal(next.loop().decision.reason, 'no-evidence');
      assert.equal(next.requests.at(-1).model, step.model);
      assert.deepEqual(next.loop().held, held);
    },
  ));

const high = jevResponse('high', { high: 1 });
const turn = (h, turnId) => h.event('turn.start', { turnId, text: 'Next' });

function retryFixture(config = {}, previous = undefined) {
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
    [
      [false, 'automatic'],
      [true, 'pin high'],
      [false, 'effort up'],
    ],
    ([reload, choice]) =>
      `classic Auto keeps the second turn's ${choice} choice after a lost reply write${reload ? ' and reload' : ''}`,
    async ([reload, choice]) => {
      const pinned = choice !== 'automatic';
      const model = choice === 'effort up' ? step.model : sonnet;
      const h = retryFixture({ autoPolicy: 'classic' });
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
      const next = reload ? retryFixture({}, h) : h;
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

test('a classic index-zero retry keeps its pinned pair when the retry reply write loses', async () => {
  const h = retryFixture({ autoPolicy: 'classic' });
  await start(h);
  await command(h, 'pin high');
  await drain(h.step(step));
  const { set } = h.$.state;
  h.$.state.set = async (ref, value, options) =>
    ref.id === 'main' && value.requests > 1 ? { isSet: false, version: 99 } : set(ref, value, options);
  await drain(h.step(step));
  assert.equal(h.loop().requests, 1);
  assert.equal(h.requests.at(-1).model, sonnet);
  const next = retryFixture({}, h);
  await drain(next.step({ ...step, index: 1 }));
  assert.deepEqual(next.requests, [{ ...step, index: 1, model: sonnet, effort: 'high' }]);
});

test('a failed index-zero FIRST read preserves suspension', () =>
  eachRow(
    [
      ['classic', 'throw'],
      ['effort-first', 'reject'],
    ],
    ([autoPolicy, failure]) => `${autoPolicy} preserves suspension when an index-zero FIRST read fails: ${failure}`,
    async ([autoPolicy, failure]) => {
      const h = retryFixture({ autoPolicy });
      await start(h);
      await command(h, 'pin high');
      const { set } = h.$.state;
      h.$.state.set = async (ref, value, options) =>
        ref.id === 'main' && value.requests > 0 ? { isSet: false, version: 99 } : set(ref, value, options);
      await drain(h.step(step, { usage: { model: 'claude-opus-5-6' } }));
      assert.equal(h.loop().suspended, false);
      const first = structuredClone(h.state.get('loops:first'));
      assert.equal(first.value.suspended, true);
      const next = retryFixture({}, h);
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

test('a FIRST read defers or allows a pending first pin', () =>
  eachRow(
    [false, true],
    (failure) =>
      `a ${failure ? 'failed' : 'successful, empty'} FIRST read ${failure ? 'defers' : 'allows'} a pending first pin`,
    async (failure) => {
      const h = retryFixture();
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

const opus = 'claude-opus-5-6';

function nativeFixture(previous) {
  const h = harness(JEV_KEY, previous?.preferences, previous?.state);
  h.version(WIRE_EFFORT_FROM);
  h.files.set(
    CONFIG,
    JSON.stringify({
      routingEngine: 'auto',
      autoPolicy: 'effort-first',
      models: {
        haiku: {},
        sonnet: { capability: { high: 3 } },
        opus: { efforts: ['xhigh'], capability: { xhigh: 3 } },
      },
      policy: { reviewEveryRequests: 0 },
    }),
  );
  return h;
}

async function pinned(h) {
  await start(h);
  await h.event('command.run', { command: 'router', args: 'pin high' });
  await drain(h.step(step));
  assert.equal(h.requests[0].model, sonnet);
  assert.equal(h.requests[0].effort, 'high');
}

test('the usage record keeps a matched effort and omits a substituted one', () =>
  eachRow(
    [sonnet, step.model],
    (served) => `the usage record ${served === sonnet ? 'retains matched' : 'omits substituted'} effort`,
    async (served) => {
      const h = nativeFixture();
      await start(h);
      await h.event('command.run', { command: 'router', args: 'pin high' });
      await drain(
        h.step(step, {
          usage: {
            model: served,
            input_tokens: 100,
            cache_read_input_tokens: 800,
            cache_creation_input_tokens: 200,
            output_tokens: 10,
          },
        }),
      );
      const expected = `${served}@${served === sonnet ? 'high' : 'session'}`;
      assert.equal(h.view().usageLive.at(-1).cell.split('|').at(-1), expected);
      assert.equal(h.view().effort, 'high');
      await h.event('turn.complete', { turnId: step.turnId });
      const day = Object.values(h.preferences.get('usage:v1:s1').days)[0];
      assert.deepEqual(
        Object.keys({ ...day.cells, ...day.uncompared }).map((key) => key.split('|').at(-1)),
        [expected],
      );
    },
  ));

test('native fallback keeps the original event and observes only known effort', () =>
  eachRow(
    [
      ['held', 'high'],
      ['missing', null],
      ['per-step', 'medium'],
    ],
    ([scenario]) => `native fallback keeps the original event and observes only known effort: ${scenario}`,
    async ([scenario, expected]) => {
      const h = nativeFixture();
      await pinned(h);
      h.settings({ availableModels: ['opus'] });
      if (scenario === 'per-step') h.settings({ availableModels: [] });
      if (scenario === 'missing' || scenario === 'per-step') {
        if (scenario === 'missing') h.state.delete('loops:first');
        else h.env.set('CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS', '1');
        await h.event('session.start', { cwd: '/fixture' });
      }
      await drain(h.step(tool));
      assert.deepEqual(h.requests[1], tool);
      assert.equal(h.view().effort, expected);
      assert.equal(h.view().delegatedEffort, expected);
      assert.equal(h.loop().lastRequest.effort, expected);
      assert.equal(h.loop().auto.fallback.incumbent.effort, expected);
      assert.equal(h.loop().auto.fallback.servedRoute, `${step.model}@${expected ?? 'session'}`);
      await h.event('turn.complete', { turnId: step.turnId });
      assert.equal(h.state.get('lines:rl-t1').value.effort, expected);
      if (scenario === 'held') {
        const row = h.preferences.get('decisions:v1:s1').rows.findLast((item) => item.kind === 'observed');
        const route = `${tool.model}@${expected ?? 'session'}`;
        assert.equal(row.route, route);
        assert.equal(row.auto.outcome, 'no-route');
        assert.equal(row.auto.route, null);
        const recent = await h.event('command.run', { command: 'router', args: 'decisions' });
        assert.ok(recent.text.includes(route));
      }
    },
  ));

test('a matching native fallback survives a lost reply write and reload', async () => {
  const h = nativeFixture();
  await pinned(h);
  const { set } = h.$.state;
  h.$.state.set = async (ref, value, options) =>
    ref.id === 'main' ? { isSet: false, version: 99 } : set(ref, value, options);
  const fallback = { ...tool, model: opus };
  await drain(h.step(fallback));
  h.$.state.set = set;
  assert.deepEqual(h.requests[1], fallback);
  assert.equal(h.view().actualModel, opus);
  assert.equal(h.view().effort, null, 'Opus only lists xhigh, not the held high');
  assert.equal(h.loop().suspended, false);
  const next = nativeFixture(h);
  const echo = { ...tool, index: 2, effort: 17 };
  await drain(next.step(echo));
  assert.deepEqual(next.requests.at(-1), echo);
  assert.equal(next.loop().suspended, true);
});
