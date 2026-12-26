import assert from 'node:assert/strict';
import test from 'node:test';
import { initialAutoState, proposeAutoRoute } from '../lib/auto-engine.mjs';
import { loadConfig } from '../lib/config.mjs';
import { replayEffortFirst, replayTable } from '../lib/replay.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, start, step, traceOf } from './harness.mjs';
import { advice, jevResponse, T0 } from './helpers.mjs';
import { eachRow } from './table.mjs';

const profile = {
  routingEngine: 'auto',
  autoPolicy: 'goal-first',
  models: { sonnet: { capability: { high: 2, xhigh: 2.5, max: 3 } } },
  policy: { reviewEveryRequests: 0 },
};
const model = 'claude-sonnet-5-6';
const label = (choice) => ({ choice, probabilities: { [choice]: 1 } });
function fixture() {
  return {
    config: loadConfig({ userFile: profile }),
    incumbent: { model: 'sonnet', effort: 'high' },
    state: initialAutoState({ demand: 2 }),
    mode: 'balanced',
    now: T0,
    startup: true,
    advice: { ...advice('medium', { medium: 1 }), activity: label('code'), phase: label('reason') },
    facts: { models: {}, historyMeasured: false, contextTokens: 1000, downAllowed: true, dwellAllowed: true },
  };
}

test('goal-first changes only the startup requirement and effort, not the accepted demand', () => {
  const input = fixture();
  const result = proposeAutoRoute(input);
  assert.equal(result.target.reason, 'goal-first');
  assert.equal(result.target.requirement, 2.5);
  assert.deepEqual(result.move.route, { model: 'sonnet', effort: 'xhigh' });
  assert.equal(result.move.reason, 'startup');
  assert.equal(result.state.routedDemand, 2);
  assert.equal(result.state.demand, 2);
  assert.deepEqual(result.state.votes, [2]);
});

test('absent support, protected work and non-startup decisions retain released effort-first behavior', () => {
  const f = fixture();
  const variants = [
    { startup: false },
    { mode: 'quality' },
    { mode: 'cost' },
    { pin: 'medium' },
    { pin: 'medium', keyword: 'deep' },
    { changeCause: 'catalog' },
    { incumbentOrigin: 'external-fallback' },
    { wireHold: { effort: 'high' } },
    { held: [model] },
    { advice: null },
    { advice: { ...f.advice, probabilities: { medium: 0.2 } } },
    ...[
      { activity: null },
      { phase: null },
      { phase: label('produce') },
      { activity: label('explore') },
      { choice: 'uncertain' },
      { activity: { choice: 'code', probabilities: { code: 0.1 } } },
    ].map((p) => ({ advice: { ...f.advice, ...p } })),
    ...[{ midTurn: true }, { progress: true }, { failure: { signature: 'repeat', index: 1 } }].map((p) => ({
      facts: { ...f.facts, ...p },
    })),
    { config: { ...f.config, activityRouting: 'off' } },
    ...[{ high: 2 }, { xhigh: 2.5 }, { high: 2, xhigh: 2 }].map((capability) => ({
      config: { ...f.config, models: { ...f.config.models, sonnet: { ...f.config.models.sonnet, capability } } },
    })),
  ];
  for (const patch of variants) {
    const input = { ...f, ...patch };
    const baseline = proposeAutoRoute({ ...input, config: { ...input.config, autoPolicy: 'effort-first' } });
    assert.deepEqual(proposeAutoRoute(input), baseline, JSON.stringify(Object.keys(patch)));
  }
});

async function route(engine, autoPolicy, goal) {
  const h = harness(JEV_KEY);
  h.model(model);
  h.files.set(CONFIG, JSON.stringify({ ...profile, routingEngine: engine, autoPolicy }));
  const calls = answering(h, jevResponse('medium', { medium: 1 }, 0, { [goal]: 1 }, 'reason'));
  await start(h);
  await drain(h.step({ ...step, model, effort: 'high' }));
  await h.event('turn.complete', { turnId: step.turnId });
  assert.equal(calls.length, 1);
  return h;
}

test('hook and candidate replay agree on a first reasoning step for each goal', async () =>
  eachRow(
    ['code', 'explore'],
    (goal) => `hook and candidate replay agree on a first reasoning step for ${goal}`,
    async (goal) => {
      const shadow = await route('shadow', 'classic', goal);
      const record = traceOf(shadow);
      assert.deepEqual(replayTable(record).mismatches, []);
      const request = record.events.find((e) => e.type === 'request');
      const side = {
        [request.seq]: request.operations.map(() => ({ effortPerMessage: true, learned: { models: {} } })),
      };
      for (const policy of ['effort-first', 'goal-first']) {
        const live = await route('auto', policy, goal);
        const effort = policy === 'goal-first' && goal === 'code' ? 'xhigh' : 'high';
        assert.deepEqual([live.requests[0].model, live.requests[0].effort], [model, effort]);
        assert.equal(live.loop().decision.auto.policy, policy);
        assert.equal(live.loop().decision.auto.requirement, effort === 'xhigh' ? 2.5 : 2);
        assert.match(
          (await live.event('command.run', { command: 'router', args: 'decisions' })).text,
          new RegExp(policy),
        );
        const result = replayEffortFirst(record, side, policy);
        assert.equal(result.status, 'ok');
        assert.equal(result.rows[0].config.autoPolicy, policy);
        assert.deepEqual(result.rows[0].pair, { model, effort });
      }
      assert.equal(replayEffortFirst(record, side, 'invalid').status, 'unsupported');
    },
  ));
