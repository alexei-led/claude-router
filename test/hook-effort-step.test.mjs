import assert from 'node:assert/strict';
import test from 'node:test';
import { replayEffortFirst } from '../lib/replay.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, step, traceOf } from './harness.mjs';
import { assistant, jevResponse, toolResult, user } from './helpers.mjs';
import { eachRow } from './table.mjs';

const sonnet = 'claude-sonnet-5-6',
  opus = 'claude-opus-5-6';
const incoming = { ...step, model: sonnet, effort: 'low' };
const easy = jevResponse('low', { low: 1 }, 0, { code: 1 }, 'produce');
const hard = (goal = 'code', phase = 'produce') => jevResponse('high', { high: 1 }, 1, { [goal]: 1 }, phase);
async function scenario({
  policy = 'episode',
  mode = 'balanced',
  engine = 'auto',
  rating = 2.5,
  goal,
  phase,
  reload = false,
  first = true,
  repeat = true,
  pin = false,
  held = false,
  substitute = false,
  toolContext = null,
  failedChecks = false,
  forced = false,
} = {}) {
  const history = [];
  const create = (prior) => {
    const h = harness(JEV_KEY, prior?.preferences, prior?.state);
    h.model(sonnet);
    h.files.set(
      CONFIG,
      JSON.stringify({
        routingEngine: engine,
        autoPolicy: policy,
        mode,
        models: {
          haiku: { capability: {} },
          fable: { capability: {} },
          sonnet: { capability: { low: 1, high: 2, xhigh: rating ?? undefined } },
          opus: { capability: { xhigh: 3 } },
        },
        policy: { upgradeVotes: 1, reviewEveryRequests: 0 },
      }),
    );
    h.messages(async () => structuredClone(history));
    return h;
  };
  let h = create();
  await h.event('session.start', { cwd: '/fixture' });
  const calls = answering(h, ...(first ? [easy] : []), hard(goal, phase), hard());
  const snapshots = [];
  const send = async (turnId, index = 0, response) => {
    await drain(h.step({ ...incoming, turnId, index, messageCount: history.length }, response));
    snapshots.push(structuredClone(h.loop()));
  };
  for (const turnId of [...(first ? ['easy'] : []), 'hard', ...(repeat ? ['repeat'] : [])]) {
    if (turnId === 'hard' && pin) await h.event('command.run', { command: 'router', args: 'pin high' });
    if (turnId === 'hard' && held) h.settings({ availableModels: ['opus'] });
    history.push(user(turnId));
    await h.event('turn.start', { turnId, text: turnId });
    await send(turnId, 0, substitute && turnId === 'easy' ? { usage: { model: opus } } : undefined);
    if (turnId === 'hard') {
      if (reload) {
        h = create(h);
        answering(h, hard());
        await h.event('session.start', { cwd: '/fixture' });
      }
      if (toolContext)
        h.usage({ context: { tokens: toolContext, breakdown: { totalTokens: toolContext } }, rateLimits: [] });
      if (forced) h.settings({ availableModels: ['opus'] });
      if (failedChecks)
        history.push(assistant('testing', ['Bash']), toolResult('Exit code 1\nFAIL ledger', { isError: true }));
      history.push(assistant('edit', ['Edit']), toolResult('ok'));
      if (failedChecks)
        history.push(assistant('testing', ['Bash']), toolResult('Exit code 1\nFAIL ledger', { isError: true }));
      await send(turnId, 1);
    }
    history.push(assistant('done'));
    await h.event('turn.complete', { turnId });
  }
  return { h, calls, snapshots, pairs: snapshots.map((s) => [s.decision.model, s.decision.effort]) };
}
test('Auto tries xhigh on the confirmed worker for one coding turn, including tools', () =>
  eachRow(
    [false, true],
    (reload) => `Auto tries xhigh on the confirmed worker for one coding turn, including tools (reload: ${reload})`,
    async (reload) => {
      const { snapshots, pairs, h, calls } = await scenario({ reload });
      assert.deepEqual(pairs, [
        [sonnet, 'low'],
        [sonnet, 'xhigh'],
        [sonnet, 'xhigh'],
        [opus, 'xhigh'],
      ]);
      assert.equal(snapshots[1].decision.reason, 'effort-step');
      assert.equal(snapshots[1].decision.auto.route, 'opus@xhigh');
      assert.equal(snapshots[1].decision.auto.demand, 3);
      for (const s of snapshots.slice(1, 3)) assert.equal(s.auto.state.routedDemand, 2.5);
      assert.equal(snapshots.at(-1).auto.state.routedDemand, 3);
      assert.equal(snapshots[2].decision.reason, 'effort-step');
      if (!reload) {
        assert.match((await h.event('command.run', { command: 'router', args: 'decisions' })).text, /effort-step/);
        assert.equal(calls.length, 3);
      }
    },
  ));
test('nothing tentative is tried when the turn does not qualify', () =>
  eachRow(
    Object.entries({
      'unproven xhigh': { rating: 2 },
      'unrelated rating': { rating: { ops: 2.5, code: 1.5 } },
      'missing xhigh': { rating: null },
      reasoning: { phase: 'reason' },
      debugging: { goal: 'debug' },
      quality: { mode: 'quality' },
      'explicit pin': { pin: true },
      'Sonnet unavailable': { held: true },
      'direct hard start': { first: false },
      'Session control': { policy: 'session' },
      'released effort-first': { policy: 'effort-first' },
      'model substitution': { substitute: true },
    }),
    ([name]) => `no tentative effort step: ${name}`,
    async ([, patch]) => {
      const { pairs, snapshots } = await scenario({ ...patch, repeat: false });
      assert.equal(pairs.at(-2)[0], opus);
      assert.notEqual(snapshots.at(-2).decision.reason, 'effort-step');
    },
  ));
test('a larger context inside the turn does not cast a second upgrade vote', async () => {
  const { pairs } = await scenario({ toolContext: 760000, repeat: false });
  assert.deepEqual(pairs.at(-1), [sonnet, 'xhigh']);
});
test('a trial yields immediately', () =>
  eachRow(
    [{ forced: true }, { failedChecks: true }],
    (patch) => `a trial yields immediately to ${Object.keys(patch)[0]}`,
    async (patch) => {
      const { pairs } = await scenario({ ...patch, repeat: false });
      assert.deepEqual(pairs.slice(-2), [
        [sonnet, 'xhigh'],
        [opus, 'xhigh'],
      ]);
    },
  ));
test('candidate replay also stops the effort step at the next hard prompt', async () => {
  const record = traceOf((await scenario({ engine: 'shadow' })).h);
  const side = Object.fromEntries(
    record.events
      .filter((e) => e.type === 'request')
      .map((e) => [e.seq, e.operations.map(() => ({ effortPerMessage: true, learned: { models: {} } }))]),
  );
  const r = replayEffortFirst(record, side, 'episode');
  assert.equal(r.status, 'ok', r.reason);
  const missing = structuredClone(record);
  delete missing.events.find((e) => e.type === 'response').servedModel;
  assert.equal(replayEffortFirst(missing, side, 'episode').reason, 'episode-reply-unverified');
  assert.deepEqual(
    r.rows.map((t) => [t.pair.model, t.pair.effort]),
    [
      [sonnet, 'low'],
      [sonnet, 'xhigh'],
      [sonnet, 'xhigh'],
      [opus, 'xhigh'],
    ],
  );
});
