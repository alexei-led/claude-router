import assert from 'node:assert/strict';
import test from 'node:test';
import { replayEffortFirst } from '../lib/replay.mjs';
import { WIRE_EFFORT_FROM } from '../lib/wire-effort.mjs';
import { CONFIG, drain, harness, JEV_KEY, traceOf } from './harness.mjs';
import { assistant, jevResponse, toolResult, user } from './helpers.mjs';

// From WIRE_EFFORT_FROM on, Claude Code keeps a turn's effort on its tool steps. A lower demand that arrives while the
// old effort is held must still lower the effort on a later turn.
const model = 'claude-sonnet-5-6';
const never = { autoUse: { cost: 'never', balanced: 'never', quality: 'never' } };
const answer = (tier) => jevResponse(tier, { [tier]: 1 }, 0, { code: 1 }, 'produce');
const [easy, hard] = ['low', 'high'].map((tier) => ({ prompt: answer(tier) }));
const repeat = (turn, count) => Array(count).fill(turn);

// Each turn is three requests, with an edit before the second and the third. `prompt` is the classifier's answer at the
// turn's start, `review` its answer to a review inside the turn, and `command` a /router command typed before it.
async function play(turns, { version = WIRE_EFFORT_FROM, engine = 'auto', autoPolicy = 'episode', policy = {} } = {}) {
  const h = harness(JEV_KEY);
  h.version(version);
  h.model(model);
  h.files.set(
    CONFIG,
    JSON.stringify({
      routingEngine: engine,
      autoPolicy,
      models: {
        haiku: never,
        opus: never,
        fable: never,
        sonnet: { capability: { low: 1, medium: 2, high: 2.5, xhigh: 3 } },
      },
      policy: { reviewEveryRequests: 0, ...policy },
    }),
  );
  const history = [];
  let reply = null;
  h.messages(async () => structuredClone(history));
  h.http(async () => ({ ok: true, status: 200, headers: {}, text: JSON.stringify(reply) }));
  await h.event('session.start', { cwd: '/fixture' });
  for (const [i, { prompt, review = prompt, command }] of turns.entries()) {
    if (command) await h.event('command.run', { command: 'router', args: command });
    const turnId = `t${i}`;
    reply = prompt;
    history.push(user(turnId));
    await h.event('turn.start', { turnId, text: turnId });
    for (let index = 0; index < 3; index += 1) {
      await drain(h.step({ turnId, index, model, effort: 'high', messageCount: history.length }));
      reply = review;
      await new Promise((resolve) => setImmediate(resolve));
      if (index < 2) history.push(assistant('editing', ['Edit']), toolResult('ok'));
    }
    history.push(assistant('done'));
    await h.event('turn.complete', { turnId });
  }
  return h;
}

const efforts = (requests) => Array.from({ length: requests.length / 3 }, (_, i) => requests[i * 3].effort);

for (const autoPolicy of ['effort-first', 'episode'])
  test(`${autoPolicy}: an easy task after a hard one lowers the effort once the dwell has passed`, async () => {
    const h = await play([hard, ...repeat(easy, 5)], { autoPolicy });
    assert.equal(h.requests[0].effort, 'xhigh');
    assert.deepEqual(efforts(h.requests).slice(-2), ['low', 'low']);
    assert.equal(h.loop().auto.state.routedDemand, 1);
  });

test('a review that lowers the demand inside a hard turn lowers the effort on a later turn', async () => {
  const late = { prompt: answer('high'), review: answer('low') };
  const h = await play([hard, late, ...repeat(easy, 3)], {
    policy: { reviewEveryRequests: 1, downgradeVotes: 1, minDwellRequests: 4 },
  });
  assert.equal(h.requests[5].effort, 'xhigh');
  assert.equal(efforts(h.requests).at(-1), 'low');
});

test('a hard answer while the drop still waits keeps the high effort', async () => {
  const h = await play([hard, easy, easy, ...repeat(hard, 3)], { policy: { minDwellRequests: 64 } });
  assert.deepEqual(efforts(h.requests), Array(6).fill('xhigh'));
  assert.equal(h.loop().auto.state.demand, 3);
  assert.equal(h.loop().auto.state.routedDemand, 3);
});

test('a one-turn pin does not use up the drop that waits', async () => {
  const pinned = { ...easy, command: 'pin high' };
  const h = await play([hard, easy, easy, pinned, ...repeat(easy, 4)]);
  assert.equal(efforts(h.requests)[3], 'xhigh');
  assert.equal(efforts(h.requests).at(-1), 'low');
});

test('replay lowers the effort on the same request as the live engine', async () => {
  const turns = [hard, ...repeat(easy, 5)];
  const live = await play(turns);
  const record = traceOf(await play(turns, { engine: 'shadow' }));
  const side = Object.fromEntries(
    record.events
      .filter((e) => e.type === 'request')
      .map((e) => [e.seq, e.operations.map(() => ({ effortPerMessage: true, learned: { models: {} } }))]),
  );
  const replay = replayEffortFirst(record, side, 'episode');
  assert.equal(replay.status, 'ok', replay.reason);
  assert.deepEqual(
    replay.rows.map((row) => row.pair),
    live.requests.map(({ model: id, effort }) => ({ model: id, effort })),
  );
  assert.equal(replay.rows.at(-1).pair.effort, 'low');
});
