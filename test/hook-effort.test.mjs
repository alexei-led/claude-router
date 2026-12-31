import assert from 'node:assert/strict';
import test from 'node:test';
import { renderBand } from '../lib/band.mjs';
import { DEFAULTS, EFFORTS } from '../lib/config.mjs';
import { bindEffort } from '../lib/effort-override.mjs';
import { effortRoute } from '../lib/effort-route.mjs';
import { evaluateReplay, replayAuto, replayEffortFirst, replayTable } from '../lib/replay.mjs';
import { TRACE_PREFIX, usableTrace } from '../lib/replay-trace.mjs';
import { holdWireEffort, WIRE_EFFORT_FROM, wireEffortSupported, wireHoldOf } from '../lib/wire-effort.mjs';
import {
  answering,
  band,
  CONFIG,
  drain,
  ELEMENTS,
  harness,
  JEV_KEY,
  quiet,
  shadowHarness,
  start,
  step,
  substituted,
  texts,
  traceOf,
} from './harness.mjs';
import { assistant, jevResponse, sessionOf, toolResult, user } from './helpers.mjs';
import { eachRow } from './table.mjs';

test('the next effort is sent and recorded on the model that actually replied', () =>
  eachRow(
    ['table', 'auto'],
    (engine) => `${engine} sends and records the next effort on the model that actually replied`,
    async (engine) => {
      const h = harness(JEV_KEY);
      h.files.set(CONFIG, JSON.stringify({ routingEngine: engine }));
      answering(h, jevResponse('low', { low: 1 }));
      await start(h);
      await h.event('command.run', { command: 'router', args: 'pin low' });
      await drain(h.step(step));
      const first = h.requests[0];
      assert.ok(first && EFFORTS.includes(first.effort));
      const down = EFFORTS.indexOf(first.effort) > 0;
      const target = EFFORTS[EFFORTS.indexOf(first.effort) + (down ? -1 : 1)];
      await h.event('turn.complete', { turnId: 't1' });
      const answer = await h.event('command.run', { command: 'router', args: `effort ${down ? 'down' : 'up'}` });
      assert.match(answer.text, new RegExp(`\\b${target}\\b`, 'i'));

      const firstOverride = { ...step, turnId: 't2' };
      await h.event('turn.start', { turnId: 't2', text: 'Synthetic continuation.' });
      await drain(
        h.step(firstOverride, {
          usage: {
            model: first.model,
            input_tokens: 321,
            cache_read_input_tokens: 43,
            cache_creation_input_tokens: 17,
            output_tokens: 29,
          },
        }),
      );
      assert.equal(h.requests[1].model, first.model);
      assert.equal(h.requests[1].effort, target);
      assert.equal(h.loop().lastRequest.effort, target);
      assert.equal(h.loop().lastRequest.cacheReadTokens, 43);
      assert.equal(Object.values(h.loop().models).find((entry) => entry.prefixTokens === 60)?.prefixTokens, 60);

      await drain(
        h.step(
          { ...firstOverride, index: 1 },
          {
            usage: {
              model: first.model,
              input_tokens: 654,
              cache_read_input_tokens: 23,
              cache_creation_input_tokens: 11,
              output_tokens: 31,
            },
          },
        ),
      );
      assert.equal(h.requests[2].model, first.model);
      assert.equal(h.requests[2].effort, target);
      assert.equal(h.loop().lastRequest.effort, target);
      assert.equal(h.loop().lastRequest.cacheReadTokens, 23);
      assert.equal(Object.values(h.loop().models).find((entry) => entry.prefixTokens === 34)?.prefixTokens, 34);

      await h.event('turn.complete', { turnId: 't2' });
      const usage = sessionOf(h);
      assert.equal(usage.replies, 3);
      const cell = Object.entries(usage.cells).find(([key]) => key.endsWith(`${first.model}@${target}`));
      assert.ok(cell, 'effort replies have a usage cell keyed by the requested model and effort');
      assert.equal(cell[1][0], 2);
      assert.equal(cell[1][6], 321 + 43 + 17 + 654 + 23 + 11);
      assert.equal(cell[1][7], 43 + 23);
      assert.equal(cell[1][8], 29 + 31);
    },
  ));

test('pin replacement and cancel leave the newer pin intact, and off clears a queued effort', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, '{}');
  answering(h, jevResponse('low', { low: 1 }));
  await start(h);
  await h.event('command.run', { command: 'router', args: 'pin low' });
  await drain(h.step(step));
  await h.event('turn.complete', { turnId: 't1' });
  await h.event('command.run', { command: 'router', args: 'effort down' });
  assert.ok(h.view().pendingEffort);
  await h.event('command.run', { command: 'router', args: 'pin high' });
  assert.equal(h.view().pendingEffort, null);
  await h.event('command.run', { command: 'router', args: 'effort cancel' });
  assert.equal(h.view().pendingPin, 'high');
  await h.event('command.run', { command: 'router', args: 'effort down' });
  assert.equal(h.view().pendingPin, null);
  await h.event('command.run', { command: 'router', args: 'off' });
  assert.equal(h.view().pendingEffort, null);
});

test('a held effort model is refused without selecting a stand-in', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, '{}');
  answering(h, jevResponse('low', { low: 1 }));
  await start(h);
  await h.event('command.run', { command: 'router', args: 'pin low' });
  await drain(h.step(step));
  await h.event('turn.complete', { turnId: 't1' });
  await h.event('command.run', { command: 'router', args: 'effort down' });
  const model = h.requests[0].model;
  const stored = h.state.get('loops:main');
  h.state.set('loops:main', {
    ...stored,
    value: { ...stored.value, held: { [model]: { until: Date.now() + 600000, cause: 'rate-limit' } } },
  });
  await h.event('turn.start', { turnId: 't2', text: 'Synthetic continuation.' });
  await drain(h.step({ ...step, turnId: 't2' }));
  assert.equal(h.requests.length, 2);
  assert.equal(h.requests[1].model, step.model);
  assert.equal(h.view().reason, 'effort-unavailable');
});

test('an effort decision interrupted during its write keeps the pending intent', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, '{}');
  answering(h, jevResponse('low', { low: 1 }));
  await start(h);
  await h.event('command.run', { command: 'router', args: 'pin low' });
  await drain(h.step(step));
  await h.event('turn.complete', { turnId: 't1' });
  await h.event('command.run', { command: 'router', args: 'effort down' });
  await h.event('turn.start', { turnId: 't2', text: 'Synthetic continuation.' });
  const set = h.$.state.set;
  let release;
  h.$.state.set = async (ref, value, options) => {
    if (ref.key === 'loops' && !release) await new Promise((resolve) => (release = resolve));
    return set(ref, value, options);
  };
  const pending = drain(h.step({ ...step, turnId: 't2' }));
  for (let i = 0; i < 100 && !release; i++) await Promise.resolve();
  assert.ok(release);
  h.$.state.set = set;
  await h.event('turn.complete', { turnId: 't2' });
  release();
  await pending;
  assert.ok(h.view().pendingEffort);
});

