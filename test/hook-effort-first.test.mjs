import assert from 'node:assert/strict';
import test from 'node:test';
import { WIRE_EFFORT_FROM } from '../lib/wire-effort.mjs';
import { answering, band, CONFIG, drain, harness, JEV_KEY, press, start, step, texts } from './harness.mjs';
import { jevResponse } from './helpers.mjs';
import { eachRow } from './table.mjs';

const low = jevResponse('low', { low: 1 }, 0, { code: 1 }, 'produce');
const high = jevResponse('high', { high: 1 }, 0, { code: 1 }, 'produce');
const command = (h, args) => h.event('command.run', { command: 'router', args });
// One turn of the event loop.
const tick = async () => {
  await new Promise((resolve) => setImmediate(resolve));
};
const tool = { ...step, index: 1, messageCount: 3 };
const opus = 'claude-opus-5-6';
const sonnet = 'claude-sonnet-5-6';

function fixture(overrides = {}, previous = undefined) {
  const h = harness(JEV_KEY, previous?.preferences, previous?.state);
  h.version(WIRE_EFFORT_FROM);
  h.files.set(
    CONFIG,
    JSON.stringify({
      routingEngine: 'auto',
      autoPolicy: 'effort-first',
      models: {
        haiku: { capability: { medium: 1 } },
        sonnet: { capability: { medium: 2, high: 3 } },
        opus: { capability: { medium: 3, xhigh: 3 } },
      },
      policy: { reviewEveryRequests: 0 },
      ...overrides,
    }),
  );
  answering(h, low);
  return h;
}

test('a held continuation ranks feasible pairs and retains the first request across a Mod reload', async () => {
  const h = fixture();
  await start(h);
  await command(h, 'pin high');
  await drain(h.step(step));
  assert.equal(h.loop().decision.auto.policy, 'effort-first');
  assert.equal(h.requests[0].effort, 'high');
  const resumed = fixture({}, h);
  resumed.settings({ availableModels: ['opus'] });
  await drain(resumed.step(tool));
  assert.equal(resumed.loop().auto.state.turn, 0);
  assert.equal(resumed.loop().decision.auto.route, 'opus@high');
  assert.equal(resumed.requests[0].model, opus);
  assert.equal(resumed.requests[0].effort, 'high');
  assert.equal(resumed.view().phase, 'routed');
  assert.match(texts(await resumed.render()).join(' '), /Auto target opus@high/);
});

test('an ordinary upgrade takes adequate effort on the current model and keeps it on the tool step', async () => {
  const h = fixture({ models: { haiku: { capability: { high: 3 } } }, policy: { upgradeVotes: 1 } });
  h.model(opus);
  const calls = answering(h, jevResponse('medium', { medium: 1 }, 0, { code: 1 }, 'produce'), high);
  await start(h);
  await drain(h.step({ ...step, model: opus }));
  await h.event('turn.start', { turnId: 'next', text: 'SYNTHETIC PRIVATE INPUT' });
  const next = { ...step, turnId: 'next', model: opus };
  await drain(h.step(next));
  assert.equal(h.loop().decision.auto.targetReason, 'effort-first');
  await drain(h.step({ ...next, index: 1 }));
  assert.deepEqual(
    h.requests.map(({ model, effort }) => [model, effort]),
    [
      [opus, 'medium'],
      [opus, 'xhigh'],
      [opus, 'xhigh'],
    ],
  );
  assert.equal(calls.length, 2);
  assert.equal(h.loop().auto.state.turn, 2);
  assert.doesNotMatch(JSON.stringify(h.loop()), /SYNTHETIC PRIVATE INPUT/);
});

test('a review cannot use a high rating for a medium request or vote again on its continuation', async () => {
  const h = fixture({ policy: { reviewEveryRequests: 1 } });
  await start(h);
  await drain(h.step(step));
  answering(h, high);
  await drain(h.step(tool));
  await tick();
  await drain(h.step({ ...tool, index: 2 }));
  assert.equal(h.loop().auto.state.turn, 2);
  assert.equal(h.loop().auto.state.demand, 3);
  assert.equal(h.loop().decision.auto.route, 'opus@medium');
  assert.equal(h.loop().auto.incumbent.model, 'opus');
  assert.equal(h.requests.at(-1).model, opus);
  assert.equal(h.requests.at(-1).effort, 'medium');
});

test('an effort-only review is not announced as a model switch', () =>
  eachRow(
    ['classic', 'effort-first'],
    (autoPolicy) => `an effort-only ${autoPolicy} review is not announced as a model switch`,
    async (autoPolicy) => {
      const h = fixture({
        autoPolicy,
        policy: { reviewEveryRequests: 1 },
        models: { haiku: { capability: { medium: 1, high: 3 } } },
      });
      h.env.set('CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS', '1');
      h.settings({ availableModels: ['haiku'] });
      await start(h);
      await drain(h.step(step));
      answering(h, high);
      await drain(h.step(tool));
      await tick();
      await drain(h.step({ ...tool, index: 2 }));
      assert.equal(h.requests.at(-1).model, step.model);
      assert.equal(h.requests.at(-1).effort, 'high');
      assert.equal(h.view().effort, 'high');
      assert.ok(!h.toasts.some((note) => note.startsWith('Model changed:')));
    },
  ));

