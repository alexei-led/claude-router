import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULTS } from '../lib/config.mjs';
import { autoModelAllowed, emptyLoop, onOwnModel } from '../lib/route.mjs';
import { WIRE_EFFORT_FROM } from '../lib/wire-effort.mjs';
import {
  answering,
  CONFIG,
  drain,
  harness,
  JEV_KEY,
  press,
  projectPatch,
  projectRecord,
  start,
  step,
} from './harness.mjs';
import { jevResponse, user } from './helpers.mjs';
import { eachRow } from './table.mjs';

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

test('a held alias reserves its physical model against the native model', () =>
  eachRow(
    [
      [id, 'haiku', id, true],
      [id, id, 'haiku', true],
      [id, 'haiku[1m]', `${id}[1m]`, true],
      [id, 'haiku', 'haiku[1m]', true],
      ['claude-haiku-4-5', 'haiku', 'claude-haiku-4-5-20251001', true],
      ['claude-haiku-4-5', 'claude-haiku-4-5-20251001', 'haiku', true],
      [id, 'claude-opus-5-6', id, false],
      ['claude-haiku-4-5', 'claude-haiku-4-5-20251002', 'claude-haiku-4-5-20251001', false],
    ],
    ([, held, native]) => `reservation conflict held ${held} against native ${native}`,
    async ([configured, held, native, blocked]) => {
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
    },
  ));

test('a resumed view read failure respects the native exclusion', () =>
  eachRow(
    ['auto', 'manual'].flatMap((mode) => ['classic', 'effort-first'].map((policy) => [mode, policy])),
    ([mode, policy]) => `resumed ${mode} ${policy} view read failure respects native exclusion`,
    async ([mode, policy]) => {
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
    },
  ));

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

test('a prior agent hold under any alias excludes the physical model from Auto ranking', () =>
  eachRow(
    ['haiku', 'haiku[1m]', id],
    (held) => `a prior agent hold under ${held} excludes the physical model from Auto ranking`,
    async (held) => {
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
    },
  ));

test('a classifier outage never sends a held native model', () =>
  eachRow(
    ['haiku', 'haiku[1m]', id],
    (held) => `classifier outage never sends native held under ${held}`,
    async (held) => {
      const h = create(settings());
      h.model(id);
      await start(h);
      await drain(h.step(step));
      await drain(h.step({ ...step, turnId: 'agent', agentId: 'a1', model: held }, { usage: undefined }));
      await h.event('classic.StopFailure', { hook_event_name: 'StopFailure', agent_id: 'a1', error: 'overloaded' });
      assert.ok(h.loop().held[held]);
      answering(h, {});
      for (let i = 1; i <= 4; i++) {
        const turnId = `outage-${i}`;
        await h.event('turn.start', { turnId, text: 'Next' });
        const before = h.requests.length;
        await drain(h.step({ ...step, turnId }));
        assert.equal(h.requests.length, before + 1);
        assert.notEqual(h.requests.at(-1).model, id, `turn ${i}`);
      }
    },
  ));

test('classifier outage checks the engine request as well as the session model', async () => {
  const h = create(settings());
  h.model(id);
  await start(h);
  await drain(h.step(step));
  await drain(h.step({ ...step, turnId: 'agent', agentId: 'a1', model: 'opus' }, { usage: undefined }));
  await h.event('classic.StopFailure', { hook_event_name: 'StopFailure', agent_id: 'a1', error: 'overloaded' });
  answering(h, {});
  for (let i = 1; i <= 4; i++) {
    const turnId = `engine-${i}`;
    await h.event('turn.start', { turnId, text: 'Next' });
    const before = h.requests.length;
    await drain(h.step({ ...step, turnId, model: 'claude-opus-5-6' }));
    assert.equal(h.requests.length, before + 1);
    assert.notEqual(h.requests.at(-1).model, 'claude-opus-5-6', `turn ${i}`);
  }
});

