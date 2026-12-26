import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULTS } from '../lib/config.mjs';
import { bindEffort } from '../lib/effort-override.mjs';
import { effortRoute } from '../lib/effort-route.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, start, step, substituted } from './harness.mjs';
import { jevResponse } from './helpers.mjs';
import { eachRow } from './table.mjs';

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

test('unknown context refuses a bound smaller model against the last physical response', () => {
  const config = {
    ...DEFAULTS,
    models: {
      ...DEFAULTS.models,
      haiku: { ...DEFAULTS.models.haiku, contextWindow: 200000 },
      sonnet: { ...DEFAULTS.models.sonnet, contextWindow: 1000000 },
    },
  };
  const binding = bindEffort(config, { model: config.models.haiku.id, effort: 'medium' }, 'up');
  const result = effortRoute(
    config,
    { ineligible: [], resolutions: {}, held: {}, decision: {}, lastRequest: { model: config.models.sonnet.id } },
    {
      effortOverride: binding,
      nativeModel: config.models.haiku.id,
      contextKnown: false,
      now: 1000,
      facts: { turnKey: 'next', effort: 'medium', contextTokens: 1000, models: {}, lastRequest: null },
    },
  );
  assert.equal(result.decision.reason, 'effort-unavailable');
});

test('an image-capable effort continuation avoids another transcript read', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, '{}');
  answering(h, jevResponse('low', { low: 1 }));
  await start(h);
  await h.event('command.run', { command: 'router', args: 'pin low' });
  await drain(h.step(step));
  await h.event('turn.complete', { turnId: step.turnId });
  await h.event('command.run', { command: 'router', args: 'effort up' });
  await h.event('turn.start', { turnId: 'effort', text: 'Synthetic.' });
  await drain(h.step({ ...step, turnId: 'effort' }));
  let reads = 0;
  const messages = h.$.session.messages;
  h.$.session.messages = (...args) => {
    reads++;
    return messages(...args);
  };
  await drain(h.step({ ...step, turnId: 'effort', index: 1 }));
  assert.equal(reads, 0);
});

test('unknown physical model with unknown context refuses the override', () => {
  const binding = bindEffort(DEFAULTS, { model: DEFAULTS.models.haiku.id, effort: 'medium' }, 'up');
  const result = effortRoute(
    DEFAULTS,
    { ineligible: [], resolutions: {}, held: {}, decision: {}, lastRequest: { model: 'unknown-provider-model' } },
    {
      effortOverride: binding,
      nativeModel: DEFAULTS.models.haiku.id,
      contextKnown: false,
      now: 1000,
      facts: { turnKey: 'next', effort: 'medium', contextTokens: 1000, models: {}, lastRequest: null },
    },
  );
  assert.equal(result.decision.reason, 'effort-unavailable');
});

test('an already refused effort continuation avoids another transcript read', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, '{}');
  answering(h, jevResponse('low', { low: 1 }));
  await start(h);
  await h.event('command.run', { command: 'router', args: 'pin low' });
  await drain(h.step(step));
  await h.event('turn.complete', { turnId: step.turnId });
  await h.event('command.run', { command: 'router', args: 'effort up' });
  h.settings({ availableModels: ['sonnet'] });
  await h.event('turn.start', { turnId: 'effort', text: 'Synthetic.' });
  await drain(h.step({ ...step, turnId: 'effort' }));
  assert.equal(h.loop().decision.reason, 'effort-unavailable');
  let reads = 0;
  const messages = h.$.session.messages;
  h.$.session.messages = (...args) => {
    reads++;
    return messages(...args);
  };
  await drain(h.step({ ...step, turnId: 'effort', index: 1 }));
  assert.equal(reads, 0);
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