test('a temporary tier pin refits a held request without consuming votes or replacing its saved route', async () => {
  const h = fixture();
  await start(h);
  await command(h, 'pin high');
  await drain(h.step(step));
  assert.equal(h.requests[0].model, sonnet);
  assert.equal(h.requests[0].effort, 'high');
  const generation = h.loop().generation;
  await h.event('session.compact', { trigger: 'manual' });
  h.settings({ availableModels: ['opus'] });
  await drain(h.step(tool));
  assert.ok(h.loop().generation > generation);
  assert.equal(h.loop().decision.auto.route, 'opus@high');
  assert.equal(h.requests.at(-1).effort, 'high');
  assert.equal(h.loop().auto.state.turn, 0);
  assert.equal(h.loop().auto.savedPin.pin, 'high');
  h.settings({});
  await h.event('turn.start', { turnId: 'next', text: 'Next' });
  await drain(h.step({ ...step, turnId: 'next' }));
  assert.equal(h.loop().auto.savedPin, null);
  assert.equal(h.loop().auto.state.turn, 1);
  assert.equal(h.requests.at(-1).model, step.model);
});

test('a policy switch resets votes but not startup eligibility or observations', () =>
  eachRow(
    [
      ['classic', 'effort-first'],
      ['effort-first', 'classic'],
      ['effort-first', 'goal-first'],
      ['goal-first', 'effort-first'],
      ['goal-first', 'classic'],
      ['effort-first', 'session'],
      ['session', 'classic'],
      ['session', 'episode'],
      ['episode', 'session'],
    ],
    ([from, to]) => `switching from ${from} to ${to} resets votes but not startup eligibility or observations`,
    async ([from, to]) => {
      const h = fixture({ autoPolicy: from, mode: 'quality' });
      await start(h);
      await drain(h.step(step));
      assert.equal(h.loop().decision.reason, 'startup');
      assert.equal(h.requests[0].model, sonnet);
      const generation = h.loop().generation;
      const next = fixture({ autoPolicy: to, mode: 'quality' }, h);
      await drain(next.step({ ...step, turnId: 'next' }));
      assert.equal(next.loop().auto.state.turn, 1);
      assert.ok(next.loop().generation > generation);
      assert.equal(next.loop().requests, 2);
      assert.ok(next.loop().models[sonnet]);
      assert.equal(next.loop().decision.reason, 'no-evidence');
      assert.equal(next.requests[0].model, step.model);
      assert.equal(next.loop().decision.auto.policy, to === 'classic' ? undefined : to);
    },
  ));

test('a request keeps native fallback ownership across a policy switch', () =>
  eachRow(
    [
      ['classic', 'effort-first'],
      ['effort-first', 'classic'],
      ['effort-first', 'goal-first'],
      ['goal-first', 'effort-first'],
      ['goal-first', 'classic'],
      ['effort-first', 'session'],
      ['session', 'classic'],
      ['session', 'episode'],
      ['episode', 'session'],
    ].flatMap(([from, to]) => ['failed', 'substituted'].map((response) => [[from, to], response])),
    ([[from, to], response]) => `a ${response} request keeps native fallback ownership from ${from} to ${to}`,
    async ([[from, to], response]) => {
      const h = fixture({ autoPolicy: from });
      await start(h);
      await drain(
        h.step(step, response === 'failed' ? { stopReason: null, usage: null } : { usage: { model: sonnet } }),
      );
      assert.equal(h.loop().suspended, true);
      await command(h, 'pin high');
      const next = fixture({ autoPolicy: to }, h);
      const calls = answering(next, high);
      // Echo the original model: a third model would trigger fallback even without suspension.
      const fallback = { ...tool, effort: 23 };
      await drain(next.step(fallback));
      await drain(next.step({ ...fallback, index: 2 }));
      assert.deepEqual(next.requests, [fallback, { ...fallback, index: 2 }]);
      assert.equal(next.view().pendingPin, 'high');
      assert.equal(calls.length, 0);
      await next.event('turn.start', { turnId: 'next', text: 'Next' });
      await drain(next.step({ ...step, turnId: 'next' }));
      assert.equal(next.loop().decision.pinned, true);
      assert.equal(next.view().pendingPin, null);
    },
  ));

test('the next unpinned turn reenters from the actual fallback', () =>
  eachRow(
    [
      ['classic', 'effort-first'],
      ['effort-first', 'classic'],
      ['effort-first', 'goal-first'],
      ['goal-first', 'effort-first'],
      ['goal-first', 'classic'],
      ['effort-first', 'session'],
      ['session', 'classic'],
      ['session', 'episode'],
      ['episode', 'session'],
    ].flatMap(([from, to]) => ['failure', 'substitution', 'last substitution'].map((reply) => [[from, to], reply])),
    ([[from, to], reply]) => `${from} to ${to}: the next unpinned turn reenters from the actual ${reply} fallback`,
    async ([[from, to], reply]) => {
      const h = fixture({ autoPolicy: from });
      answering(h, high);
      await start(h);
      await drain(h.step(step, reply === 'failure' ? { stopReason: null, usage: null } : { usage: { model: opus } }));
      assert.equal(h.requests[0].model, sonnet);
      const next = fixture({ autoPolicy: to }, h);
      if (reply !== 'last substitution') {
        await drain(next.step({ ...tool, model: opus, effort: 'high' }));
        assert.equal(next.requests[0].model, opus);
        assert.equal(next.loop().auto.incumbentId, opus);
        assert.equal(next.loop().auto.incumbentOrigin, 'external-fallback');
        assert.deepEqual(next.loop().auto.state.votes, []);
      }
      await next.event('turn.start', { turnId: 'again', text: 'Another' });
      await drain(next.step({ ...step, turnId: 'again', messageCount: 4 }));
      assert.equal(next.loop().decision.reason, 'reentry');
      assert.equal(next.requests.at(-1).model, step.model);
      assert.equal(next.loop().auto.incumbentOrigin, null);
      assert.equal(next.loop().auto.state.turn, 1);
    },
  ));

