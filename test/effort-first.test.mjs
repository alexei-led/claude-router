import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initialAutoState, proposeAutoRoute } from '../lib/auto-engine.mjs';
import { loadConfig } from '../lib/config.mjs';
import { advice, T0 } from './helpers.mjs';

const low = { model: 'opus', effort: 'medium' };
const high = { model: 'opus', effort: 'xhigh' };
const cheap = { model: 'haiku', effort: 'high' };

function fixture(overrides = {}) {
  const config = loadConfig({
    userFile: {
      routingEngine: 'auto',
      autoPolicy: 'effort-first',
      models: { haiku: { capability: { high: 3 } } },
      policy: { upgradeVotes: 1, downgradeVotes: 1, minDwellRequests: 0 },
    },
  });
  return {
    config,
    facts: { models: {}, contextTokens: 1000, historyMeasured: true, dwellAllowed: true, downAllowed: true },
    now: T0,
    mode: 'balanced',
    state: initialAutoState({ demand: 2 }),
    incumbent: low,
    advice: advice('high', { high: 1 }),
    ...overrides,
  };
}

test('a supported increase on the current model wins over a cheaper model, only in effort-first Auto', () => {
  const input = fixture();
  const original = structuredClone(input);
  const result = proposeAutoRoute(input);
  assert.deepEqual(result.move.route, high);
  assert.equal(result.move.reason, 'upgrade');
  assert.equal(result.target.reason, 'effort-first');
  assert.deepEqual(input, original);
  assert.deepEqual(proposeAutoRoute(input), result);
  for (const patch of [{ autoPolicy: 'classic' }, { routingEngine: 'shadow' }, { routingEngine: 'table' }]) {
    const control = proposeAutoRoute({ ...input, config: { ...input.config, ...patch } });
    assert.deepEqual(control.move.route, cheap);
  }
});

test('a cheaper alternative cannot displace an adequate pair at unchanged demand', () => {
  const input = fixture({ advice: advice('medium', { medium: 1 }) });
  assert.deepEqual(proposeAutoRoute(input).move.route, low);
  for (const unknown of [null, advice('uncertain', { uncertain: 1 })])
    assert.deepEqual(proposeAutoRoute({ ...input, advice: unknown }).move.route, low);
});

function downgrade() {
  return fixture({
    incumbent: high,
    state: initialAutoState({ demand: 3 }),
    advice: advice('medium', { medium: 1 }, { continuation: 1 }),
  });
}

test('a downgrade uses the lowest rated adequate effort only after dwell and checkpoint', () => {
  const input = downgrade();
  const result = proposeAutoRoute(input);
  assert.deepEqual(result.move.route, low);
  assert.equal(result.move.reason, 'downgrade');
  for (const key of ['dwellAllowed', 'downAllowed']) {
    const held = proposeAutoRoute({ ...input, facts: { ...input.facts, [key]: false } });
    assert.deepEqual(held.move.route, high);
    assert.equal(held.state.routedDemand, 3);
  }
});

for (const effortScope of ['separate', 'unknown'])
  test(`an optional effort drop stays put for cache scope ${effortScope}`, () => {
    const input = downgrade();
    input.config.cache.effortScope = effortScope;
    assert.deepEqual(proposeAutoRoute(input).move.route, high);
  });

test('missing same-model capability and a hold cannot be bypassed', () => {
  const input = fixture();
  delete input.config.models.opus.capability.xhigh;
  assert.deepEqual(proposeAutoRoute(input).move.route, cheap);
  const forced = fixture({ held: [input.config.models.opus.id] });
  assert.equal(proposeAutoRoute(forced).move.reason, 'forced');
  assert.deepEqual(proposeAutoRoute(forced).move.route, cheap);
});

for (const [name, override] of [
  ['startup', { startup: true }],
  ['tier pin', { pin: 'high' }],
  ['catalog change', { changeCause: 'catalog' }],
  ['mode change', { changeCause: 'mode' }],
  ['external fallback', { incumbentOrigin: 'external-fallback' }],
])
  test(`${name} keeps the classic target`, () => {
    const result = proposeAutoRoute(fixture(override));
    assert.deepEqual(result.target.route, cheap);
    assert.notEqual(result.target.reason, 'effort-first');
  });

test('a repeated failure keeps the escalation choice and hold', () => {
  const input = fixture();
  input.facts.failure = { signature: 'synthetic', index: 4 };
  const result = proposeAutoRoute(input);
  assert.equal(result.move.reason, 'escalation');
  assert.deepEqual(result.move.route, cheap);
  assert.ok(result.state.holdUntilTurn > result.state.turn);
});

test('the allowed wire effort determines capability before ranking, not after the move', () => {
  const input = fixture({ wireHold: { model: 'claude-opus-5-5', effort: 'medium' } });
  const result = proposeAutoRoute(input);
  const eligible = result.candidates.filter((c) => c.eligible && c.route.model !== 'fable');
  assert.ok(eligible.every((c) => c.route.effort === 'medium'));
  assert.equal(result.target.outcome, 'declared-below-demand');
  assert.deepEqual(result.move.route, low);
  assert.equal(result.target.capability, 2);
});

test('a wire hold cannot weaken the capability requirement on a model that takes per-step effort', () => {
  const input = fixture({ wireHold: { model: 'claude-opus-5-5', effort: 'medium' } });
  input.config.models.haiku.id = 'other-provider';
  assert.deepEqual(proposeAutoRoute(input).move.route, cheap);
});