test('Auto outage accounts for resolved IDs, account holds, ineligible IDs and both request identities', () => {
  const config = { ...DEFAULTS, routingEngine: 'auto' };
  const loop = emptyLoop(config, id);
  const chosen = { decision: { model: 'claude-sonnet-5-6', keyword: null } };
  const input = { facts: { effort: 'medium' }, nativeModel: id, engineModel: id, now: 1000, contextKnown: false };
  assert.equal(onOwnModel(config, loop, chosen, input).decision.reason, 'classifier-unavailable');
  for (const [name, changes, facts] of [
    [
      'resolved native',
      { resolutions: { [id]: `${id}-20261218` }, held: { haiku: { until: 2000 } } },
      { nativeModel: `${id}-20261218`, engineModel: `${id}-20261218` },
    ],
    [
      'resolved engine',
      { resolutions: { [id]: `${id}-20261218` }, held: { haiku: { until: 2000 } } },
      { nativeModel: 'claude-sonnet-5-6', engineModel: `${id}-20261218` },
    ],
    ['ineligible alias', { ineligible: ['haiku'] }, {}],
  ]) {
    assert.equal(onOwnModel(config, { ...loop, ...changes }, chosen, { ...input, ...facts }), chosen, name);
  }
  assert.equal(onOwnModel(config, loop, chosen, { ...input, accountHolds: { plan: { until: 2000 } } }), chosen);
  assert.notEqual(onOwnModel(config, loop, chosen, { ...input, accountHolds: { plan: { until: 500 } } }), chosen);
  const table = { ...config, routingEngine: 'table' };
  assert.notEqual(onOwnModel(table, { ...loop, held: { haiku: { until: 2000 } } }, chosen, input), chosen);
  const blind = { ...table, models: { ...table.models, haiku: { ...table.models.haiku, imageInput: false } } };
  for (const [hasImages, nativeModel, stays] of [
    [true, id, true],
    [true, 'claude-sonnet-5-6', true],
    [false, id, false],
  ]) {
    const facts = { ...input.facts, hasImages };
    assert.equal(onOwnModel(blind, loop, chosen, { ...input, nativeModel, facts }) === chosen, stays);
  }
});

const rule = (id, value) => ({ id, autoUse: { balanced: value } });

test('aliases, snapshots, suffixes and collisions cannot bypass the strictest matching rule', () => {
  const config = {
    models: {
      haiku: rule(id, 'never'),
      mirror: rule(id, 'always'),
      dated: rule('claude-haiku-4-5', 'never'),
      other: rule('claude-sonnet-5-6', 'always'),
      'claude-sonnet-5-6': rule('custom-model', 'never'),
    },
  };
  for (const name of [
    'haiku',
    'haiku[1m]',
    id,
    `${id}[1m]`,
    'mirror',
    'dated',
    'claude-haiku-4-5-20251001',
    'claude-sonnet-5-6',
    'custom-model',
  ])
    assert.equal(autoModelAllowed(config, name, 'balanced'), false, name);
  assert.equal(autoModelAllowed(config, 'claude-haiku-4-5-20251002', 'balanced'), true);
  assert.equal(autoModelAllowed(config, 'unknown-model', 'balanced'), true);
});

test('recovery-only aliases need recovery and never remains forbidden', () => {
  const config = { models: { a: rule(id, 'recovery'), b: rule(id, 'always') } };
  for (const name of ['a', 'b', id, 'a[1m]']) {
    assert.equal(autoModelAllowed(config, name, 'balanced'), false, name);
    assert.equal(autoModelAllowed(config, name, 'balanced', true), true, name);
  }
  config.models.b = rule(id, 'never');
  assert.equal(autoModelAllowed(config, 'a', 'balanced', true), false);
});

test('a native alias cannot bypass an excluded route when no candidate is eligible', () =>
  eachRow(
    ['haiku', 'haiku[1m]', id],
    (model) => `native ${model} cannot bypass an excluded route when no candidate is eligible`,
    async (model) => {
      const h = harness(JEV_KEY);
      h.version(WIRE_EFFORT_FROM);
      h.files.set(
        CONFIG,
        JSON.stringify({
          routingEngine: 'auto',
          autoPolicy: 'effort-first',
          models: { haiku: { autoUse: { balanced: 'never' } } },
          policy: { reviewEveryRequests: 0 },
        }),
      );
      h.settings({ availableModels: ['haiku'] });
      answering(h, jevResponse('low', { low: 1 }, 0, { code: 1 }, 'produce'));
      await start(h);
      const result = await drain(h.step({ ...step, model }));
      assert.equal(h.requests.length, 0);
      assert.match(result.answer, /No eligible model/);
    },
  ));

test('the final send guard refuses an excluded native model after a view read failure', () =>
  eachRow(
    ['classic', 'effort-first'].flatMap((policy) => ['haiku', 'haiku[1m]', id].map((native) => [policy, native])),
    ([policy, native]) => `${policy} final send guard refuses excluded ${native} after a view read failure`,
    async ([policy, native]) => {
      const h = harness(JEV_KEY);
      h.version(WIRE_EFFORT_FROM);
      h.files.set(
        CONFIG,
        JSON.stringify({
          routingEngine: 'auto',
          autoPolicy: policy,
          models: { haiku: { autoUse: { balanced: 'never' } } },
        }),
      );
      await start(h);
      const get = h.$.state.get;
      h.$.state.get = async (ref) => {
        if (ref.key === 'view') throw new Error('synthetic read failure');
        return get(ref);
      };
      const response = await drain(h.step({ ...step, model: native }));
      assert.equal(h.requests.length, 0);
      assert.match(response.answer, /routing mode/i);
    },
  ));