test('the first effort survives a mid-turn policy change', () =>
  eachRow(
    [
      ['classic', 'effort-first'],
      ['effort-first', 'classic'],
      ['effort-first', 'goal-first'],
      ['goal-first', 'effort-first'],
      ['goal-first', 'classic'],
      ['effort-first', 'session'],
      ['session', 'classic'],
      ['session', 'episode'],
      ['episode', 'session'],
    ],
    ([from, to]) => `the first effort survives a mid-turn policy change from ${from} to ${to}`,
    async ([from, to]) => {
      const h = fixture({ autoPolicy: from });
      await start(h);
      await drain(h.step(step));
      assert.equal(h.requests[0].effort, 'medium');
      await command(h, 'pin high');
      const next = fixture({ autoPolicy: to }, h);
      const calls = answering(next, high);
      next.settings({ availableModels: ['sonnet'] });
      await drain(next.step(tool));
      assert.equal(next.requests[0].model, sonnet);
      assert.equal(next.requests[0].effort, 'medium');
      assert.equal(next.view().effort, 'medium');
      assert.equal(next.loop().decision.effort, 'medium');
      assert.equal(next.view().pendingPin, 'high');
      assert.equal(calls.length, 0);
    },
  ));

test('an effort command keeps its first effort and temporary ownership across a policy change', () =>
  eachRow(
    [
      ['classic', 'effort-first'],
      ['effort-first', 'classic'],
      ['effort-first', 'goal-first'],
      ['goal-first', 'effort-first'],
      ['goal-first', 'classic'],
      ['effort-first', 'session'],
      ['session', 'classic'],
      ['session', 'episode'],
      ['episode', 'session'],
    ].flatMap(([from, to]) => ['pin high', 'effort up'].map((choice) => [[from, to], choice])),
    ([[from, to], choice]) => `${choice} retains its first effort and temporary ownership from ${from} to ${to}`,
    async ([[from, to], choice]) => {
      const h = fixture({ autoPolicy: from });
      await start(h);
      await drain(h.step(step));
      await h.event('turn.complete', { turnId: step.turnId });
      await command(h, choice);
      await h.event('turn.start', { turnId: 'chosen', text: 'Next' });
      await drain(h.step({ ...step, turnId: 'chosen' }));
      const first = h.requests.at(-1);
      assert.equal(first.effort, 'high');
      await command(h, 'pin low');
      const next = fixture({ autoPolicy: to }, h);
      const calls = answering(next, low);
      await drain(next.step({ ...tool, turnId: 'chosen' }));
      assert.equal(next.requests[0].model, first.model);
      assert.equal(next.requests[0].effort, first.effort);
      assert.equal(next.view().pendingPin, 'low');
      assert.equal(calls.length, 0);
      assert.equal(next.loop().decision.pinned, true);
      if (choice === 'pin high') {
        assert.equal(next.loop().auto.state.turn, 0);
        assert.equal(next.loop().auto.incumbentId, step.model);
      }
    },
  ));

test('a lost response write cannot clear the first sent effort across reload', async () => {
  const h = fixture();
  await start(h);
  await command(h, 'pin high');
  const { set } = h.$.state;
  h.$.state.set = async (ref, value, options) =>
    ref.key === 'loops' && ref.id === 'main' && value.requests > 0
      ? { isSet: false, version: 2 }
      : set(ref, value, options);
  await drain(h.step(step));
  assert.equal(h.requests[0].effort, 'high');
  assert.equal(h.loop().requests, 0);
  const next = fixture({}, h);
  next.settings({ availableModels: ['opus'] });
  await drain(next.step(tool));
  assert.equal(next.requests[0].model, opus);
  assert.equal(next.requests[0].effort, 'high');
  assert.equal(next.loop().decision.auto.route, 'opus@high');
});

test('an unverified first effort after reload passes through instead of choosing a new one', () =>
  eachRow(
    ['write', 'read', 'absent', 'malformed', 'other session', 'other turn', 'clear'],
    (failure) => `an unverified first effort after reload passes through instead of choosing a new effort: ${failure}`,
    async (failure) => {
      const h = fixture();
      await start(h);
      await command(h, 'pin high');
      const { set } = h.$.state;
      if (failure === 'write')
        h.$.state.set = async (ref, value, options) => {
          if (ref.key === 'loops' && ref.id === 'first') throw new Error('unavailable');
          return set(ref, value, options);
        };
      await drain(h.step(step));
      assert.equal(h.requests[0].effort, 'high');
      const next = fixture({}, h);
      if (failure === 'read') {
        const { get } = next.$.state;
        next.$.state.get = async (ref) => {
          if (ref.key === 'loops' && ref.id === 'first') throw new Error('unavailable');
          return get(ref);
        };
      }
      if (failure === 'absent') next.state.delete('loops:first');
      if (failure === 'malformed') next.state.get('loops:first').value.effort = 'bogus';
      if (failure === 'other session') next.$.session.id = async () => 's2';
      if (failure === 'clear') {
        await next.event('session.end', { reason: 'clear' });
        next.clear();
      }
      next.settings({ availableModels: ['opus'] });
      const incoming = failure === 'other turn' ? { ...tool, turnId: 'another' } : tool;
      await drain(next.step(incoming));
      assert.deepEqual(next.requests, [incoming]);
      assert.equal(next.view().routeSnapshot, null);
    },
  ));