test('a lost decision write does not consume the queued effort', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, '{}');
  answering(h, jevResponse('low', { low: 1 }));
  await start(h);
  await h.event('command.run', { command: 'router', args: 'pin low' });
  await drain(h.step(step));
  await h.event('turn.complete', { turnId: 't1' });
  await h.event('command.run', { command: 'router', args: 'effort down' });
  await h.event('turn.start', { turnId: 't2', text: 'Synthetic continuation.' });
  const set = h.$.state.set;
  let refused = false;
  h.$.state.set = async (ref, value, options) => {
    if (ref.key === 'loops' && value?.decision?.effortOverride && !refused) {
      refused = true;
      return { isSet: false };
    }
    return set(ref, value, options);
  };
  await drain(h.step({ ...step, turnId: 't2' }));
  assert.ok(refused);
  assert.ok(h.view().pendingEffort);
});

test('an interrupted effort switch retires its checkpoint in live routing and both replay arms', async () => {
  const h = shadowHarness({
    activityRouting: 'off',
    policy: { reviewEveryRequests: 0, minDwellRequests: 0, downgradeVotes: 1 },
  });
  await h.event('session.start', { cwd: '/fixture' });
  const firstHistory = [user('Synthetic task')];
  const checked = [
    ...firstHistory,
    { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'npm test' } }] },
    toolResult('passed'),
    user('Continue same task'),
  ];
  answering(h, jevResponse('high', { high: 1 }));
  h.messages(async () => firstHistory);
  await h.event('turn.start', { turnId: 't1', text: 'Synthetic task' });
  await drain(h.step({ ...step, turnId: 't1' }));
  await h.event('turn.complete', { turnId: 't1' });
  assert.ok(h.loop().switchedAt.historyCursor !== null);

  await h.event('command.run', { command: 'router', args: 'effort down' });
  h.messages(async () => checked);
  await h.event('turn.start', { turnId: 't2', text: 'Continue same task' });
  const controller = new AbortController();
  const interrupted = h.step({ ...step, turnId: 't2' }, {}, controller.signal);
  await interrupted.next();
  controller.abort();
  await drain(interrupted);
  await h.event('turn.complete', { turnId: 't2' });
  assert.equal(h.loop().switchedAt.historyCursor, null);

  answering(h, jevResponse('low', { low: 1 }, 1));
  h.messages(async () => [...checked, user('Continue again')]);
  await h.event('turn.start', { turnId: 't3', text: 'Continue again' });
  await drain(h.step({ ...step, turnId: 't3' }));
  assert.equal(h.loop().decision.reason, 'downgrade-held');
  await h.event('turn.complete', { turnId: 't3' });

  const trace = traceOf(h);
  const finalChoose = trace.events
    .flatMap((event) => event.operations ?? [])
    .filter((op) => op.kind === 'choose')
    .at(-1);
  assert.ok(finalChoose);
  assert.equal(finalChoose.replacedHistory, undefined);
  assert.equal(usableTrace(trace), true);
  const replay = evaluateReplay([{ version: 1, sessions: { [`${TRACE_PREFIX}s1`]: trace } }]);
  assert.deepEqual(replay.fidelity.mismatches, []);
  const table = replayTable(trace);
  assert.equal(table.rows.at(-1).pair.model, h.requests.at(-1).model);
  const auto = replayAuto(trace, table.rows);
  assert.equal(auto.at(-1).pair.model, auto[1].pair.model);
  assert.equal(auto.at(-1).reason, 'downgrade-held');
});

test('a thrown effort decision write releases the claim so cancellation wins before turn completion', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, '{}');
  answering(h, jevResponse('low', { low: 1 }));
  await start(h);
  await h.event('command.run', { command: 'router', args: 'pin low' });
  await drain(h.step(step));
  await h.event('turn.complete', { turnId: 't1' });
  await h.event('command.run', { command: 'router', args: 'effort down' });
  await h.event('turn.start', { turnId: 't2', text: 'Synthetic continuation.' });
  const set = h.$.state.set;
  h.$.state.set = async (ref, value, options) => {
    if (ref.key === 'loops' && value?.decision?.effortOverride) throw new Error('synthetic state failure');
    return set(ref, value, options);
  };
  await drain(h.step({ ...step, turnId: 't2' }));
  h.$.state.set = set;
  const cancelled = await h.event('command.run', { command: 'router', args: 'effort cancel' });
  assert.match(cancelled.text, /cancelled/i);
  assert.equal(h.view().pendingEffort, null);
  await h.event('turn.complete', { turnId: 't2' });
  await h.event('turn.start', { turnId: 't3', text: 'Synthetic next task.' });
  await drain(h.step({ ...step, turnId: 't3' }));
  assert.equal(h.requests.length, 3);
  assert.equal(h.requests[2].effort, h.requests[0].effort);
});

test('an effort queued while settings are pending replaces the captured pin', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, '{}');
  answering(h, jevResponse('low', { low: 1 }));
  await start(h);
  await h.event('command.run', { command: 'router', args: 'pin low' });
  await drain(h.step(step));
  await h.event('turn.complete', { turnId: 't1' });
  await h.event('command.run', { command: 'router', args: 'pin high' });
  await h.event('turn.start', { turnId: 't2', text: 'Synthetic continuation.' });

  let enterSettings;
  const entered = new Promise((resolve) => (enterSettings = resolve));
  let resumeSettings;
  const resume = new Promise((resolve) => (resumeSettings = resolve));
  const readSettings = h.$.settings.read;
  h.$.settings.read = async () => {
    enterSettings();
    await resume;
    return {};
  };

  const pending = drain(h.step({ ...step, turnId: 't2' }));
  await entered;
  await h.event('command.run', { command: 'router', args: 'effort down' });
  resumeSettings();
  await pending;
  h.$.settings.read = readSettings;

  assert.equal(h.requests.length, 2);
  assert.equal(h.requests[1].model, h.requests[0].model);
  assert.notEqual(h.requests[1].effort, h.requests[0].effort);
  assert.equal(h.view().reason, 'effort-down');
  assert.equal(h.view().pendingEffort, null);
  assert.equal(h.view().pendingPin, null);
});

test('an effort command applies on a provider model whose cache rule is not known, with no second question', async () => {
  const model = 'deepseek-flash[1m]';
  const h = harness(JEV_KEY);
  h.env.set('CLAUDE_ROUTER_PROVIDER', 'deepseek');
  h.model(model);
  h.files.set(
    '/fixture/team/deepseek-router.json',
    JSON.stringify({ routes: { low: { model: 'flash', effort: 'low' } }, policy: { reviewEveryRequests: 0 } }),
  );
  const calls = answering(h, jevResponse('low', { low: 1 }));
  await start(h);
  await drain(h.step({ ...step, model, effort: 'low' }));
  await h.event('turn.complete', { turnId: step.turnId });
  await h.event('command.run', { command: 'router', args: 'effort up' });
  await h.event('turn.start', { turnId: 't2', text: 'Synthetic continuation.' });
  await drain(h.step({ ...step, turnId: 't2', model, effort: 'low' }));
  assert.deepEqual(
    h.requests.map((r) => [r.model, r.effort]),
    [
      [model, 'low'],
      [model, 'high'],
    ],
  );
  assert.equal(calls.length, 1);
});

