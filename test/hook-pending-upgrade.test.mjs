import assert from 'node:assert/strict';
import test from 'node:test';
import { WIRE_EFFORT_FROM } from '../lib/wire-effort.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, start, step } from './harness.mjs';
import { jevResponse } from './helpers.mjs';

const model = 'claude-opus-5-5';
const medium = jevResponse('medium', { medium: 1 });
const high = jevResponse('high', { high: 1 });

for (const confirmed of [true, false]) {
  test(`a held review upgrade needs sufficient evidence on the next turn (confirmed: ${confirmed})`, async () => {
    const h = harness(JEV_KEY);
    h.version(WIRE_EFFORT_FROM);
    h.model(model);
    h.settings({ availableModels: ['opus'] });
    h.files.set(
      CONFIG,
      JSON.stringify({
        routingEngine: 'auto',
        autoPolicy: 'effort-first',
        activityRouting: 'off',
        policy: { reviewEveryRequests: 1, upgradeVotes: 1 },
      }),
    );
    answering(h, medium, high);
    await start(h);
    await drain(h.step({ ...step, model }));
    await drain(h.step({ ...step, model, index: 1, messageCount: 3 }));
    await new Promise((resolve) => setImmediate(resolve));
    await drain(h.step({ ...step, model, index: 2, messageCount: 5 }));
    assert.equal(h.loop().auto.state.demand, 3);
    assert.equal(h.loop().decision.auto.outcome, 'declared-below-demand');
    assert.equal(h.requests.at(-1).effort, 'medium');
    const accepted = h.loop().auto.state.routedDemand;
    await h.event('turn.complete', { turnId: step.turnId });
    answering(h, confirmed ? high : jevResponse('uncertain', { uncertain: 1 }));
    await h.event('turn.start', { turnId: 'next', text: 'Continue' });
    await drain(h.step({ ...step, model, turnId: 'next', messageCount: 7 }));
    assert.equal(h.requests.at(-1).effort, confirmed ? 'xhigh' : 'medium');
    assert.equal(accepted, 2);
    assert.equal(h.loop().auto.state.routedDemand, confirmed ? 3 : 2);
  });
}