// Simulate a host correcting the step index between selection and dispatch. A tool step
// carries the first effort; a first step can instead take the newly selected high effort.
test('a late hold change refits once without a second vote, and a second change falls back', () =>
  eachRow(
    [false, true],
    (twice) =>
      `a late hold change ${twice ? 'followed by a second change falls back' : 'refits once'} without a second vote`,
    async (twice) => {
      const h = fixture({ policy: { reviewEveryRequests: 1 } });
      const calls = answering(h, low, high);
      await start(h);
      await drain(h.step(step));
      await drain(h.step(tool));
      await tick();
      const event = { ...tool, index: 0 };
      const { set } = h.$.state;
      // Change the hold once during preflight and again during the only reservation.
      const { read } = h.$.settings;
      h.$.settings.read = async (...args) => {
        h.$.settings.read = read;
        event.index = 2;
        return read(...args);
      };
      let writes = 0;
      h.$.state.set = async (ref, value, options) => {
        const written = await set(ref, value, options);
        if (ref.id === 'main' && h.requests.length === 2) {
          writes++;
          if (twice) event.index = 0;
        }
        return written;
      };
      await drain(h.step(event));
      assert.equal(calls.length, 2);
      assert.equal(h.requests.length, 3);
      assert.equal(h.requests[2].model, twice ? step.model : opus);
      assert.equal(h.requests[2].effort, 'medium');
      assert.equal(writes, 1, 'no proposal or rollback written before dispatch');
      assert.equal(h.loop().auto.state.turn, twice ? 1 : 2);
      if (twice) assert.equal(h.loop().suspended, true);
      await h.event('turn.complete', { turnId: step.turnId });
      const rows = h.preferences.get('decisions:v1:s1').rows;
      assert.ok(!rows.some((row) => row.route === `${sonnet}@high`));
      if (!twice) assert.ok(rows.some((row) => row.route === `${opus}@medium`));
      assert.ok(!h.toasts.some((toast) => toast.includes('Sonnet')));
      if (!twice) assert.equal(h.view().routeSnapshot?.route, 'opus@medium');
    },
  ));

function restricted() {
  return fixture({
    models: {
      haiku: { autoUse: { balanced: 'never' } },
      sonnet: { capability: { medium: 1 } },
      opus: { efforts: ['xhigh'], capability: { xhigh: 3 } },
    },
  });
}

test('an excluded native model is not dispatched when the only alternative lacks the held effort', async () => {
  const h = restricted();
  await start(h);
  await drain(h.step(step));
  assert.equal(h.requests[0].model, sonnet);
  h.settings({ availableModels: ['opus'] });
  const result = await drain(h.step(tool));
  assert.match(result.answer, /No eligible model/);
  assert.equal(h.requests.length, 1);
});

test('a late correction opens an initially empty candidate pool before native refusal', async () => {
  const h = restricted();
  await start(h);
  await drain(h.step(step));
  h.settings({ availableModels: ['opus'] });
  const event = { ...tool };
  const { set } = h.$.state;
  h.$.state.set = async (ref, value, options) => {
    const written = await set(ref, value, options);
    if (ref.id === 'main' && h.requests.length === 1) event.index = 0;
    return written;
  };
  await drain(h.step(event));
  assert.equal(h.requests.length, 2);
  assert.equal(h.requests[1].model, opus);
  assert.equal(h.requests[1].effort, 'xhigh');
  assert.equal(h.view().routeSnapshot?.route, 'opus@xhigh');
  assert.equal(h.loop().auto.state.turn, 1);
});

test('a lost continuation write shows only the native request', () =>
  eachRow(
    ['rejected', 'thrown'],
    (failure) => `a ${failure} continuation write shows only the native request in both surfaces and the route line`,
    async (failure) => {
      const h = fixture();
      await start(h);
      await drain(h.step(step));
      h.settings({ availableModels: ['opus'] });
      const { set } = h.$.state;
      const visible = [];
      h.$.state.set = async (ref, value, options) => {
        if (ref.key === 'view') visible.push(value);
        if (ref.key === 'loops' && ref.id === 'main') {
          if (failure === 'thrown') throw new Error('unavailable');
          return { isSet: false, version: 9 };
        }
        return set(ref, value, options);
      };
      await drain(h.step(tool));
      assert.deepEqual(h.requests, [step, tool]);
      assert.equal(h.loop().requests, 1);
      assert.ok(
        !visible.some(
          (view) =>
            view.selectedModel === opus ||
            view.lastSwitch?.to?.model === opus ||
            view.routeSnapshot?.route?.startsWith('opus@'),
        ),
      );
      const view = h.view();
      assert.equal(view.selectedModel, tool.model);
      assert.equal(view.actualModel, tool.model);
      assert.equal(view.effort, tool.effort);
      assert.equal(view.routeSnapshot, null);
      assert.match((await band(h)).line, /Haiku/);
      for (const surface of ['terminal', 'desktop'])
        assert.match(texts(await h.render(undefined, surface)).join(' '), /Haiku/);
      await h.event('turn.complete', { turnId: step.turnId });
      const line = h.state.get('lines:rl-t1').value;
      assert.equal(line.model, tool.model);
      assert.equal(line.effort, tool.effort);
    },
  ));