test('an effort command cannot start from an effort that no longer runs', () =>
  eachRow(
    [
      [
        'clear',
        async (h) => {
          await h.event('session.end', { reason: 'clear' });
          h.clear();
        },
      ],
      [
        'a native reply after the settings cannot be read',
        async (h) => {
          await h.event('turn.complete', { turnId: step.turnId });
          h.$.settings.read = async () => {
            throw new Error('offline');
          };
          await h.event('turn.start', { turnId: 't2', text: 'Synthetic continuation.' });
          await drain(h.step({ ...step, turnId: 't2' }));
        },
      ],
    ],
    ([name]) => name,
    async ([, change]) => {
      const h = harness(JEV_KEY);
      h.files.set(CONFIG, '{}');
      answering(h, jevResponse('low', { low: 1 }));
      await start(h);
      await h.event('command.run', { command: 'router', args: 'pin high' });
      await drain(h.step(step));
      await change(h);
      const result = await h.event('command.run', { command: 'router', args: 'effort down' });
      assert.match(result.text, /no matched served response/i);
      assert.equal(h.view()?.pendingEffort ?? null, null);
    },
  ));

test('a command during transcript loading supersedes the pending effort', () =>
  eachRow(
    [
      ['effort cancel', 'same-tier'],
      ['pin high', 'pinned'],
    ],
    ([command]) => `${command} during transcript loading supersedes the pending effort`,
    async ([command, expectedReason]) => {
      const h = harness(JEV_KEY);
      h.files.set(CONFIG, '{}');
      answering(h, jevResponse('low', { low: 1 }));
      await start(h);
      await h.event('command.run', { command: 'router', args: 'pin low' });
      await drain(h.step(step));
      await h.event('turn.complete', { turnId: 't1' });
      await h.event('command.run', { command: 'router', args: 'effort down' });
      await h.event('turn.start', { turnId: 't2', text: 'Synthetic continuation.' });

      let entered;
      const waiting = new Promise((resolve) => (entered = resolve));
      let release;
      const resume = new Promise((resolve) => (release = resolve));
      const messages = h.$.session.messages;
      h.$.session.messages = async (...args) => {
        entered();
        await resume;
        return messages(...args);
      };
      const pending = drain(h.step({ ...step, turnId: 't2' }));
      await waiting;
      const changed = await h.event('command.run', { command: 'router', args: command });
      assert.match(changed.text, /cancelled|pinned/i);
      release();
      await pending;
      h.$.session.messages = messages;
      assert.equal(h.requests.length, 2);
      assert.equal(h.requests[1].model, command === 'pin high' ? 'claude-opus-5-6' : step.model);
      assert.equal(h.view().reason, expectedReason);
      assert.equal(h.view().pendingEffort, null);
      assert.equal(h.view().pendingPin, null);
    },
  ));

test('a continuation keeps the effort binding only when it asks for the same effort', () =>
  eachRow(
    [
      ['medium', /^(?!.*no matched served response)/is],
      ['high', /no matched served response/i],
    ],
    ([effort]) => `a continuation asking for ${effort}`,
    async ([effort, answer]) => {
      const h = harness(JEV_KEY);
      h.files.set(CONFIG, '{}');
      answering(h, jevResponse('low', { low: 1 }));
      await start(h);
      await h.event('command.run', { command: 'router', args: 'off' });
      await drain(h.step({ ...step, effort: 'medium' }));
      await drain(h.step({ ...step, index: 1, effort }));
      await h.event('command.run', { command: 'router', args: 'on' });
      const result = await h.event('command.run', { command: 'router', args: 'effort down' });
      assert.match(result.text, answer);
    },
  ));

test('a refused Auto effort keeps its owner or rebases on substitution', () =>
  eachRow(
    [false, true],
    (replacement) =>
      `refused Auto effort ${replacement ? 'rebases on substitution' : 'keeps its original owner on a matched response'}`,
    async (replacement) => {
      const h = harness(JEV_KEY);
      h.files.set(CONFIG, JSON.stringify({ routingEngine: 'auto', policy: { reviewEveryRequests: 0 } }));
      answering(h, jevResponse('low', { low: 0.57, micro: 0.43 }));
      await start(h);
      await h.event('command.run', { command: 'router', args: 'off' });
      await drain(h.step(step));
      await h.event('turn.complete', { turnId: step.turnId });
      await h.event('command.run', { command: 'router', args: 'on' });
      await h.event('command.run', { command: 'router', args: 'effort up' });
      h.settings({ availableModels: ['sonnet'] });
      await h.event('turn.start', { turnId: 'refused', text: 'Synthetic.' });
      await drain(h.step({ ...step, turnId: 'refused' }, replacement ? substituted : {}));
      assert.equal(h.loop().decision.reason, 'effort-unavailable');
      assert.equal(Boolean(h.loop().decision.beforeEffortExternal), replacement);
      if (replacement) {
        assert.deepEqual(h.loop().decision.beforeEffort, { model: 'claude-sonnet-5-6', effort: null });
        h.settings({});
        await h.event('turn.complete', { turnId: 'refused' });
        await h.event('turn.start', { turnId: 'ordinary', text: 'Synthetic task.' });
        await drain(h.step({ ...step, turnId: 'ordinary' }));
        assert.equal(h.loop().decision.reason, 'reentry');
        assert.equal(h.requests.at(-1).model, step.model);
      }
    },
  ));

test('unknown context refuses a smaller model against a larger or unknown physical one', () => {
  const config = {
    ...DEFAULTS,
    models: {
      ...DEFAULTS.models,
      haiku: { ...DEFAULTS.models.haiku, contextWindow: 200000 },
      sonnet: { ...DEFAULTS.models.sonnet, contextWindow: 1000000 },
    },
  };
  const binding = bindEffort(config, { model: config.models.haiku.id, effort: 'medium' }, 'up');
  for (const served of [config.models.sonnet.id, 'unknown-provider-model']) {
    const result = effortRoute(
      config,
      { ineligible: [], resolutions: {}, held: {}, decision: {}, lastRequest: { model: served } },
      {
        effortOverride: binding,
        nativeModel: config.models.haiku.id,
        contextKnown: false,
        now: 1000,
        facts: { turnKey: 'next', effort: 'medium', contextTokens: 1000, models: {}, lastRequest: null },
      },
    );
    assert.equal(result.decision.reason, 'effort-unavailable', served);
  }
});

