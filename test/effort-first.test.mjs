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
  input.config.models.haiku.capability.high = 2;
  input.config.cache.mode = 'disabled';
  const control = proposeAutoRoute({ ...input, config: { ...input.config, autoPolicy: 'classic' } });
  assert.equal(control.move.reason, 'cheaper');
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

test('an optional effort drop stays put where efforts may not share a cache', () => {
  for (const effortScope of ['separate', 'unknown']) {
    const input = downgrade();
    input.config.cache.effortScope = effortScope;
    assert.deepEqual(proposeAutoRoute(input).move.route, high, effortScope);
  }
});

test('missing same-model capability and a hold cannot be bypassed', () => {
  const input = fixture();
  delete input.config.models.opus.capability.xhigh;
  assert.deepEqual(proposeAutoRoute(input).move.route, cheap);
  const forced = fixture({ held: [input.config.models.opus.id] });
  assert.equal(proposeAutoRoute(forced).move.reason, 'forced');
  assert.deepEqual(proposeAutoRoute(forced).move.route, cheap);
});

test('startup, a tier pin, a catalog or mode change and an external fallback keep the classic target', () => {
  for (const override of [
    { startup: true },
    { pin: 'high' },
    { changeCause: 'catalog' },
    { changeCause: 'mode' },
    { incumbentOrigin: 'external-fallback' },
  ]) {
    const result = proposeAutoRoute(fixture(override));
    assert.deepEqual(result.target.route, cheap, JSON.stringify(override));
    assert.notEqual(result.target.reason, 'effort-first', JSON.stringify(override));
  }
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
  const input = fixture({ wireHold: { model: 'claude-opus-5-6', effort: 'medium' } });
  const result = proposeAutoRoute(input);
  const eligible = result.candidates.filter((c) => c.eligible && c.route.model !== 'fable');
  assert.ok(eligible.every((c) => c.route.effort === 'medium'));
  assert.equal(result.target.outcome, 'declared-below-demand');
  assert.deepEqual(result.move.route, low);
  assert.equal(result.target.capability, 2);
});

test('a wire hold cannot weaken the capability requirement on a model that takes per-step effort', () => {
  const input = fixture({ wireHold: { model: 'claude-opus-5-6', effort: 'medium' } });
  input.config.models.haiku.id = 'other-provider';
  assert.deepEqual(proposeAutoRoute(input).move.route, cheap);
});

test('a second alias cannot qualify the incumbent with a conflicting rating for the same request', () => {
  const input = fixture();
  const { models } = input.config;
  delete models.opus.capability.xhigh;
  models.copy = { ...models.opus, id: `${models.opus.id}[1m]`, capability: { medium: 3 } };
  const result = proposeAutoRoute(input);
  assert.deepEqual(result.target.route, cheap);
  assert.deepEqual(result.move.route, cheap);
  assert.equal(result.move.reason, 'upgrade');
  const incumbent = result.candidates.find((c) => c.incumbent);
  assert.equal(result.candidates.filter((c) => c.requestKey === incumbent.requestKey).length, 1);
});

test('plan preference, plan pressure, the credit gap and quality headroom beat keeping an adequate incumbent', () => {
  for (const [preferred, credits, mode, pressure] of [
    ['prefer-plan', 'opus', 'balanced', false],
    ['plan-pressure', 'haiku', 'balanced', true],
    ['credit-gap', 'haiku', 'balanced', false],
    ['quality-headroom', null, 'quality', false],
  ]) {
    const input = fixture({ mode, advice: advice('medium', { medium: 1 }) });
    const { models } = input.config;
    models.opus.capability = { medium: mode === 'quality' ? 2.5 : 2 };
    if (credits) models[credits].billing = 'credits';
    input.facts.planPressure = pressure;
    const result = proposeAutoRoute(input);
    assert.deepEqual(result.target.route, cheap);
    assert.equal(result.target.reason, preferred);
  }
});

test('an unsupported native effort does not displace a valid default on a model without effort levels', () => {
  const config = loadConfig({ provider: 'mimo', userFile: { routingEngine: 'auto', autoPolicy: 'effort-first' } });
  const result = proposeAutoRoute(
    fixture({
      config,
      nativeModel: config.models.flash.id,
      availableModels: [config.models.flash.id],
      incumbent: { model: 'flash', effort: 'low' },
      startup: true,
    }),
  );
  assert.deepEqual(result.move.route, { model: 'flash', effort: null });
});

test('an unsupported synthetic incumbent cannot displace a declared effort on another alias', () => {
  const input = fixture({ incumbent: { model: 'opus', effort: 'high' }, pin: 'high' });
  const { models } = input.config;
  models.opus.efforts = ['medium'];
  models.opus.capability = { medium: 2 };
  models.copy = { ...models.opus, efforts: ['high'], capability: { high: 3 } };
  input.availableModels = [models.opus.id];
  assert.deepEqual(proposeAutoRoute(input).move.route, { model: 'copy', effort: 'high' });
});

test('a numeric native effort remains retainable even without named efforts', () => {
  const config = loadConfig({ provider: 'mimo', userFile: { routingEngine: 'auto', autoPolicy: 'effort-first' } });
  const incumbent = { model: 'flash', effort: 42 };
  const result = proposeAutoRoute(
    fixture({
      config,
      nativeModel: config.models.flash.id,
      availableModels: [config.models.flash.id],
      incumbent,
      startup: true,
    }),
  );
  assert.deepEqual(result.move.route, incumbent);
  assert.equal(result.move.reason, 'same-route');
});