test('a substitute after a lost write shows the requested effort only for the requested model', async () => {
  const h = fixture();
  await start(h);
  await drain(h.step(step));
  h.settings({ availableModels: ['opus'] });
  const { set } = h.$.state;
  h.$.state.set = async (ref, value, options) =>
    ref.id === 'main' ? { isSet: false, version: 99 } : set(ref, value, options);
  await drain(h.step(tool, { usage: { model: sonnet } }));
  assert.equal(h.view().actualModel, sonnet);
  assert.equal(h.view().selectedModel, tool.model);
  assert.equal(h.view().effort, 'medium');
  await h.event('turn.complete', { turnId: step.turnId });
  const line = h.state.get('lines:rl-t1').value;
  assert.equal(line.model, sonnet);
  assert.equal(line.effort, null);
});

test('a rejected review write cannot publish its switch, advice, or request', async () => {
  const h = fixture({ policy: { reviewEveryRequests: 1 } });
  await start(h);
  await drain(h.step(step));
  answering(h, high);
  await drain(h.step(tool));
  await tick();
  const { set } = h.$.state;
  let rejected = false;
  const views = [];
  h.$.state.set = async (ref, value, options) => {
    if (ref.key === 'view') views.push(value);
    if (ref.id === 'main' && h.requests.length === 2) {
      rejected = true;
      return { isSet: false, version: 99 };
    }
    return set(ref, value, options);
  };
  const incoming = { ...tool, index: 2, effort: 'low' };
  await drain(h.step(incoming));
  assert.equal(rejected, true);
  assert.deepEqual(h.requests.at(-1), incoming);
  // Native forwarding leaves low on the event, but the 5.x tool step keeps medium.
  assert.equal(h.view().effort, step.effort);
  assert.equal(h.view().delegatedEffort, step.effort);
  assert.ok(!views.some((v) => v.lastSwitch?.to.model === opus || v.adviceChoice === 'high'));
  assert.ok(!h.toasts.some((t) => t.includes('Opus')));
});

test('an interrupt after a successful reservation does not spend or lock the command', () =>
  eachRow(
    ['pin high', 'effort up'].flatMap((action) => ['new turn', 'reload'].map((interrupt) => [action, interrupt])),
    ([action, interrupt]) => `${interrupt} after a successful reservation does not spend or lock ${action}`,
    async ([action, interrupt]) => {
      const h = fixture();
      await start(h);
      await drain(h.step(step));
      await h.event('turn.complete', { turnId: step.turnId });
      await command(h, action);
      await h.event('turn.start', { turnId: 'pending', text: 'Next' });
      const { set } = h.$.state;
      let interrupted = false;
      const logs = [];
      h.$.ui.log = (text) => logs.push(text);
      h.$.state.set = async (ref, value, options) => {
        const result = await set(ref, value, options);
        if (!interrupted && ref.id === 'main' && h.requests.length === 1 && result.isSet) {
          interrupted = true;
          if (interrupt === 'reload') await h.event('session.start', { cwd: '/fixture' });
          else await h.event('turn.start', { turnId: 'replacement', text: 'Replacement' });
        }
        return result;
      };
      const event = { ...step, turnId: 'pending' };
      await drain(h.step(event));
      assert.equal(interrupted, true);
      assert.equal(h.loop().turnId, step.turnId);
      assert.deepEqual(h.requests.at(-1), event);
      assert.notEqual(h.view().selectedModel, sonnet);
      assert.ok(!logs.some((text) => text.startsWith('router decision ')));
      if (action === 'pin high') {
        assert.equal(h.view().pendingPin, 'high');
        await press(h, 'pin', 'none');
        assert.equal(h.view().pendingPin, null);
      } else {
        assert.equal(h.view().pendingEffort?.effort, 'high');
        assert.match((await command(h, 'effort cancel')).text, /cancelled/);
      }
    },
  ));

test('a pin captured before an index correction waits for a new prompt', async () => {
  const h = fixture();
  await start(h);
  const read = h.$.settings.read;
  h.$.settings.read = async () => null;
  await drain(h.step(step));
  h.$.settings.read = read;
  await command(h, 'pin high');
  const event = { ...step };
  const { set } = h.$.state;
  let writes = 0;
  h.$.state.set = async (ref, value, options) => {
    if (ref.id === 'main' && h.requests.length === 1) {
      writes++;
      event.index = 1;
    }
    return set(ref, value, options);
  };
  await drain(h.step(event));
  assert.equal(writes, 1);
  assert.deepEqual(h.requests, [step, event]);
  assert.equal(h.view().pendingPin, 'high');
  await press(h, 'pin', 'none');
  assert.equal(h.view().pendingPin, null);
  h.$.state.set = set;
  await drain(h.step({ ...tool, index: 2 }));
  assert.deepEqual(h.requests.at(-1), { ...tool, index: 2 });
  assert.ok(!h.loop()?.auto?.savedPin);
  assert.ok(!h.loop()?.hasRoutedDecision);
  await h.event('turn.start', { turnId: 'later', text: 'Another' });
  await drain(h.step({ ...step, turnId: 'later' }));
  assert.equal(h.loop().auto.state.turn, 1);
  assert.equal(h.loop().decision.pinned, false);
});