test('image-ineligible effort continuation refuses if the transcript cannot be read', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ models: { haiku: { imageInput: false } } }));
  answering(h, jevResponse('low', { low: 1 }));
  await start(h);
  await h.event('command.run', { command: 'router', args: 'pin low' });
  await drain(h.step(step));
  await h.event('turn.complete', { turnId: step.turnId });
  await h.event('command.run', { command: 'router', args: 'effort up' });
  await h.event('turn.start', { turnId: 'effort', text: 'Synthetic.' });
  await drain(h.step({ ...step, turnId: 'effort' }));
  assert.equal(h.loop().decision.reason, 'effort-up');
  h.$.session.messages = async () => {
    throw new Error('unavailable');
  };
  await drain(h.step({ ...step, turnId: 'effort', index: 1 }));
  assert.equal(h.loop().decision.reason, 'effort-unavailable');
  assert.match((await band(h)).line, /effort unavailable · your request/);
});

test('an effort continuation revalidates the observed bound', () =>
  eachRow(
    ['context', 'cost'],
    (cause) => `an effort continuation revalidates the observed ${cause} bound`,
    async (cause) => {
      const h = harness(JEV_KEY);
      h.files.set(
        CONFIG,
        JSON.stringify(
          cause === 'cost'
            ? {
                models: { haiku: { billing: 'credits' } },
                policy: { cashCapUsd: 0.1 },
              }
            : {},
        ),
      );
      answering(h, jevResponse('low', { low: 1 }));
      await start(h);
      await h.event('command.run', { command: 'router', args: 'pin low' });
      await drain(h.step(step));
      await h.event('turn.complete', { turnId: step.turnId });
      await h.event('command.run', { command: 'router', args: 'effort up' });
      await h.event('turn.start', { turnId: 'effort', text: 'Synthetic.' });
      await drain(h.step({ ...step, turnId: 'effort' }));
      assert.equal(h.loop().decision.reason, 'effort-up');
      const stored = h.state.get('loops:main');
      h.state.set('loops:main', {
        ...stored,
        value: {
          ...stored.value,
          models: {},
          lastRequest: { ...stored.value.lastRequest, tokens: cause === 'context' ? 999999 : 200000 },
        },
      });
      await drain(h.step({ ...step, turnId: 'effort', index: 1 }));
      assert.equal(h.loop().decision.reason, 'effort-unavailable');
    },
  ));

function setup() {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'auto', policy: { reviewEveryRequests: 0 } }));
  return h;
}

test('an effort turn after an Auto tier pin gives up the pin and its saved route', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'auto', policy: { reviewEveryRequests: 0 } }));
  answering(h, jevResponse('low', { low: 1 }));
  await start(h);
  await h.event('command.run', { command: 'router', args: 'pin low' });
  await drain(h.step(step));
  await h.event('turn.complete', { turnId: step.turnId });
  await h.event('command.run', { command: 'router', args: 'effort up' });
  await h.event('turn.start', { turnId: 'effort', text: 'Synthetic continuation.' });
  await drain(h.step({ ...step, turnId: 'effort' }));
  assert.equal(h.loop().decision.reason, 'effort-up');
  assert.equal(h.loop().auto.savedPin, null);
  assert.equal(h.loop().switchedAt.requests, h.loop().requests);
});

