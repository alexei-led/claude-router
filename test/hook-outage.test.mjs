import assert from 'node:assert/strict';
import test from 'node:test';
import { replayAuto, replayEffortFirst, replayTable } from '../lib/replay.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, start, step, traceOf } from './harness.mjs';
import { jevResponse } from './helpers.mjs';
import { eachRow } from './table.mjs';

const OPUS = 'claude-opus-5-6';
const HAIKU = 'claude-haiku-5-5';
const LOW = jevResponse('low', { micro: 0, low: 0.97, medium: 0.03, high: 0, uncertain: 0 });
const MEDIUM = jevResponse('medium', { micro: 0, low: 0.03, medium: 0.97, high: 0, uncertain: 0 });
const CAPABILITY = { low: 2, medium: 2.5, high: 2.5, xhigh: 3, max: 3 };
const ENGINES = {
  table: {},
  shadow: { routingEngine: 'shadow' },
  auto: { routingEngine: 'auto', models: { opus: { capability: CAPABILITY } } },
};
// A session on Opus at medium effort, so a request sent as Claude Code built it differs from every routed one.
const OWN = `${OPUS}@medium`;

// A session whose first turn routed down; `failing()` makes every later classifier answer unreadable.
async function routedDown(t, config = {}) {
  t.mock.timers.reset(); // A table enables them once per row.
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ ...config, policy: { reviewEveryRequests: 0 } }));
  h.model(OPUS);
  answering(h, LOW);
  await h.event('session.start', { cwd: '/fixture' });
  const first = await turn(h, 'down');
  assert.notEqual(first, OWN);
  return { h, cheap: first };
}

const failing = (h) => answering(h, {});

// One turn run to its end, `steps` requests long. Returns what its last request sent.
async function turn(h, turnId, { text = 'One edit.', steps = 1 } = {}) {
  await h.submit({ text, origin: { kind: 'composer' }, wait: false }, () => h.event('turn.start', { turnId, text }));
  for (let index = 0; index < steps; index += 1) await drain(h.step({ ...step, turnId, index, model: OPUS }));
  await h.event('turn.complete', { turnId, isAborted: false });
  const request = h.requests.at(-1);
  return `${request.model}@${request.effort}`;
}

// The three failed turns that keep the route, spaced past the classifier's pause so each one asks.
async function outage(t, h, cheap) {
  failing(h);
  for (const id of ['f1', 'f2', 'f3']) {
    assert.equal(await turn(h, id), cheap, id);
    t.mock.timers.tick(61_000);
  }
}

test("after three turns without advice the session's model runs until advice returns", (t) =>
  eachRow(
    Object.entries(ENGINES),
    ([engine]) => `${engine}: after three turns without advice the next runs the session’s model until advice returns`,
    async ([, config]) => {
      const { h, cheap } = await routedDown(t, config);
      await outage(t, h, cheap);
      assert.equal(await turn(h, 'own1', { steps: 2 }), OWN);
      assert.deepEqual(
        h.requests.slice(-2).map((r) => `${r.model}@${r.effort}`),
        [OWN, OWN],
      );
      assert.equal(h.loop().decision.reason, 'classifier-unavailable');
      assert.equal(h.view().reason, 'classifier-unavailable');
      t.mock.timers.tick(61_000);
      assert.equal(await turn(h, 'own2'), OWN);
      answering(h, LOW);
      t.mock.timers.tick(61_000);
      // The table's switching gates apply from the session's model, so the move down may take a second vote.
      await turn(h, 'back1');
      assert.equal(await turn(h, 'back2'), cheap);
      // Advice ended the streak: one failure keeps the route again.
      failing(h);
      assert.equal(await turn(h, 'again'), cheap);
    },
  ));

test('an auto outage with a mode-excluded session model keeps sending the eligible alternative', async (t) => {
  const { h, cheap } = await routedDown(t, {
    routingEngine: 'auto',
    mode: 'cost',
    models: { opus: { capability: CAPABILITY, autoUse: { cost: 'never' } } },
  });
  await outage(t, h, cheap);
  const before = h.requests.length;
  assert.equal(await turn(h, 'outage', { steps: 2 }), cheap);
  assert.equal(h.requests.length, before + 2);
  assert.ok(h.requests.slice(before).every((request) => request.model !== OPUS));
});

