import assert from 'node:assert/strict';
import test from 'node:test';
import { replayEffortFirst, replayTable } from '../lib/replay.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, step, traceOf } from './harness.mjs';
import { assistant, jevResponse, toolResult, user } from './helpers.mjs';
import { eachRow } from './table.mjs';

const sonnet = 'claude-sonnet-5-6';
const opus = 'claude-opus-5-6';
const answer = (tier) => jevResponse(tier, { [tier]: 1 }, 1, { code: 1 }, 'produce');
async function run({
  engine = 'auto',
  policy = 'episode',
  passed = true,
  cache = 'disabled',
  activity = 'Bash',
  reload = false,
  goal = 'code',
  off = false,
  stale = false,
  rebound = false,
} = {}) {
  const file = {
    routingEngine: engine,
    autoPolicy: policy,
    models: {
      haiku: { capability: {} },
      fable: { capability: {} },
      sonnet: { capability: { low: 1, high: 2 } },
      opus: { capability: { low: 1.5, medium: 2, xhigh: 3 } },
    },
    cache: { mode: cache },
    policy: { upgradeVotes: 1, downgradeVotes: 1, minDwellRequests: 1, reviewEveryRequests: 0 },
  };
  const history = [];
  const create = (prior) => {
    const h = harness(JEV_KEY, prior?.preferences, prior?.state);
    h.model(sonnet);
    h.files.set(CONFIG, JSON.stringify(file));
    h.messages(async () => structuredClone(history));
    return h;
  };
  let h = create();
  await h.event('session.start', { cwd: '/fixture' });
  answering(
    h,
    answer('low'),
    jevResponse('high', { high: 1 }, 1, { [goal]: 1 }, 'reason'),
    ...(rebound ? [jevResponse('micro', { micro: 1 }, 0, { code: 1 }, 'produce')] : []),
    answer('low'),
  );
  const states = [];
  const send = async (turnId, index = 0) => {
    await drain(h.step({ ...step, turnId, index, model: sonnet, effort: 'low', messageCount: history.length }));
    states.push(structuredClone(h.loop()));
  };
  for (const turnId of ['first', 'hard', 'light', ...(rebound ? ['rebound'] : [])]) {
    if (off && turnId === 'light') {
      for (const args of ['off', 'on']) await h.event('command.run', { command: 'router', args });
      assert.ok(!h.loop()?.episode, 'manual switch retained excursion');
    }
    if (reload && turnId === 'light') {
      h = create(h);
      answering(h, answer('low'));
      await h.event('session.start', { cwd: '/fixture' });
    }
    history.push(user(turnId));
    await h.event('turn.start', { turnId, text: turnId });
    await send(turnId);
    if (turnId === (rebound ? 'light' : 'hard')) {
      const check = assistant('checking', [activity]);
      check.content[1].input = { command: 'go test ./...' };
      history.push(check, toolResult(passed ? 'ok' : 'failed', { isError: !passed }));
      await send(turnId, 1);
      if (stale) history.push(assistant('editing', ['Edit']), toolResult('ok'));
    }
    history.push(assistant('done'));
    await h.event('turn.complete', { turnId });
  }
  return { h, states, pairs: states.map((s) => ({ model: s.decision.model, effort: s.decision.effort })) };
}
const evidence = (record) =>
  Object.fromEntries(
    record.events
      .filter((e) => e.type === 'request')
      .map((e) => [e.seq, e.operations.map(() => ({ effortPerMessage: true, learned: { models: {} } }))]),
  );

test('the episode policy decides through the hook', () =>
  eachRow(
    [
      ['unverified exploration', { activity: 'Read', goal: 'explore' }, opus],
      ['edit after successful check', { stale: true }, opus],
      ['confirmed checkpoint', {}, sonnet],
      ['failed check', { passed: false }, opus],
      ['non-check tool', { activity: 'Read' }, opus],
      ['re-entry erases saving', { cache: 'explicit' }, opus],
      ['same-policy reload', { reload: true }, sonnet],
    ],
    ([name]) => `episode hook: ${name}`,
    async ([, options, expected]) => {
      const { h, states, pairs } = await run(options);
      assert.deepEqual(
        pairs.slice(0, 3).map((p) => p.model),
        [sonnet, opus, opus],
      );
      assert.equal(states[2].episode.home, sonnet);
      assert.equal(pairs.at(-1).model, expected);
      if (expected === sonnet) {
        assert.equal(states.at(-1).decision.reason, 'episode-return');
        assert.equal(states.at(-1).episode.peak, null);
        assert.match((await h.event('command.run', { command: 'router', args: 'decisions' })).text, /episode-return/);
      }
    },
  ));

test('episode and session replay use independent histories for the same graded trajectory', async () => {
  const record = traceOf((await run({ engine: 'shadow' })).h);
  const before = structuredClone(record);
  assert.deepEqual(replayTable(record).mismatches, []);
  for (const policy of ['episode', 'session']) {
    const result = replayEffortFirst(record, evidence(record), policy);
    assert.equal(result.status, 'ok', result.reason);
    const live = await run({ policy });
    assert.deepEqual(
      result.rows.map((r) => r.pair),
      live.pairs,
    );
    assert.equal(result.rows.at(-1).pair.model, policy === 'episode' ? sonnet : opus);
    assert.deepEqual(record, before);
  }
});

test('after verified micro work, rising demand below the peak does not upgrade back to Sonnet', async () => {
  const { states, pairs } = await run({ rebound: true });
  assert.equal(states.at(-2).episode.peak, 3);
  assert.equal(states.at(-2).auto.state.routedDemand, 0);
  assert.equal(states.at(-1).decision.auto.demand, 1);
  assert.equal(pairs.at(-1).model, opus);
  assert.notEqual(states.at(-1).decision.auto.targetReason, 'episode');
});

test('off and on cannot carry an excursion into a new policy generation', async () => {
  await run({ off: true });
});
test('missing responding identity makes episode replay unsupported', async () => {
  const record = traceOf((await run({ engine: 'shadow' })).h);
  const first = record.events.find((e) => e.type === 'response');
  delete first.servedModel;
  assert.equal(replayEffortFirst(record, evidence(record), 'episode').status, 'unsupported');
});