test('a recovery-only native alias is not served on an ordinary start', () =>
  eachRow(
    ['classic', 'effort-first'],
    (policy) => `${policy} does not serve a recovery-only native alias on an ordinary start`,
    async (policy) => {
      const h = harness(JEV_KEY);
      h.version(WIRE_EFFORT_FROM);
      h.files.set(
        CONFIG,
        JSON.stringify({
          routingEngine: 'auto',
          autoPolicy: policy,
          models: { haiku: { autoUse: { balanced: 'recovery' } } },
        }),
      );
      h.settings({ availableModels: ['haiku'] });
      answering(h, jevResponse('low', { low: 1 }, 0, { code: 1 }, 'produce'));
      await start(h);
      const result = await drain(h.step({ ...step, model: 'haiku' }));
      assert.equal(h.requests.length, 0);
      assert.match(result.answer, /No eligible model/);
    },
  ));

const command = async (h, args) => (await h.event('command.run', { command: 'router', args })).text;
async function open(file = {}, previous, local) {
  const h = harness(JEV_KEY, previous?.preferences);
  h.files.set(CONFIG, JSON.stringify(file));
  if (local) h.files.set('/fixture/project/.claude/router.local.json', JSON.stringify(local));
  h.model('claude-sonnet-5-6');
  answering(h, jevResponse('low', { low: 0.55, micro: 0.4, medium: 0.05 }, 0, { code: 1 }, 'produce'));
  await h.event('session.start', { cwd: '/fixture' });
  return h;
}
async function send(h) {
  h.messages(async () => [user('One edit.')]);
  await h.event('turn.start', { turnId: 't1', text: 'One edit.' });
  await drain(h.step({ ...step, model: 'claude-sonnet-5-6', effort: 'xhigh' }));
  return h.loop().decision.auto?.policy ?? 'classic';
}
test('selecting Auto uses the same adaptive route immediately and after reload', () =>
  eachRow(
    ['command', 'pane'],
    (ui) => `selecting Auto by ${ui} uses the same adaptive route immediately and after reload`,
    async (ui) => {
      const h = await open();
      if (ui === 'pane') await press(h, 'engine-auto');
      else assert.match(await command(h, 'engine auto'), /^Saved:/);
      assert.equal(await command(h, 'engine auto'), 'Engine is already auto.');
      assert.equal(await send(h), 'episode');
      assert.equal(h.requests[0].effort, 'low');
      assert.equal(h.files.get(CONFIG), '{}');
      await command(h, 'activities off');
      const resumed = await open({}, h);
      assert.equal(await send(resumed), 'episode');
      assert.equal(projectPatch(resumed).activityRouting, 'off');
    },
  ));
test('an explicit profile policy stays authoritative when Auto is selected', () =>
  eachRow(
    ['classic', 'effort-first', 'session', 'goal-first', 'episode'],
    (autoPolicy) => `explicit profile policy ${autoPolicy} stays authoritative when Auto is selected`,
    async (autoPolicy) => {
      const h = await open({ autoPolicy });
      await command(h, 'engine auto');
      assert.equal(await send(h), autoPolicy);
      const selected = await open();
      await command(selected, 'engine auto');
      assert.equal(await send(await open({ autoPolicy }, selected)), autoPolicy, 'written after Auto was selected');
    },
  ));
test('a legacy Auto preference changes only on deliberate selection and Undo restores it', async () => {
  const first = await open();
  await command(first, 'engine shadow');
  const [, record] = projectRecord(first);
  record.patch.routingEngine = 'auto';
  const legacy = await open({}, first);
  assert.equal(await send(legacy), 'classic');
  const next = await open({}, first);
  assert.match(await command(next, 'engine auto'), /^Saved:/);
  assert.equal(await send(await open({}, next)), 'episode');
  await press(next, 'undo');
  assert.equal(await send(await open({}, next)), 'classic');
});
test('project files cannot request a stored-only Auto upgrade, and bare profile Auto stays compatible', async () => {
  const h = await open({ routingEngine: 'auto' });
  assert.equal(await send(h), 'classic');
  const hostile = await open({}, null, { routingEngine: 'auto-v2' });
  assert.ok(hostile.view().projectError);
  assert.match(await command(hostile, 'engine table'), /already table/);
});