test('Auto restores the manual incumbent after one-turn effort changes', async () => {
  const h = setup();
  answering(h, jevResponse('low', { low: 1 }));
  await start(h);
  await h.event('command.run', { command: 'router', args: 'off' });
  await drain(h.step(step)); // Native medium response while routing is off.
  await h.event('turn.complete', { turnId: step.turnId });
  await h.event('command.run', { command: 'router', args: 'on' });
  assert.equal(h.requests[0].effort, 'medium');
  for (let index = 0; index < 2; index++) {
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
});

const sonnet = 'claude-sonnet-5-6',
  opus = 'claude-opus-5-6';
const incoming = { ...step, model: sonnet, effort: 'low' };
const easy = jevResponse('low', { low: 1 }, 0, { code: 1 }, 'produce');
const hard = (goal = 'code', phase = 'produce') => jevResponse('high', { high: 1 }, 1, { [goal]: 1 }, phase);
async function scenario({
  policy = 'episode',
  mode = 'balanced',
  engine = 'auto',
  rating = 2.5,
  goal,
  phase,
  reload = false,
  first = true,
  repeat = true,
  pin = false,
  held = false,
  substitute = false,
  toolContext = null,
  failedChecks = false,
  forced = false,
  context = null,
  later = null,
} = {}) {
  const history = [];
  const create = (prior) => {
    const h = harness(JEV_KEY, prior?.preferences, prior?.state);
    h.model(sonnet);
    h.files.set(
      CONFIG,
      JSON.stringify({
        routingEngine: engine,
        autoPolicy: policy,
        mode,
        models: {
          haiku: { capability: {} },
          fable: { capability: {} },
          sonnet: { capability: { low: 1, high: 2, xhigh: rating ?? undefined } },
          opus: { capability: { xhigh: 3 } },
        },
        policy: { upgradeVotes: 1, reviewEveryRequests: 0 },
      }),
    );
    h.messages(async () => structuredClone(history));
    return h;
  };
  let h = create();
  await h.event('session.start', { cwd: '/fixture' });
  if (context) h.usage({ context: { tokens: context, breakdown: { totalTokens: context } }, rateLimits: [] });
  const calls = answering(h, ...(first ? [easy] : []), hard(goal, phase), ...(later ?? [hard()]));
  const snapshots = [];
  const send = async (turnId, index = 0, response) => {
    await drain(h.step({ ...incoming, turnId, index, messageCount: history.length }, response));
    snapshots.push(structuredClone(h.loop()));
  };
  const repeats = later ? later.map((_, n) => `repeat-${n}`) : repeat ? ['repeat'] : [];
  for (const turnId of [...(first ? ['easy'] : []), 'hard', ...repeats]) {
    if (turnId === 'hard' && pin) await h.event('command.run', { command: 'router', args: 'pin high' });
    if (turnId === 'hard' && held) h.settings({ availableModels: ['opus'] });
    history.push(user(turnId));
    await h.event('turn.start', { turnId, text: turnId });
    await send(turnId, 0, substitute && turnId === 'easy' ? { usage: { model: opus } } : undefined);
    if (turnId === 'hard') {
      if (reload) {
        h = create(h);
        answering(h, hard());
        await h.event('session.start', { cwd: '/fixture' });
      }
      if (toolContext)
        h.usage({ context: { tokens: toolContext, breakdown: { totalTokens: toolContext } }, rateLimits: [] });
      if (forced) h.settings({ availableModels: ['opus'] });
      if (failedChecks)
        history.push(assistant('testing', ['Bash']), toolResult('Exit code 1\nFAIL ledger', { isError: true }));
      history.push(assistant('edit', ['Edit']), toolResult('ok'));
      if (failedChecks)
        history.push(assistant('testing', ['Bash']), toolResult('Exit code 1\nFAIL ledger', { isError: true }));
      await send(turnId, 1);
    }
    // A tool step reads its turn's answer again, which must not count twice.
    if (later && turnId.startsWith('repeat')) {
      history.push(assistant('edit', ['Edit']), toolResult('ok'));
      await send(turnId, 1);
    }
    history.push(assistant('done'));
    await h.event('turn.complete', { turnId });
  }
  return { h, calls, snapshots, pairs: snapshots.map((s) => [s.decision.model, s.decision.effort]) };
}
test('Auto tries xhigh on the confirmed worker for one coding turn, including tools', () =>
  eachRow(
    [false, true],
    (reload) => `Auto tries xhigh on the confirmed worker for one coding turn, including tools (reload: ${reload})`,
    async (reload) => {
      const { snapshots, pairs, h, calls } = await scenario({ reload });
      assert.deepEqual(pairs, [
        [sonnet, 'low'],
        [sonnet, 'xhigh'],
        [sonnet, 'xhigh'],
        [opus, 'xhigh'],
      ]);
      assert.equal(snapshots[1].decision.reason, 'effort-step');
      assert.equal(snapshots[1].decision.auto.route, 'opus@xhigh');
      assert.equal(snapshots[1].decision.auto.demand, 3);
      for (const s of snapshots.slice(1, 3)) assert.equal(s.auto.state.routedDemand, 2.5);
      assert.equal(snapshots.at(-1).auto.state.routedDemand, 3);
      assert.equal(snapshots[2].decision.reason, 'effort-step');
      if (!reload) {
        assert.match((await h.event('command.run', { command: 'router', args: 'decisions' })).text, /effort-step/);
        assert.equal(calls.length, 3);
      }
    },
  ));
test('after the effort step, hard answers below the bar add up and one alone does not', async () => {
  const likely = jevResponse('high', { high: 0.84, medium: 0.16 }, 1, { code: 1 }, 'produce');
  const unusable = jevResponse('uncertain', { uncertain: 1 }, 1, { code: 1 }, 'produce');
  const simpler = jevResponse('medium', { medium: 1 }, 1, { code: 1 }, 'produce');
  for (const [later, expected] of [
    [[likely, likely], opus],
    [[likely, unusable, likely], opus],
    [[likely, simpler, likely], sonnet],
  ]) {
    const { pairs, snapshots } = await scenario({ context: 350_000, later });
    assert.deepEqual(pairs.at(-1), [expected, 'xhigh'], `${later.length} answers`);
    // The first answer below the bar never moves, nor does the tool step that reads it again.
    assert.deepEqual(pairs.slice(3, 5), [
      [sonnet, 'xhigh'],
      [sonnet, 'xhigh'],
    ]);
    assert.equal(snapshots[3].decision.reason, 'upgrade-pending');
  }
});
test('only a voted drop waits through an uncertain answer', async () => {
  const uncertain = jevResponse('uncertain', { uncertain: 1 }, 1, { code: 1 }, 'produce');
  const run = async (answers, { effort = incoming.effort, models } = {}) => {
    const h = harness(JEV_KEY);
    h.model(sonnet);
    h.files.set(
      CONFIG,
      JSON.stringify({ routingEngine: 'auto', autoPolicy: 'episode', models, policy: { reviewEveryRequests: 0 } }),
    );
    answering(h, ...answers);
    await h.event('session.start', { cwd: '/fixture' });
    for (const [n] of answers.entries()) {
      await h.event('turn.start', { turnId: `t${n}`, text: `work ${n}` });
      await drain(h.step({ ...incoming, effort, turnId: `t${n}` }));
      await h.event('turn.complete', { turnId: `t${n}` });
    }
    return h.requests;
  };
  // A voted drop that dwell holds still lowers the effort after the unusable answer.
  const waited = await run([hard(), easy, easy, uncertain, ...Array(8).fill(easy)]);
  assert.equal(waited[0].effort, 'high');
  assert.notEqual(waited.at(-1).effort, 'high');
  // A failed start voted for nothing, so the baseline demand stands and even weak hard work is a step up.
  const weak = jevResponse('high', { high: 0.72, medium: 0.28 }, 1, { code: 1 }, 'produce');
  const failedStart = await run([uncertain, weak, weak, weak], {
    effort: 'high',
    models: {
      haiku: { capability: {} },
      fable: { capability: {} },
      sonnet: { capability: { low: 1, high: 2, xhigh: 2.5 } },
      opus: { capability: { xhigh: 3 } },
    },
  });
  assert.equal(failedStart.at(-1).model, opus);
});
test('nothing tentative is tried when the turn does not qualify', () =>
  eachRow(
    Object.entries({
      'unproven xhigh': { rating: 2 },
      reasoning: { phase: 'reason' },
      debugging: { goal: 'debug' },
      quality: { mode: 'quality' },
      'explicit pin': { pin: true },
      'Sonnet unavailable': { held: true },
      'direct hard start': { first: false },
      'Session control': { policy: 'session' },
      'model substitution': { substitute: true },
    }),
    ([name]) => `no tentative effort step: ${name}`,
    async ([, patch]) => {
      const { pairs, snapshots } = await scenario({ ...patch, repeat: false });
      assert.equal(pairs.at(-2)[0], opus);
      assert.notEqual(snapshots.at(-2).decision.reason, 'effort-step');
    },
  ));
test('a larger context inside the turn does not cast a second upgrade vote', async () => {
  const { pairs } = await scenario({ toolContext: 760000, repeat: false });
  assert.deepEqual(pairs.at(-1), [sonnet, 'xhigh']);
});
test('a trial yields immediately', () =>
  eachRow(
    [{ forced: true }, { failedChecks: true }],
    (patch) => `a trial yields immediately to ${Object.keys(patch)[0]}`,
    async (patch) => {
      const { pairs } = await scenario({ ...patch, repeat: false });
      assert.deepEqual(pairs.slice(-2), [
        [sonnet, 'xhigh'],
        [opus, 'xhigh'],
      ]);
    },
  ));
test('candidate replay also stops the effort step at the next hard prompt', async () => {
  const record = traceOf((await scenario({ engine: 'shadow' })).h);
  const side = Object.fromEntries(
    record.events
      .filter((e) => e.type === 'request')
      .map((e) => [e.seq, e.operations.map(() => ({ effortPerMessage: true, learned: { models: {} } }))]),
  );
  const r = replayEffortFirst(record, side, 'episode');
  assert.equal(r.status, 'ok', r.reason);
  const missing = structuredClone(record);
  delete missing.events.find((e) => e.type === 'response').servedModel;
  assert.equal(replayEffortFirst(missing, side, 'episode').reason, 'episode-reply-unverified');
  assert.deepEqual(
    r.rows.map((t) => [t.pair.model, t.pair.effort]),
    [
      [sonnet, 'low'],
      [sonnet, 'xhigh'],
      [sonnet, 'xhigh'],
      [opus, 'xhigh'],
    ],
  );
});

const MODELS = {
  haiku: { capability: { low: 0, medium: 0.5, high: 1, xhigh: 1.5, max: 1.5 } },
  sonnet: { capability: { low: 1, medium: 1.5, high: 2, xhigh: 2, max: 2 } },
  opus: { capability: { low: 2, medium: 2.5, high: 3, xhigh: 3, max: 3 } },
  fable: { capability: { low: 3, medium: 3, high: 3, xhigh: 3, max: 3 } },
};

async function mainTurn(h, id, continuation = false, complete = true) {
  const messages = continuation
    ? [user('Synthetic task.'), assistant('Synthetic tool call.', ['Read']), toolResult('Synthetic tool result.')]
    : [user('Synthetic task.')];
  await h.event('turn.start', { turnId: id, text: 'Synthetic task.' });
  h.messages(async () => messages);
  await drain(h.step({ ...step, turnId: id, index: 0, messageCount: messages.length }));
  if (continuation) await drain(h.step({ ...step, turnId: id, index: 1, messageCount: messages.length }));
  h.messages(async () => [...messages, assistant('Synthetic completion.')]);
  if (complete) await h.event('turn.complete', { turnId: id });
}

test('shadow one-turn effort replay matches sent requests and keeps exposure text-free', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'shadow', models: MODELS }));
  answering(h, jevResponse('high', { high: 1 }));
  await h.event('session.start', { cwd: '/fixture' });
  await h.event('command.run', { command: 'router', args: 'pin high' });
  await mainTurn(h, 't1');
  const first = h.requests[0];
  assert.notEqual(first.model, step.model, 'first route differs from session model');
  assert.equal(first.effort, 'high');
  const expected = 'xhigh';
  await h.event('command.run', { command: 'router', args: 'effort up' });
  await mainTurn(h, 't2', true);
  await mainTurn(h, 't3');
  const trace = traceOf(h);
  assert.equal(h.requests[1].model, first.model);
  assert.equal(h.requests[1].effort, expected);
  assert.equal(h.requests[2].model, first.model);
  assert.equal(h.requests[2].effort, expected);
  assert.equal(h.requests[3].model, first.model);
  assert.notEqual(h.requests[3].effort, expected, 'the next unpinned turn returns to normal routing');
  const table = replayTable(trace);
  assert.deepEqual(table.mismatches, []);
  const auto = replayAuto(trace, table.rows);
  assert.equal(auto.length, h.requests.length);
  assert.equal(auto[1].pair.model, first.model);
  assert.equal(auto[1].pair.effort, expected);
  assert.equal(auto[2].pair.model, first.model);
  assert.equal(auto[2].pair.effort, expected);
  assert.equal(auto[1].pinned, true);
  assert.equal(auto[2].pinned, true);
  assert.equal(auto[3].pinned, false);
  const evaluation = evaluateReplay([{ version: 1, sessions: { [`${TRACE_PREFIX}s1`]: trace } }]);
  assert.equal(evaluation.fidelity.passed, true);
  assert.equal(evaluation.exposureDiagnostic.capturedMainTurns, 3);
  assert.equal(evaluation.exposureDiagnostic.eligibleRoutedTurns, 1);
  assert.deepEqual(evaluation.exposureDiagnostic.modes, { balanced: { sessions: 1, turns: 1 } });
  const mode = evaluation.sessions[0].modes.balanced;
  assert.equal(mode.table.requests, 4);
  assert.deepEqual(mode.table.explicitEffort, { requests: 2, effortMix: { xhigh: 2 } });
  assert.equal(mode.auto.requests, 4);
  assert.deepEqual(mode.auto.explicitEffort, { requests: 2, effortMix: { xhigh: 2 } });
  assert.equal(
    Object.values(mode.explicitEffortDisagreementByDemandActivity).reduce((n, bucket) => n + bucket.requests, 0),
    2,
  );
  assert.equal(Object.hasOwn(mode, 'effortMix'), false);
  assert.equal(JSON.stringify(trace).includes('Synthetic task.'), false);
  assert.equal(JSON.stringify(trace).includes('Synthetic completion.'), false);
});