test('a lost continuation write and a native refusal leave the rest of the turn with the engine', () =>
  eachRow(
    ['failure', 'substitution'],
    (kind) => `a lost continuation write and native ${kind} leave the rest of the turn with the engine`,
    async (kind) => {
      const h = fixture();
      await start(h);
      await drain(h.step(step));
      h.settings({ availableModels: ['opus'] });
      const { set } = h.$.state;
      h.$.state.set = async (ref, value, options) =>
        ref.id === 'main' ? { isSet: false, version: 99 } : set(ref, value, options);
      await drain(h.step(tool, kind === 'failure' ? { stopReason: null, usage: null } : { usage: { model: sonnet } }));
      assert.equal(h.loop().requests, 1);
      h.$.state.set = set;
      const resumed = kind === 'failure' ? h : fixture({}, h);
      resumed.settings({ availableModels: ['opus'] });
      const echo = { ...tool, index: 2, effort: 23 };
      await drain(resumed.step(echo));
      assert.deepEqual(resumed.requests.at(-1), echo);
      assert.equal(resumed.loop().suspended, true);
      assert.equal(resumed.loop().auto.incumbent.effort, step.effort);
      assert.equal(resumed.loop().auto.incumbentOrigin, 'external-fallback');
      resumed.settings({});
      answering(resumed, high);
      await resumed.event('turn.start', { turnId: 'later', text: 'Another' });
      await drain(resumed.step({ ...step, turnId: 'later', messageCount: 4 }));
      assert.equal(resumed.loop().decision.reason, 'reentry');
    },
  ));

test('a failed final write preserves the winning hold, pin and native substitute', () =>
  eachRow(
    ['lost', 'thrown'],
    (result) => `a ${result} final write preserves the winning hold, pin and native substitute`,
    async (result) => {
      const h = fixture();
      await start(h);
      await command(h, 'pin high');
      const { set } = h.$.state;
      const logs = [];
      h.$.ui.log = (text) => logs.push(text);
      let won;
      h.$.state.set = async (ref, value, options) => {
        if (ref.id === 'main' && !won) {
          won = await set(ref, { ...value, held: { [sonnet]: { until: Date.now() + 60000 } } }, options);
          if (result === 'thrown') throw new Error('write failed');
        }
        return set(ref, value, options);
      };
      await drain(h.step(step, { usage: { model: opus } }));
      assert.equal(won?.isSet, true);
      assert.deepEqual(h.requests, [step]);
      assert.equal(h.state.get('loops:main').version, won.version);
      assert.ok(h.loop().held[sonnet]);
      assert.equal(h.loop().decision, null);
      assert.equal(h.view().pendingPin, 'high');
      assert.equal(h.view().selectedModel, step.model);
      assert.equal(h.view().actualModel, opus);
      assert.equal(h.view().routeSnapshot, null);
      assert.ok(!logs.some((text) => text.startsWith('router decision ')));
      assert.match((await band(h)).line, /Opus/);
      await h.event('turn.complete', { turnId: step.turnId });
      const line = h.state.get('lines:rl-t1')?.value;
      assert.equal(line?.model, opus);
      assert.equal(line?.effort, null);
      await press(h, 'pin', 'none');
      assert.equal(h.view().pendingPin, null);
      await h.event('turn.start', { turnId: 'next', text: 'Fresh' });
      await drain(h.step({ ...step, turnId: 'next' }));
      assert.equal(h.loop().decision.pinned, false);
      assert.equal(h.loop().auto.state.turn, 1);
    },
  ));

test('a final hold cannot be retried through the native alias', () =>
  eachRow(
    [
      [step.model, step.model],
      [step.model, `${step.model}[1m]`],
      [step.model, 'haiku'],
      ['claude-haiku-4-5', 'claude-haiku-4-5-20251001'],
      ['claude-haiku-4-5-20251001', 'claude-haiku-4-5'],
    ],
    ([model, native]) => `a final hold on ${model} cannot be retried through native ${native}`,
    async ([model, native]) => {
      const h = fixture({
        models: {
          haiku: { id: model, capability: { medium: 3 } },
          opus: { capability: {} },
          sonnet: { capability: {} },
        },
      });
      h.model(model);
      await start(h);
      await command(h, 'pin high');
      const { set } = h.$.state;
      let won;
      h.$.state.set = async (ref, value, options) => {
        if (ref.id === 'main' && !won)
          won = await set(ref, { ...value, held: { [model]: { until: Date.now() + 60000 } } }, options);
        return set(ref, value, options);
      };
      const reply = await drain(h.step({ ...step, model: native }));
      assert.equal(won?.isSet, true);
      assert.deepEqual(h.requests, []);
      assert.match(reply.answer, /No eligible model/);
      assert.equal(h.view().pendingPin, 'high');
      assert.notEqual(h.view().phase, 'choosing');
      assert.equal(h.state.get('loops:main').version, won.version);
      assert.equal(h.loop().decision, null);
    },
  ));

