import assert from 'node:assert/strict';
import test from 'node:test';
import { answering, CONFIG, drain, harness, JEV_KEY, start, step } from './harness.mjs';
import { jevResponse } from './helpers.mjs';

const command = (h, args) => h.event('command.run', { command: 'router', args });
const low = jevResponse('low', { low: 1 });
const tool = { ...step, index: 1, messageCount: 3 };

function fixture(config = {}) {
  const h = harness(JEV_KEY);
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

for (const autoPolicy of ['classic', 'effort-first']) {
  test(`${autoPolicy} rechecks the cold write cap after an effort override learns a second miss`, async () => {
    const h = fixture({
      autoPolicy,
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
}