test('a changed model allowlist refuses a queued effort without retrying it', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'shadow', models: MODELS }));
  answering(h, jevResponse('high', { high: 1 }));
  await h.event('session.start', { cwd: '/fixture' });
  await h.event('command.run', { command: 'router', args: 'pin high' });
  await mainTurn(h, 'first');
  const served = h.requests[0];
  await h.event('command.run', { command: 'router', args: 'effort down' });
  assert.ok(h.view().pendingEffort);
  h.settings({ availableModels: ['haiku'] });
  await mainTurn(h, 'changed', false, false);
  assert.equal(h.requests[1].model, step.model, 'the native request passes through rather than substituting a model');
  assert.equal(h.view().reason, 'effort-unavailable');
  const refusal = (await band(h, { bodyColumns: 60 })).line;
  assert.match(refusal, /effort|unavailable/i, 'the refused effort is visible in the band');
  assert.equal(h.view().pendingEffort, null, 'a successfully written refusal consumes the one-turn choice');
  assert.notEqual(served.model, h.requests[1].model);
  h.settings({ availableModels: ['haiku', 'sonnet', 'opus', 'fable'] });
  await drain(h.step({ ...step, turnId: 'changed', index: 1, messageCount: 1 }));
  assert.equal(h.requests[2].model, step.model, 'the same turn remains refused after the allowlist recovers');
  assert.equal(h.view().reason, 'effort-unavailable');
  await h.event('turn.complete', { turnId: 'changed' });
  await mainTurn(h, 'ordinary');
  assert.equal(h.requests[3].model, served.model, 'the next ordinary turn resumes normal routing');
  assert.notEqual(h.requests[3].effort, h.requests[1].effort);
});

test('narrow terminal and desktop bands show and cancel the queued effort', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'shadow', models: MODELS }));
  answering(h, jevResponse('high', { high: 1 }));
  await h.event('session.start', { cwd: '/fixture' });
  await h.event('command.run', { command: 'router', args: 'pin high' });
  await mainTurn(h, 'first');
  await h.event('command.run', { command: 'router', args: 'effort down' });
  const terminal = (await band(h, { bodyColumns: 60 })).line;
  const desktop = texts(
    renderBand(ELEMENTS, DEFAULTS, h.view(), null, { surface: 'desktop', columns: 60 }, quiet),
  ).join(' ');
  assert.match(terminal, /→.*opus.*medium.*cache shared/i);
  assert.match(desktop, /→.*opus.*medium.*cache shared/i);
  await h.event('command.run', { command: 'router', args: 'effort cancel' });
  assert.equal(h.view().pendingEffort, null);
  const cancelled = (await band(h, { bodyColumns: 60 })).line;
  const desktopCancelled = texts(
    renderBand(ELEMENTS, DEFAULTS, h.view(), null, { surface: 'desktop', columns: 60 }, quiet),
  ).join(' ');
  assert.doesNotMatch(cancelled, /→.*opus.*medium/i);
  assert.doesNotMatch(desktopCancelled, /→.*opus.*medium/i);
});

