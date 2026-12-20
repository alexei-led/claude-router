import assert from 'node:assert/strict';
import test from 'node:test';
import { WIRE_EFFORT_FROM } from '../lib/wire-effort.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, start, step } from './harness.mjs';
import { jevResponse } from './helpers.mjs';

const command = (h, args) => h.event('command.run', { command: 'router', args });
const sonnet = 'claude-sonnet-5-5';
const low = jevResponse('low', { low: 1 });

function fixture(id, { mode = 'cost', previous, capability = { high: 3, max: 3 } } = {}) {
  const h = harness(JEV_KEY, previous?.preferences, previous?.state);
  h.model(id);
  h.version(WIRE_EFFORT_FROM);
  h.settings({ availableModels: [id] });
  h.files.set(
    CONFIG,
    JSON.stringify({
      routingEngine: 'auto',
      autoPolicy: 'session',
      mode,
      // The alias deliberately does not name a Claude family.
      models: {
        worker: {
          id,
          efforts: ['high', 'max'],
          capability,
          billing: 'plan',
          input: 2,
          output: 10,
          cacheRead: 0.1,
          contextWindow: 1_000_000,
        },
      },
      policy: { reviewEveryRequests: 0 },
    }),
  );
  answering(h, low);
  return h;
}

for (const [id, model] of [
  ['anthropic.claude-opus-5-5-v1:0', 'worker'],
  ['us.anthropic.claude-opus-5-5-v1:0', 'us.anthropic.claude-opus-5-5-v1:0'],
  ['anthropic.claude-fable-5-2', 'worker'],
  ['claude-opus-5-5@20260101', 'claude-opus-5-5@20260101'],
]) {
  test(`Cost refuses ${id} with no allowed alternative, and manual off still passes through`, async () => {
    const h = fixture(id);
    await start(h);
    assert.equal(h.view().phase, 'ready');
    const incoming = { ...step, model, effort: 'high' };
    const result = await drain(h.step(incoming));
    assert.deepEqual(h.requests, []);
    assert.match(result.answer, /No eligible model/);
    await command(h, 'off');
    const manual = { ...incoming, turnId: 'manual' };
    await h.event('turn.start', { turnId: manual.turnId, text: 'Manual.' });
    await drain(h.step(manual));
    assert.deepEqual(h.requests, [manual]);
  });
}

test('a failing settings read cannot send the prohibited native deployment or alias', async () => {
  const id = 'us.anthropic.claude-opus-5-5-v1:0';
  const h = fixture(id);
  await start(h);
  h.$.settings.read = async () => {
    throw new Error('settings unavailable');
  };
  const result = await drain(h.step({ ...step, model: 'worker', effort: 'high' }));
  assert.deepEqual(h.requests, []);
  assert.match(result.answer, /No eligible model/);
});

for (const [id, effort] of [
  ['anthropic.claude-sonnet-5-5', 'max'],
  ['us.anthropic.claude-haiku-5-5', 512],
  ['claude-sonnet-5-5@20260101', 'max'],
]) {
  test(`Cost refuses forbidden effort ${effort} on ${id} even on native fallback`, async () => {
    const h = fixture(id, { capability: {} });
    await start(h);
    h.$.settings.read = async () => {
      throw new Error('settings unavailable');
    };
    const result = await drain(h.step({ ...step, model: id, effort }));
    assert.deepEqual(h.requests, []);
    assert.match(result.answer, /No eligible model/);
  });
}

for (const id of [
  'example/claude-opus-local',
  'unrelated.anthropic.claude-opus-5-5',
  'anthropic.other-sonnet',
  'claude-sonnet-5-5@20260101',
]) {
  test(`Cost allows unrelated or admissible ${id}`, async () => {
    const h = fixture(id);
    await start(h);
    h.$.settings.read = async () => {
      throw new Error('settings unavailable');
    };
    const incoming = { ...step, model: id, effort: id.startsWith('claude-sonnet') ? 'high' : 'max' };
    await drain(h.step(incoming));
    assert.deepEqual(h.requests, [incoming]);
  });
}

for (const [held, incoming, allowed] of [
  ['max', 'high', false],
  ['high', 'max', true],
]) {
  test(`Cost fallback uses the known wire effort ${held}, not the tool event's ${incoming}`, async () => {
    const prior = fixture(sonnet, { mode: 'balanced', capability: { [held]: 3 } });
    await start(prior);
    prior.$.settings.read = async () => {
      throw new Error('settings unavailable');
    };
    await drain(prior.step({ ...step, model: sonnet, effort: held }));
    assert.equal(prior.requests[0].effort, held);
    const h = fixture(sonnet, { previous: prior });
    await h.event('session.start', { cwd: '/fixture' });
    h.$.settings.read = async () => {
      throw new Error('settings unavailable');
    };
    const tool = { ...step, model: sonnet, index: 1, messageCount: 3, effort: incoming };
    const result = await drain(h.step(tool));
    assert.deepEqual(h.requests, allowed ? [tool] : []);
    if (!allowed) assert.match(result.answer, /No eligible model/);
  });
}

test('an unavailable classifier cannot restore an excluded Cost fallback', async () => {
  const id = 'anthropic.claude-opus-5-5-v1:0';
  const h = fixture(id);
  let calls = 0;
  h.http(async () => {
    calls++;
    return { ok: false, status: 403, headers: {}, text: '' };
  });
  await start(h);
  const result = await drain(h.step({ ...step, model: id, effort: 'high' }));
  assert.ok(calls > 0);
  assert.deepEqual(h.requests, []);
  assert.match(result.answer, /No eligible model/);
});

test('Cost refuses a held max continuation through a configured alias', async () => {
  const prior = fixture(sonnet, { mode: 'balanced' });
  await start(prior);
  prior.$.settings.read = async () => {
    throw new Error('settings unavailable');
  };
  await drain(prior.step({ ...step, model: sonnet, effort: 'max' }));
  assert.equal(prior.requests[0].effort, 'max');
  const h = fixture(sonnet, { previous: prior });
  await h.event('session.start', { cwd: '/fixture' });
  h.$.settings.read = async () => {
    throw new Error('settings unavailable');
  };
  const result = await drain(h.step({ ...step, model: 'worker', index: 1, messageCount: 3, effort: 'high' }));
  assert.deepEqual(h.requests, []);
  assert.match(result.answer, /No eligible model/);
});
