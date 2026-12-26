import assert from 'node:assert/strict';
import test from 'node:test';
import { replayEffortFirst } from '../lib/replay.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, start, step, traceOf } from './harness.mjs';
import { jevResponse } from './helpers.mjs';
import { eachRow } from './table.mjs';

const sonnet = 'claude-sonnet-5-6';
const opus = 'claude-opus-5-6';
const failed = { usage: null, stopReason: null };

async function fixture(routingEngine, autoPolicy) {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ routingEngine, autoPolicy, policy: { reviewEveryRequests: 0 } }));
  answering(h, jevResponse('high', { high: 1 }));
  await start(h);
  return h;
}

test('the responding model is kept after an unanswered fallback', () =>
  eachRow(
    ['classic', 'effort-first'].flatMap((autoPolicy) => [true, false].map((pinned) => [autoPolicy, pinned])),
    ([autoPolicy, pinned]) => `${autoPolicy} keeps the responding model after an unanswered fallback (pin: ${pinned})`,
    async ([autoPolicy, pinned]) => {
      const h = await fixture('auto', autoPolicy);
      if (pinned) await h.event('command.run', { command: 'router', args: 'pin high' });
      await drain(
        h.step(step, {
          usage: {
            model: sonnet,
            input_tokens: 10,
            output_tokens: 1,
            cache_read_input_tokens: 0,
            cache_creation_input_tokens: 0,
          },
        }),
      );
      assert.equal(h.requests[0].model, opus);
      const owner = () => (pinned ? h.loop().auto.fallback : h.loop().auto);
      assert.equal(owner().incumbentId, sonnet);
      await drain(h.step({ ...step, index: 1 }, failed));
      assert.equal(h.requests[1].model, step.model);
      assert.equal(h.loop().requests, 2);
      assert.equal(h.loop().suspended, true);
      assert.equal(owner().incumbentId, sonnet);
      assert.equal(owner().incumbent.effort, null);
    },
  ));

test('an unanswered request cannot authorize external reentry', () =>
  eachRow(
    ['auto', 'shadow'],
    (routingEngine) => `${routingEngine}: an unanswered request cannot authorize external reentry`,
    async (routingEngine) => {
      const h = await fixture(routingEngine, 'effort-first');
      await drain(h.step(step));
      await h.event('turn.complete', { turnId: 't1' });
      h.settings({ availableModels: [] });
      await h.event('turn.start', { turnId: 'missing', text: 'Try again.' });
      await drain(h.step({ ...step, model: sonnet, turnId: 'missing' }, failed));
      await h.event('turn.complete', { turnId: 'missing' });
      h.settings({});
      await h.event('turn.start', { turnId: 'next', text: 'Continue.' });
      await drain(h.step({ ...step, turnId: 'next' }));
      await h.event('turn.complete', { turnId: 'next' });
      if (routingEngine === 'auto') {
        assert.equal(h.loop().decision.reason, 'same-route');
        assert.equal(h.requests.at(-1).model, opus);
      } else {
        const record = traceOf(h);
        const side = Object.fromEntries(
          record.events
            .filter((e) => e.type === 'request')
            .map((e) => [e.seq, e.operations.map(() => ({ effortPerMessage: false, learned: { models: {} } }))]),
        );
        const result = replayEffortFirst(record, side);
        assert.equal(result.status, 'ok', result.reason);
        assert.equal(result.rows[1].reason, 'no-route-native');
        assert.equal(result.rows[2].reason, 'same-route');
        assert.equal(result.rows[2].pair.model, opus);
      }
    },
  ));

test('a reset cannot make an unanswered fallback the incumbent', () =>
  eachRow(
    ['compaction', 'rewind'],
    (reset) => `${reset} cannot make an unanswered fallback the incumbent`,
    async (reset) => {
      const h = await fixture('auto', 'effort-first');
      await drain(h.step(step));
      await h.event('turn.complete', { turnId: step.turnId });
      h.settings({ availableModels: [] });
      await h.event('turn.start', { turnId: 'missing', text: 'Try again.' });
      await drain(h.step({ ...step, model: sonnet, turnId: 'missing', messageCount: 3 }, failed));
      await h.event('turn.complete', { turnId: 'missing' });
      assert.equal(h.loop().auto.incumbentId, opus);
      assert.equal(h.loop().decision.route, null);
      const generation = h.loop().generation;
      if (reset === 'compaction') await h.event('session.compact', { trigger: 'manual' });
      h.settings({});
      answering(h, jevResponse('uncertain', { uncertain: 1 }));
      await h.event('turn.start', { turnId: 'after', text: 'Keep going.' });
      await drain(h.step({ ...step, turnId: 'after' }));
      assert.ok(h.loop().generation > generation);
      assert.equal(h.requests.at(-1).model, opus);
      assert.equal(h.loop().auto.state.turn, 1);
    },
  ));

test('a later override keeps the first responding fallback in Auto and replay', () =>
  eachRow(
    [false, true],
    (refused) =>
      `a later ${refused ? 'refused' : 'accepted'} override keeps the first responding fallback in Auto and replay`,
    async (refused) => {
      async function run(routingEngine) {
        const h = harness(JEV_KEY);
        h.files.set(
          CONFIG,
          JSON.stringify({
            routingEngine,
            autoPolicy: 'effort-first',
            policy: { reviewEveryRequests: 0 },
          }),
        );
        const command = (args) => h.event('command.run', { command: 'router', args });
        answering(h, jevResponse('low', { low: 0.57, micro: 0.43 }));
        await start(h);
        await command('off');
        await drain(h.step(step));
        await h.event('turn.complete', { turnId: step.turnId });
        await command('on');
        await command('effort up');
        await h.event('turn.start', { turnId: 'first', text: 'First' });
        await drain(h.step({ ...step, turnId: 'first' }, failed));
        await drain(h.step({ ...step, turnId: 'first', model: sonnet, effort: 'high', index: 1 }));
        await h.event('turn.complete', { turnId: 'first' });
        if (routingEngine === 'auto') assert.equal(h.loop().decision.beforeEffortExternal, true);
        await command('effort down');
        if (refused) h.settings({ availableModels: ['haiku'] });
        await h.event('turn.start', { turnId: 'second', text: 'Second' });
        await drain(h.step({ ...step, turnId: 'second' }));
        const override = h.loop().decision;
        await h.event('turn.complete', { turnId: 'second' });
        h.settings({});
        await h.event('turn.start', { turnId: 'normal', text: 'Resume' });
        await drain(h.step({ ...step, turnId: 'normal' }));
        await h.event('turn.complete', { turnId: 'normal' });
        return { h, override };
      }
      const live = await run('auto');
      const trace = traceOf((await run('shadow')).h);
      const side = Object.fromEntries(
        trace.events
          .filter((e) => e.type === 'request')
          .map((e) => [e.seq, e.operations.map(() => ({ effortPerMessage: false, learned: { models: {} } }))]),
      );
      const replay = replayEffortFirst(trace, side);
      assert.equal(live.override.reason, refused ? 'effort-unavailable' : 'effort-down');
      assert.equal(replay.status, 'ok', replay.reason);
      assert.equal(replay.rows.at(-1).reason, 'reentry');
      assert.equal(live.h.loop().decision.reason, 'reentry');
      assert.equal(live.override.beforeEffortExternal, true);
      assert.deepEqual(replay.rows.at(-1).pair, {
        model: live.h.requests.at(-1).model,
        effort: live.h.requests.at(-1).effort,
      });
    },
  ));