test('a substituted reply after an acknowledged pin survives a lost response write in the display only', async () => {
  const h = fixture();
  await start(h);
  await command(h, 'pin high');
  const { set } = h.$.state;
  let won;
  h.$.state.set = async (ref, value, options) => {
    if (ref.id === 'main' && value.requests === 1 && !won)
      won = await set(ref, { ...h.loop(), held: { [step.model]: { until: Date.now() + 60000 } } }, options);
    return set(ref, value, options);
  };
  await drain(h.step(step, { usage: { model: opus } }));
  assert.deepEqual(h.requests, [{ ...step, model: sonnet, effort: 'high' }]);
  assert.equal(h.state.get('loops:main').version, won.version);
  assert.ok(h.loop().held[step.model]);
  assert.equal(h.loop().auto.savedPin.pin, 'high');
  assert.equal(h.view().pendingPin, null);
  assert.equal(h.view().selectedModel, sonnet);
  assert.equal(h.view().actualModel, opus);
  assert.match((await band(h)).line, /Opus/);
  await h.event('turn.complete', { turnId: step.turnId });
  const line = h.state.get('lines:rl-t1').value;
  assert.equal(line.model, opus);
  assert.equal(line.effort, null);
});

test('publication starts with the send and a losing publication cannot overwrite a newer hold', async () => {
  const h = fixture();
  await start(h);
  await command(h, 'pin high');
  const { set } = h.$.state;
  const entered = Promise.withResolvers();
  const resume = Promise.withResolvers();
  h.$.state.set = async (ref, value, options) => {
    if (ref.id === 'main' && value.decision?.pinned) {
      entered.resolve();
      await resume.promise;
    }
    return set(ref, value, options);
  };
  const pending = drain(h.step(step, { usage: { model: opus } }));
  await entered.promise;
  const requests = h.requests.slice();
  const prior = h.state.get('loops:main');
  const won = await set(
    { key: 'loops', id: 'main' },
    { ...prior.value, held: { [sonnet]: { until: Date.now() + 60000 } } },
    { ifVersion: prior.version },
  );
  resume.resolve();
  await pending;
  assert.deepEqual(requests, [{ ...step, model: sonnet, effort: 'high' }]);
  assert.equal(won.isSet, true);
  assert.equal(h.state.get('loops:main').version, won.version);
  assert.equal(h.loop().decision, null);
  assert.ok(h.loop().held[sonnet]);
  assert.equal(h.view().pendingPin, null);
  assert.equal(h.view().actualModel, opus);
});

test('a superseded first decision cannot spend startup or seed the next vote', async () => {
  const h = fixture({ mode: 'quality' });
  await start(h);
  const { set } = h.$.state;
  let interrupted = false;
  h.$.state.set = async (ref, value, opts) => {
    const result = await set(ref, value, opts);
    if (!interrupted && ref.id === 'main' && result.isSet) {
      interrupted = true;
      await h.event('turn.start', { turnId: 'replacement', text: 'Next' });
    }
    return result;
  };
  await drain(h.step(step));
  assert.equal(interrupted, true);
  assert.deepEqual(h.requests, [step]);
  assert.ok(!h.loop()?.hasRoutedDecision);
  assert.ok(!h.loop()?.auto);
  await drain(h.step({ ...step, turnId: 'replacement' }));
  assert.equal(h.requests[1].model, sonnet);
  assert.equal(h.loop().decision.reason, 'startup');
  assert.equal(h.loop().auto.state.turn, 1);
});

test('a superseded review cannot move the incumbent or contribute votes on the next turn', async () => {
  const h = fixture({ policy: { reviewEveryRequests: 1 } });
  await start(h);
  await drain(h.step(step));
  answering(h, high);
  await drain(h.step(tool));
  await tick();
  const committed = structuredClone(h.loop().auto);
  const { set } = h.$.state;
  let interrupted = false;
  h.$.state.set = async (ref, value, opts) => {
    const result = await set(ref, value, opts);
    if (!interrupted && ref.id === 'main' && result.isSet) {
      interrupted = true;
      await h.event('turn.start', { turnId: 'replacement', text: 'Next' });
    }
    return result;
  };
  await drain(h.step({ ...tool, index: 2 }));
  assert.equal(interrupted, true);
  assert.equal(h.requests.at(-1).model, step.model);
  assert.deepEqual(h.loop().auto, committed);
  answering(h, low);
  await drain(h.step({ ...step, turnId: 'replacement', messageCount: 4 }));
  assert.equal(h.requests.at(-1).model, step.model);
  assert.equal(h.loop().auto.state.turn, 2);
});

test('a same-index retry cannot reuse a cancelled pin or stale availability after a lost final write', async () => {
  const h = fixture();
  await start(h);
  await command(h, 'pin high');
  const { set } = h.$.state;
  let attempt = 0;
  h.$.state.set = async (ref, value, options) => {
    if (ref.id === 'main' && ++attempt === 1) return { isSet: false, version: 88 };
    return set(ref, value, options);
  };
  await drain(h.step(step));
  assert.equal(h.view().pendingPin, 'high');
  await press(h, 'pin', 'none');
  h.settings({ availableModels: ['opus'] });
  const calls = answering(h, low);
  await drain(h.step(step));
  assert.equal(calls.length, 1);
  assert.equal(h.requests.at(-1).model, opus);
  assert.equal(h.loop().decision.pinned, false);
  assert.equal(h.loop().auto.savedPin, null);
});

