import assert from 'node:assert/strict';
import test from 'node:test';
import { autoModelAllowed } from '../lib/route.mjs';
import { WIRE_EFFORT_FROM } from '../lib/wire-effort.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, start, step } from './harness.mjs';
import { jevResponse } from './helpers.mjs';
import { eachRow } from './table.mjs';

const id = 'claude-haiku-5-5';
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
