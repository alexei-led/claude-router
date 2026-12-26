import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EFFORTS } from '../lib/config.mjs';
import { evaluateReplay, replayAuto, replayTable } from '../lib/replay.mjs';
import { TRACE_PREFIX, usableTrace } from '../lib/replay-trace.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, shadowHarness, start, step, traceOf } from './harness.mjs';
import { jevResponse, sessionOf, toolResult, user } from './helpers.mjs';
import { eachRow } from './table.mjs';

test('effort cannot be queued before a model has actually served a response', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({}));
  await h.event('session.start', { cwd: '/fixture' });
  const response = await h.event('command.run', { command: 'router', args: 'effort up' });
  assert.match(response.text, /served|response|previous/i);
});

test('effort reports the supported command values for invalid input', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({}));
  await h.event('session.start', { cwd: '/fixture' });
  const response = await h.event('command.run', { command: 'router', args: 'effort sideways' });
  assert.match(response.text, /up.*down.*cancel/i);
});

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
      await h.event('command.run', { command: 'router', args: `effort ${down ? 'down' : 'up'}` });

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

test('a native reply after settings failure clears the prior served-effort binding', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, '{}');
  answering(h, jevResponse('low', { low: 1 }));
  await start(h);
  await h.event('command.run', { command: 'router', args: 'pin high' });
  await drain(h.step(step));
  await h.event('turn.complete', { turnId: 't1' });
  h.$.settings.read = async () => {
    throw new Error('offline');
  };
  await h.event('turn.start', { turnId: 't2', text: 'Synthetic continuation.' });
  await drain(h.step({ ...step, turnId: 't2' }));
  const result = await h.event('command.run', { command: 'router', args: 'effort down' });
  assert.match(result.text, /no matched served response/i);
  assert.equal(h.view().pendingEffort, null);
});

test('Auto preserves history incompatibility when every eligible route is unavailable', async () => {
  const h = harness(JEV_KEY);
  h.files.set(
    CONFIG,
    JSON.stringify({
      routingEngine: 'auto',
      models: { opus: { requiresOwnHistory: true, capability: { xhigh: 3 } } },
    }),
  );
  h.settings({ availableModels: ['opus'] });
  answering(h, jevResponse('high', { high: 1 }));
  await start(h);
  await h.event('command.run', { command: 'router', args: 'pin high' });
  await drain(h.step(step));
  assert.equal(h.view().reason, 'history-incompatible');
  assert.equal(h.loop().suspended, true);
});

test('clear removes the served-effort binding before the next session can queue a command', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, '{}');
  answering(h, jevResponse('low', { low: 1 }));
  await start(h);
  await h.event('command.run', { command: 'router', args: 'pin low' });
  await drain(h.step(step));
  await h.event('session.end', { reason: 'clear' });
  h.clear();
  const result = await h.event('command.run', { command: 'router', args: 'effort down' });
  assert.match(result.text, /no matched served response/i);
  assert.equal(h.view()?.pendingEffort ?? null, null);
});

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

test('a continuation with the first requested effort keeps effort binding available', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, '{}');
  answering(h, jevResponse('low', { low: 1 }));
  await start(h);
  await h.event('command.run', { command: 'router', args: 'off' });
  await drain(h.step({ ...step, effort: 'medium' }));
  await drain(h.step({ ...step, index: 1, effort: 'medium' }));
  await h.event('command.run', { command: 'router', args: 'on' });
  const result = await h.event('command.run', { command: 'router', args: 'effort down' });
  assert.doesNotMatch(result.text, /no matched served response/i);
});

test('a continuation with a different requested effort invalidates effort binding', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, '{}');
  answering(h, jevResponse('low', { low: 1 }));
  await start(h);
  await h.event('command.run', { command: 'router', args: 'off' });
  await drain(h.step({ ...step, effort: 'medium' }));
  await drain(h.step({ ...step, index: 1, effort: 'high' }));
  await h.event('command.run', { command: 'router', args: 'on' });
  const result = await h.event('command.run', { command: 'router', args: 'effort down' });
  assert.match(result.text, /no matched served response/i);
});
