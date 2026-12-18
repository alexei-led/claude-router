import assert from 'node:assert/strict';
import test from 'node:test';
import { replayEffortFirst } from '../lib/replay.mjs';
import { WIRE_EFFORT_FROM } from '../lib/wire-effort.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, step, traceOf } from './harness.mjs';
import { jevResponse, user } from './helpers.mjs';

const opus = 'claude-opus-5-5';
const haiku = step.model;
const sonnet = 'claude-sonnet-5-5';

async function session(routingEngine, extra = {}) {
  const h = harness(JEV_KEY);
  h.version(WIRE_EFFORT_FROM);
  h.model(opus);
  h.files.set(
    CONFIG,
    JSON.stringify({
      routingEngine,
      autoPolicy: 'effort-first',
      activityRouting: 'off',
      policy: { reviewEveryRequests: 0 },
      ...extra,
    }),
  );
  answering(h, jevResponse('medium', { medium: 1 }));
  await h.event('session.start', { cwd: '/fixture' });
  return h;
}

async function begin(h, turnId, text) {
  await h.submit({ text, origin: { kind: 'composer' }, wait: false }, () => h.event('turn.start', { turnId, text }));
  h.messages(async () => [user(text)]);
}

function pairs(h, engine) {
  if (engine === 'auto') return h.requests.map(({ model, effort }) => ({ model, effort }));
  const record = traceOf(h);
  const side = Object.fromEntries(
    record.events
      .filter((e) => e.type === 'request')
      .map((e) => [e.seq, e.operations.map(() => ({ effortPerMessage: true, learned: { models: {} } }))]),
  );
  const result = replayEffortFirst(record, side);
  assert.equal(result.status, 'ok', result.reason);
  return result.rows.map((row) => row.pair);
}

for (const engine of ['auto', 'shadow']) {
  for (const [word, effort] of [
    ['morethink', 'high'],
    ['lessthink', 'low'],
  ]) {
    test(`${engine}: the held ${word} request stays eligible without a second effort change`, async () => {
      const h = await session(engine, { models: { haiku: { capability: { [effort]: 1 } } } });
      await begin(h, 't1', `${word} solve the task`);
      for (const index of [0, 1, 2]) await drain(h.step({ ...step, model: opus, index }));
      await h.event('turn.complete', { turnId: 't1' });
      assert.deepEqual(pairs(h, engine), Array(3).fill({ model: opus, effort }));
    });
  }

  test(`${engine}: a forced move to an inadequate held pair defers the catalog choice`, async () => {
    const h = await session(engine, { models: { haiku: { capability: { medium: 0, high: 2 } } } });
    h.settings({ availableModels: ['opus'] });
    await begin(h, 't1', 'First prompt');
    await drain(h.step({ ...step, model: opus }));
    h.settings({ availableModels: ['haiku'] });
    await drain(h.step({ ...step, model: opus, index: 1 }));
    await h.event('turn.complete', { turnId: 't1' });
    await begin(h, 't2', 'Next prompt');
    h.messages(async () => [user('First prompt'), user('Next prompt')]);
    await drain(h.step({ ...step, model: opus, turnId: 't2', messageCount: 2 }));
    await h.event('turn.complete', { turnId: 't2' });
    assert.deepEqual(pairs(h, engine), [
      { model: opus, effort: 'medium' },
      { model: haiku, effort: 'medium' },
      { model: haiku, effort: 'high' },
    ]);
  });

  test(`${engine}: unknown substitute effort never inherits an unsupported session effort`, async () => {
    const h = await session(engine, { models: { sonnet: { efforts: ['high'], capability: {} } } });
    await begin(h, 't1', 'First prompt');
    await drain(
      h.step(
        { ...step, model: opus },
        {
          usage: {
            model: sonnet,
            input_tokens: 100,
            cache_read_input_tokens: 0,
            cache_creation_input_tokens: 0,
            output_tokens: 10,
          },
        },
      ),
    );
    await h.event('turn.complete', { turnId: 't1' });
    h.settings({ availableModels: ['sonnet'] });
    await begin(h, 't2', 'Next prompt');
    h.messages(async () => [user('First prompt'), user('Next prompt')]);
    await drain(h.step({ ...step, model: opus, turnId: 't2', messageCount: 2 }));
    await h.event('turn.complete', { turnId: 't2' });
    const last = pairs(h, engine).at(-1);
    assert.equal(last.model, sonnet);
    assert.equal(last.effort ?? null, null);
  });
}