// Claude Code sends a new effort on a tool-result step only for models that take it at the top level: on a 5.x Claude
// model with the experimental betas on, the turn keeps the effort of its first request. The router decides effort at
// the turn's start there, and what it records is what went out.

const MEDIUM = { micro: 0, low: 0, medium: 0.95, high: 0.05, uncertain: 0 };
const model = 'claude-sonnet-5-6';

// The ops turn of hook-activity.test.mjs: Haiku at high, then Opus at medium once its own edits show it is coding.
// What Claude Code raises for a prompt queued while a tool runs: the submission, then the row it is delivered in.
// Measured on 2.1.358 and 2.1.332: a typed prompt's row is `composer`, an SDK host's `unclassified`, and a task's
// notification arrives the same way. Only the person's two get the step's new effort sent.
async function queuePrompt(h, submitted, delivered = submitted) {
  const text = 'Also check the logs.';
  await h.submit({ text, turnId: 't1', wait: false, origin: { kind: submitted } });
  await deliver(h, delivered, text);
}

async function deliver(h, delivered, text) {
  const content = [{ type: 'text', text: `The user sent a new message while you were working:\n${text}` }];
  const message = { type: 'attachment', name: 'queued_command', role: 'user', content };
  await h.event('session.append', { door: 'delivery', origin: { kind: delivered }, message, uuid: 'u1' });
}

async function opsTurn(h, beforeThirdStep = async () => {}) {
  h.model(model);
  answering(h, jevResponse('medium', MEDIUM, 0, { ops: 0.9, code: 0.1 }, 'execute'));
  await start(h);
  await drain(h.step({ ...step, model }));
  h.messages(async () => [user('Run the worker brief.'), assistant('running', ['Bash']), toolResult('ok')]);
  await drain(h.step({ ...step, model, index: 1, messageCount: 3 }));
  h.messages(async () => [
    user('Run the worker brief.'),
    assistant('running', ['Bash']),
    toolResult('ok'),
    assistant('fixing', ['Edit']),
    toolResult('ok'),
  ]);
  await beforeThirdStep();
  await drain(h.step({ ...step, model, index: 2, messageCount: 5 }));
  await drain(h.step({ ...step, model, index: 3, messageCount: 7 }));
  return h.requests.map((r) => `${r.model}@${r.effort}`);
}

test('on a 5.x Claude model a tool step keeps the effort the turn began with, and the record and the trace say so', async () => {
  const h = harness(JEV_KEY);
  h.version(WIRE_EFFORT_FROM);
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'shadow' }));
  assert.deepEqual(await opsTurn(h), [
    'claude-haiku-5-5@high',
    'claude-haiku-5-5@high',
    'claude-opus-5-6@high',
    'claude-opus-5-6@high',
  ]);
  assert.equal(h.loop().decision.model, 'claude-opus-5-6');
  assert.equal(h.loop().decision.effort, 'high');
  assert.match(h.toasts[0], /^Model changed: Haiku 5\.5 · high → Opus 5\.6 · high/);
  assert.deepEqual(h.view().lastSwitch.to, { tier: 'medium', model: 'claude-opus-5-6', effort: 'high' });
  assert.equal(h.loop().servedRoute, 'claude-opus-5-6@high', 'the dwell follows the effort that was sent');
  await h.event('turn.complete', { turnId: 't1' });
  assert.deepEqual(replayTable(traceOf(h)).mismatches, []);
});

// The host facts of a session whose efforts are stated per message, which a trace does not hold.
const perMessageSide = (trace) =>
  Object.fromEntries(
    trace.events
      .filter((e) => e.type === 'request')
      .map((e) => [e.seq, e.operations.map(() => ({ effortPerMessage: true, learned: { models: {} } }))]),
  );

test("a person's queued prompt takes the new effort, and the later tool steps and the replay keep it", () =>
  eachRow(
    [
      ['a typed prompt', ['composer'], true],
      ["an SDK host's prompt", ['sdk', 'unclassified'], true],
      ['a task notification', ['task-notification'], false],
      ['a row of unknown origin with no prompt behind it', ['plugin', 'unclassified'], false],
    ],
    ([name]) => name,
    async ([, origins, taken]) => {
      const h = harness(JEV_KEY);
      h.version(WIRE_EFFORT_FROM);
      h.files.set(CONFIG, JSON.stringify({ routingEngine: 'shadow', mode: 'quality' }));
      const sent = await opsTurn(h, () => queuePrompt(h, ...origins));
      const effort = taken ? 'high' : 'xhigh';
      assert.deepEqual(sent.slice(2), Array(2).fill(`claude-opus-5-6@${effort}`));
      assert.equal(h.loop().decision.effort, effort);
      await h.event('turn.complete', { turnId: 't1' });
      const trace = traceOf(h);
      const table = replayTable(trace);
      assert.deepEqual(table.mismatches, []);
      // Both replay arms start the turn at medium and rank high from the third step on.
      const replayed = taken ? ['medium', 'medium', 'high', 'high'] : Array(4).fill('medium');
      for (const rows of [replayAuto(trace, table.rows), replayEffortFirst(trace, perMessageSide(trace)).rows])
        assert.deepEqual(
          rows.map((row) => row.pair.effort),
          replayed,
        );
    },
  ));

test('one SDK prompt lifts the hold once: a later notice with its text keeps the effort', async () => {
  const h = harness(JEV_KEY);
  h.version(WIRE_EFFORT_FROM);
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'shadow', mode: 'quality' }));
  h.model(model);
  answering(h, jevResponse('medium', MEDIUM, 0, { ops: 0.9, code: 0.1 }, 'execute'));
  await start(h);
  await drain(h.step({ ...step, model }));
  await queuePrompt(h, 'sdk', 'unclassified');
  await drain(h.step({ ...step, model, index: 1, messageCount: 3 }));
  h.messages(async () => [user('Fix it.'), assistant('fixing', ['Edit']), toolResult('ok')]);
  await deliver(h, 'unclassified', 'A teammate wrote: Also check the logs.');
  await drain(h.step({ ...step, model, index: 2, messageCount: 5 }));
  const efforts = h.requests.map((r) => r.effort);
  assert.equal(efforts[2], efforts[1]);
  assert.equal(h.loop().decision.effort, efforts[1]);
});