test('a rejected first decision cannot spend a pin or dispatch the discarded request', async () => {
  const h = fixture();
  await start(h);
  await command(h, 'pin high');
  const { set } = h.$.state;
  h.$.state.set = async (ref, value, options) =>
    ref.id === 'main' ? { isSet: false, version: 0 } : set(ref, value, options);
  await drain(h.step(step));
  assert.deepEqual(h.requests, [step]);
  assert.equal(h.view().pendingPin, 'high');
  assert.equal(h.loop()?.hasRoutedDecision ?? false, false);
});

test('a stale answer after reload cannot send an effort-first route under classic Auto', async () => {
  const h = fixture();
  const answer = Promise.withResolvers();
  h.http(() => answer.promise);
  await start(h);
  const pending = drain(h.step(step));
  await tick();
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'auto' }));
  await h.event('session.start', { cwd: '/fixture' });
  answer.resolve({ ok: true, status: 200, headers: {}, text: JSON.stringify(high) });
  await pending;
  assert.deepEqual(h.requests, [step]);
  assert.ok(!h.loop()?.auto);
});

test('manual control cancels pending classification and sends only the native request', async () => {
  const h = fixture();
  const answer = Promise.withResolvers();
  h.http(() => answer.promise);
  await start(h);
  const pending = drain(h.step(step));
  await tick();
  await command(h, 'off');
  answer.resolve({ ok: true, status: 200, headers: {}, text: JSON.stringify(high) });
  await pending;
  assert.deepEqual(h.requests, [step]);
  assert.equal(h.view().mode, 'manual');
  assert.ok(!h.loop()?.auto);
});

test('an index-zero retry stays native after a lost reply write', () =>
  eachRow(
    [false, true].flatMap((reload) => ['substitution', 'failed reply'].map((failure) => [reload, failure])),
    ([reload, failure]) =>
      `${failure} keeps an index-zero retry native after a lost reply write${reload ? ' and reload' : ''}`,
    async ([reload, failure]) => {
      const h = fixture();
      await start(h);
      await command(h, 'pin high');
      const { set } = h.$.state;
      h.$.state.set = async (ref, value, options) =>
        ref.id === 'main' && value.requests > 0 ? { isSet: false, version: 99 } : set(ref, value, options);
      await drain(
        h.step(step, failure === 'substitution' ? { usage: { model: opus } } : { stopReason: null, usage: null }),
      );
      h.$.state.set = set;
      assert.equal(h.requests[0].model, sonnet);
      assert.equal(h.loop().suspended, false);
      assert.equal(h.state.get('loops:first').value.suspended, true);
      const resumed = reload ? fixture({}, h) : h;
      await drain(resumed.step(step));
      assert.deepEqual(resumed.requests.at(-1), step);
      assert.equal(resumed.state.get('loops:first').value.model, sonnet);
      assert.equal(resumed.state.get('loops:first').value.effort, 'high');
      assert.equal(resumed.state.get('loops:first').value.suspended, true);
      await drain(resumed.step(tool));
      assert.deepEqual(resumed.requests.at(-1), tool);
    },
  ));

test('an authorized index-zero retry replaces the native effort across reload', () =>
  eachRow(
    ['ok', 'rejected', 'thrown'],
    (write) => `an authorized index-zero retry replaces the native effort across reload: first record ${write}`,
    async (write) => {
      const h = fixture();
      await start(h);
      const { read } = h.$.settings;
      h.$.settings.read = async () => null;
      await drain(h.step(step));
      h.$.settings.read = read;
      assert.equal(h.state.get('loops:first').value.effort, 'medium');
      await command(h, 'pin high');
      const { set } = h.$.state;
      h.$.state.set = async (ref, value, options) => {
        if (ref.id === 'first') {
          if (write === 'thrown') throw new Error('unavailable');
          if (write === 'rejected') return { isSet: false, version: 1 };
        }
        return set(ref, value, options);
      };
      await drain(h.step(step));
      assert.deepEqual(h.requests.at(-1), { ...step, model: sonnet, effort: 'high' });
      assert.equal(h.loop().decision.pinned, true);
      assert.equal(h.state.get('loops:first').value.effort, write === 'ok' ? 'high' : 'medium');
      const next = fixture({}, h);
      next.settings({ availableModels: ['opus'] });
      await drain(next.step(tool));
      if (write === 'ok') {
        assert.deepEqual(next.requests, [{ ...tool, model: opus, effort: 'high' }]);
      } else {
        assert.deepEqual(next.requests, [tool]);
        assert.equal(next.view().effort, null);
        assert.equal(next.loop().lastRequest.effort, null);
        assert.equal(next.loop().suspended, true);
      }
    },
  ));

test('a suspension-only record cannot gain an invented first pair from an index-zero retry', async () => {
  const h = fixture();
  await start(h);
  await command(h, 'pin high');
  await drain(h.step(step));
  h.state.set('loops:first', { version: 9, value: { sessionId: 's1', turnId: step.turnId, suspended: true } });
  const resumed = fixture({}, h);
  await drain(resumed.step(step));
  assert.deepEqual(resumed.requests, [step]);
  const saved = resumed.state.get('loops:first').value;
  assert.equal(saved.suspended, true);
  assert.equal(saved.model, undefined);
  assert.equal(saved.effort, undefined);
});
