import assert from 'node:assert/strict';
import test from 'node:test';
import { initialAutoState, proposeAutoRoute } from '../lib/auto-engine.mjs';
import { loadConfig } from '../lib/config.mjs';
import { applyBundledEvidence } from '../lib/evidence-apply.mjs';
import { advice, T0 } from './helpers.mjs';
import { eachRow } from './table.mjs';

const route = (model, effort) => ({ model, effort });
const low = route('sonnet', 'low');
const medium = route('sonnet', 'high');
const strong = route('opus', 'xhigh');
function setup(mode = 'balanced', patch = {}) {
  const file = { routingEngine: 'auto', autoPolicy: 'session', mode, ...patch };
  const config = applyBundledEvidence(loadConfig({ userFile: file }), file);
  return {
    config,
    mode,
    now: T0,
    advice: advice('low', { low: 1 }),
    incumbent: strong,
    startup: true,
    facts: {
      models: {},
      requests: 0,
      historyMeasured: false,
      contextTokens: 1000,
      dwellAllowed: true,
      downAllowed: false,
    },
  };
}

test('every mode fits the first ordinary request before paying for an expensive native prefix', async () =>
  eachRow(
    [
      ['cost', route('haiku', 'high')],
      ['balanced', low],
      ['quality', medium],
    ],
    ([mode]) => `${mode} fits the first ordinary request before paying for an expensive native prefix`,
    async ([mode, expected]) => {
      const result = proposeAutoRoute(setup(mode));
      assert.deepEqual(result.move.route, expected);
      assert.ok(result.target.capability >= result.target.requirement);
    },
  ));
test('a hard start goes directly to an adequate model, and cost never uses Opus or Fable', () => {
  const input = setup();
  input.advice = advice('high', { high: 1 });
  input.incumbent = low;
  assert.deepEqual(proposeAutoRoute(input).move.route, strong);
  const cost = setup('cost');
  const result = proposeAutoRoute({ ...cost, advice: input.advice });
  assert.equal(result.move.route.model, 'sonnet');
  assert.notEqual(result.move.route.effort, 'max');
  assert.ok(result.candidates.filter((c) => ['opus', 'fable'].includes(c.route.model)).every((c) => !c.eligible));
});
test('a missing rating, hold, or image restriction cannot be bypassed by startup preference', () => {
  for (const patch of [{ capability: {} }, { imageInput: false }, { autoUse: { balanced: 'never' } }]) {
    const input = setup('balanced', { models: { sonnet: patch } });
    input.facts.hasImages = true;
    assert.notEqual(proposeAutoRoute(input).move.route.model, 'sonnet');
  }
  assert.notEqual(proposeAutoRoute({ ...setup(), held: ['claude-sonnet-5-6'] }).move.route.model, 'sonnet');
});
test('missing advice cannot trigger an optional discovery move', () => {
  const input = setup();
  for (const a of [null, advice('uncertain', { uncertain: 1 })]) {
    assert.deepEqual(proposeAutoRoute({ ...input, advice: a }).move.route, strong);
  }
});
test('an early upgrade respects the discovery window', async () =>
  eachRow(
    [
      [1, true, medium],
      [3, true, medium],
      [4, true, low],
      [1, false, low],
    ],
    ([requests, discovery]) =>
      `early upgrade after ${requests} requests with discovery=${discovery} respects the window`,
    async ([requests, discovery, expected]) => {
      const input = setup();
      input.startup = false;
      input.incumbent = low;
      input.state = { ...initialAutoState({ demand: 1 }), turn: 1 };
      input.advice = advice('medium', { medium: 1 });
      Object.assign(input.facts, { historyMeasured: true, requests, discovery });
      assert.deepEqual(proposeAutoRoute(input).move.route, expected);
      for (const flag of ['progress', 'midTurn'])
        assert.deepEqual(proposeAutoRoute({ ...input, facts: { ...input.facts, [flag]: true } }).move.route, low);
    },
  ));