test('morethink moves the effort once, also when a queued prompt ends the hold in the middle of the turn', async () => {
  const opus = { capability: { low: 2, medium: 2, high: 2, xhigh: 3 } };
  const run = async (engine) => {
    const h = harness(JEV_KEY);
    h.version(WIRE_EFFORT_FROM);
    h.files.set(CONFIG, JSON.stringify({ ...engine, models: { opus } }));
    h.model('claude-opus-5-6');
    answering(h, jevResponse('medium', { medium: 1 }, 1, { code: 1 }, 'produce'));
    await h.event('session.start', { cwd: '/fixture' });
    await h.event('turn.start', { turnId: 't1', text: 'morethink solve the task' });
    for (const index of [0, 1, 2, 3]) {
      if (index === 2) await queuePrompt(h, 'composer');
      await drain(h.step({ ...step, model: 'claude-opus-5-6', index, messageCount: 1 + 2 * index }));
    }
    await h.event('turn.complete', { turnId: 't1' });
    return h;
  };
  const once = (efforts, name) => assert.deepEqual(efforts, Array(4).fill('high'), name);
  for (const autoPolicy of ['effort-first', 'classic']) {
    const h = await run({ routingEngine: 'auto', autoPolicy });
    once(
      h.requests.map((r) => r.effort),
      autoPolicy,
    );
  }
  const trace = traceOf(await run({ routingEngine: 'shadow' }));
  once(
    replayAuto(trace, replayTable(trace).rows).map((row) => row.pair.effort),
    'replay of classic',
  );
  once(
    replayEffortFirst(trace, perMessageSide(trace)).rows.map((row) => row.pair.effort),
    'replay of effort-first',
  );
});

test('an observed move that only strengthens the effort is not announced when the wire keeps the old one', async () => {
  const h = harness(JEV_KEY);
  h.version(WIRE_EFFORT_FROM);
  h.files.set(
    CONFIG,
    JSON.stringify({
      activities: {
        ops: { medium: { model: 'haiku', effort: 'high' } },
        code: { medium: { model: 'haiku', effort: 'xhigh' } },
      },
    }),
  );
  assert.deepEqual(await opsTurn(h), Array(4).fill('claude-haiku-5-5@high'));
  assert.deepEqual(h.toasts, []);
  assert.equal(h.loop().decision.effort, 'high');
  assert.equal(h.view().lastSwitch ?? null, null);
});

test('with the experimental betas off every step takes the effort the router chose', async () => {
  const h = harness(JEV_KEY);
  h.version(WIRE_EFFORT_FROM);
  await h.$.env.set('CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS', '1');
  assert.deepEqual(await opsTurn(h), [
    'claude-haiku-5-5@high',
    'claude-haiku-5-5@high',
    'claude-opus-5-6@medium',
    'claude-opus-5-6@medium',
  ]);
  assert.equal(h.loop().decision.effort, 'medium');
});

test('only a model Claude Code states per message keeps the first effort', () => {
  const config = { effortPerMessage: true };
  const first = { turnId: 't', model: 'claude-sonnet-5-6', effort: 'low' };
  const step = { index: 1, turnId: 't', first };
  assert.deepEqual(wireHoldOf(config, step), { model: 'claude-sonnet-5-6', effort: 'low' });
  const fable = { ...first, model: 'claude-fable-5-2' };
  assert.deepEqual(wireHoldOf(config, { ...step, first: fable }), { model: fable.model, effort: 'low' });
  // The first step, another turn, a first request on another kind of model, and the betas off take any effort.
  assert.equal(wireHoldOf(config, { ...step, index: 0 }), null);
  assert.equal(wireHoldOf(config, { ...step, turnId: 'u' }), null);
  assert.equal(wireHoldOf(config, { ...step, first: { ...first, model: 'claude-opus-4-8' } }), null);
  assert.equal(wireHoldOf({ effortPerMessage: false }, step), null);
  const hold = wireHoldOf(config, step);
  const loop = (model) => ({ decision: { model, effort: 'high' } });
  assert.equal(holdWireEffort(loop('claude-opus-5-6'), hold).decision.effort, 'low');
  assert.equal(holdWireEffort(loop('claude-opus-4-8'), hold).decision.effort, 'high');
  assert.equal(holdWireEffort(loop('kimi-k3'), hold).decision.effort, 'high');
});

test('the hold applies from the build it was measured on, and older builds keep the old behavior', async () => {
  for (const [version, held] of [
    [WIRE_EFFORT_FROM, true],
    ['2.1.400', true],
    ['2.2.0', true],
    ['2.1.347', false],
    ['2.1.332', false],
  ]) {
    const h = harness(JEV_KEY);
    h.version(version);
    const efforts = [];
    await opsTurn(h);
    for (const r of h.requests) efforts.push(r.effort);
    assert.equal(new Set(efforts).size === 1, held, version);
  }
  assert.equal(wireEffortSupported('2.1.349-beta.1'), true);
  assert.equal(wireEffortSupported(undefined), false);
});

test('effort replay follows session eligibility', () =>
  eachRow(
    [
      ['quality', { balanced: 'never' }, true],
      ['cost', { cost: 'never' }, false],
    ],
    ([mode]) => `effort replay follows ${mode} session eligibility`,
    async ([mode, autoUse, accepted]) => {
      const runs = [];
      for (const routingEngine of ['shadow', 'auto']) {
        const h = harness(JEV_KEY);
        h.files.set(CONFIG, JSON.stringify({ routingEngine, models: { haiku: { autoUse } } }));
        answering(h, jevResponse('low', { low: 1 }));
        await h.event('session.start', { cwd: '/fixture' });
        await h.event('command.run', { command: 'router', args: 'off' });
        await h.event('turn.start', { turnId: 'first', text: 'Synthetic task' });
        await drain(h.step({ ...step, turnId: 'first', effort: 'medium' }));
        await h.event('turn.complete', { turnId: 'first' });
        await h.event('command.run', { command: 'router', args: 'on' });
        await h.event('command.run', { command: 'router', args: `mode ${mode}` });
        await h.event('command.run', { command: 'router', args: 'effort up' });
        await h.event('turn.start', { turnId: 'effort', text: 'Synthetic continuation' });
        await drain(h.step({ ...step, turnId: 'effort', effort: 'medium' }));
        await h.event('turn.complete', { turnId: 'effort' });
        runs.push({ requests: h.requests, trace: traceOf(h), view: h.view() });
      }
      for (const run of runs) {
        assert.equal(run.requests[0].model, 'claude-haiku-5-5');
        assert.equal(run.requests[0].effort, 'medium');
      }
      const trace = runs[0].trace;
      const rows = replayAuto(trace, replayTable(trace).rows);
      const row = rows.at(-1);
      if (accepted) {
        assert.equal(row.reason, 'effort-up');
        assert.deepEqual(row.pair, { model: runs[1].requests[1].model, effort: runs[1].requests[1].effort });
        assert.equal(row.pinned, true);
      } else {
        assert.equal(runs[1].view.reason, 'effort-unavailable');
        assert.equal(runs[1].requests.length, 1, 'native request is blocked by Auto eligibility');
        assert.equal(row.reason, 'mode-excluded');
        assert.equal(row.pair, null);
      }
    },
  ));
