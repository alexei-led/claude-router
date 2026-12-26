import assert from 'node:assert/strict';
import test from 'node:test';
import { WIRE_EFFORT_FROM } from '../lib/wire-effort.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, start, step } from './harness.mjs';
import { jevResponse } from './helpers.mjs';
import { eachRow } from './table.mjs';

const command = (h, args) => h.event('command.run', { command: 'router', args });
const sonnet = 'claude-sonnet-5-6';
const tool = { ...step, index: 1, messageCount: 3 };

async function fixture(mode = 'balanced', version = undefined) {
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
    ['compact', 'off/on', 'reload'],
    (interrupt) => `${interrupt} can see only committed state at the authorization boundary`,
    async (interrupt) => {
      const h = await fixture('quality');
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
    ['start', 'continuation'].flatMap((where) => ['before', 'after'].map((race) => [where, race])),
    ([where, race]) => `a same-model agent hold ${race} the ${where} reservation prevents dispatch`,
    async ([where, race]) => {
      const h = await fixture();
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

test('a reservation conflict cannot fall through to a newly held native model', async () => {
  const h = await fixture();
  await drain(h.step(step));
  await drain(h.step({ ...step, turnId: 'a1-turn', agentId: 'a1' }, { usage: undefined }));
  await h.event('turn.start', { turnId: 'next', text: 'Next' });
  await command(h, 'pin high');
  const { set } = h.$.state;
  let injected = false;
  h.$.state.set = async (ref, value, options) => {
    if (!injected && ref.id === 'main') {
      injected = true;
      await h.event('classic.StopFailure', { hook_event_name: 'StopFailure', agent_id: 'a1', error: 'overloaded' });
    }
    return set(ref, value, options);
  };
  const reply = await drain(h.step({ ...step, turnId: 'next' }));
  assert.ok(h.loop().held[step.model]);
  assert.equal(h.requests.length, 2);
  assert.match(reply.answer, /No eligible model/);
  assert.equal(h.view().pendingPin, 'high');
});

test('a synchronously rejected reservation cannot run the selected model through native fallback', async () => {
  const h = await fixture();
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
    ['in memory', 'after reload', 'after a native prefix and reload', 'after clear'],
    (recovery) => `startup after a competing hold defeats pin publication: ${recovery}`,
    async (recovery) => {
      const version = recovery === 'after reload' ? undefined : WIRE_EFFORT_FROM;
      const h = await fixture('quality', version);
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
        await h.event('turn.start', { turnId: 'gap', text: 'Native' });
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