test("in cost mode an outage starts from the session model's tier", (t) =>
  eachRow(
    ['table', 'shadow'],
    (engine) =>
      `${engine}: in cost mode an outage starts from the session model’s configured tier, as a new session does`,
    async (engine) => {
      const { h, cheap } = await routedDown(t, { ...ENGINES[engine], mode: 'cost' });
      await outage(t, h, cheap);
      assert.equal(await turn(h, 'own'), OWN);
      // Cost mode runs Opus at `high`; the configured routes name it at `medium`.
      assert.equal(h.loop().lastRoute, 'medium');
      if (engine !== 'shadow') return;
      // `medium` keeps the configured tier, and would be a move down from the mode's: the replay must start there too.
      answering(h, MEDIUM);
      t.mock.timers.tick(61_000);
      await turn(h, 'back');
      assert.equal(h.loop().decision.reason, 'same-tier');
      assert.deepEqual(replayTable(traceOf(h)).mismatches, []);
    },
  ));

test('a pinned turn asks nothing, so it neither counts toward the outage nor ends it', async (t) => {
  const { h, cheap } = await routedDown(t);
  failing(h);
  assert.equal(await turn(h, 'f1'), cheap);
  assert.equal(await turn(h, 'f2'), cheap);
  await h.event('command.run', { command: 'router', args: 'pin medium' });
  await turn(h, 'pin');
  assert.equal(h.loop().noAdvice, 2);
  t.mock.timers.tick(61_000);
  await turn(h, 'f3');
  assert.equal(h.loop().decision.reason, 'no-advice');
  t.mock.timers.tick(61_000);
  assert.equal(await turn(h, 'own'), OWN);
});

test('a keyword still moves the route during an outage', async (t) => {
  const { h, cheap } = await routedDown(t);
  await outage(t, h, cheap);
  assert.equal(await turn(h, 'kw', { text: 'maxthink find the race' }), `${OPUS}@xhigh`);
  assert.equal(h.loop().decision.reason, 'maxthink');
});

test('a held-out session model is not what an outage falls back to', async (t) => {
  const { h, cheap } = await routedDown(t);
  await outage(t, h, cheap);
  const loop = h.state.get('loops:main');
  const hold = { kind: 'availability', error: 'overloaded', since: Date.now(), until: Date.now() + 600_000, streak: 1 };
  h.state.set('loops:main', { ...loop, value: { ...loop.value, held: { [OPUS]: hold } } });
  assert.equal(await turn(h, 'held'), cheap);
  assert.equal(h.loop().decision.reason, 'no-advice');
});

test('without a classifier key no turn counts toward an outage', async () => {
  const h = harness();
  h.model(HAIKU);
  await h.event('session.start', { cwd: '/fixture' });
  for (const id of ['t1', 't2', 't3', 't4']) {
    await h.event('turn.start', { turnId: id, text: 'One edit.' });
    await drain(h.step({ ...step, turnId: id }));
    await h.event('turn.complete', { turnId: id, isAborted: false });
    assert.equal(h.loop().decision.reason, 'no-advice', id);
  }
});

test('a shadow trace through an outage replays without a mismatch', async (t) => {
  const { h, cheap } = await routedDown(t, { routingEngine: 'shadow' });
  await outage(t, h, cheap);
  await turn(h, 'own', { steps: 2 });
  answering(h, LOW);
  t.mock.timers.tick(61_000);
  await turn(h, 'back');
  const record = traceOf(h);
  const table = replayTable(record);
  assert.deepEqual(table.mismatches, []);
  const auto = replayAuto(record, table.rows);
  assert.deepEqual(
    auto.filter((row) => row.reason === 'classifier-unavailable').map((row) => [row.pair.model, row.external]),
    [
      [OPUS, true],
      [OPUS, true],
    ],
  );
});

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
