import assert from 'node:assert/strict';
import test from 'node:test';
import { replayEffortFirst } from '../lib/replay.mjs';
import { WIRE_EFFORT_FROM } from '../lib/wire-effort.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, start, step, traceOf } from './harness.mjs';
import { jevResponse } from './helpers.mjs';
import { eachRow } from './table.mjs';

const model = 'claude-opus-5-6';
const medium = jevResponse('medium', { medium: 1 });
const high = jevResponse('high', { high: 1 });

test('a held review upgrade needs sufficient evidence on the next turn', () =>
  eachRow(
    [true, false],
    (confirmed) => `a held review upgrade needs sufficient evidence on the next turn (confirmed: ${confirmed})`,
    async (confirmed) => {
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
    },
  ));

test('a held tool step cannot spend a pending choice', () =>
  eachRow(
    ['mode', 'catalog'],
    (change) => `a held tool step cannot spend a pending ${change} choice`,
    async (change) => {
      const exercise = async (routingEngine) => {
        const h = harness(JEV_KEY);
        h.version(WIRE_EFFORT_FROM);
        h.model(model);
        const both = { availableModels: ['opus', 'haiku'] };
        h.settings(change === 'mode' ? both : { availableModels: ['opus'] });
        h.files.set(
          CONFIG,
          JSON.stringify({
            routingEngine,
            autoPolicy: 'effort-first',
            activityRouting: 'off',
            models: {
              haiku: { capability: { high: change === 'mode' ? 1.5 : 2 } },
              opus: { capability: { medium: 2 } },
            },
            policy: { minDwellRequests: 2, reviewEveryRequests: 0 },
          }),
        );
        answering(h, medium);
        await h.event('session.start', { cwd: '/fixture' });
        for (const turnId of ['first', 'change', 'next']) {
          if (turnId === 'change') {
            if (change === 'mode') await h.event('command.run', { command: 'router', args: 'mode cost' });
            else h.settings(both);
          }
          await h.event('turn.start', { turnId, text: 'Synthetic' });
          await drain(h.step({ ...step, turnId, model }));
          if (turnId === 'change') {
            if (routingEngine === 'auto') assert.equal(h.loop().decision.reason, 'dwell-held');
            await drain(h.step({ ...step, turnId, model, index: 1 }));
            if (routingEngine === 'auto') assert.equal(h.loop().decision.reason, 'same-route');
          }
          await h.event('turn.complete', { turnId });
        }
        return h;
      };
      const h = await exercise('auto');
      const record = traceOf(await exercise('shadow'));
      const side = Object.fromEntries(
        record.events
          .filter((e) => e.type === 'request')
          .map((e) => [e.seq, e.operations.map(() => ({ effortPerMessage: true, learned: { models: {} } }))]),
      );
      const replay = replayEffortFirst(record, side);
      assert.equal(replay.status, 'ok');
      assert.deepEqual(
        replay.rows.map((r) => r.pair),
        h.requests.map(({ model, effort }) => ({ model, effort })),
      );
      assert.deepEqual(
        h.requests.map((r) => r.model),
        [model, model, model, 'claude-haiku-5-5'],
      );
      assert.equal(h.loop().auto.changeCause, null);
    },
  ));
