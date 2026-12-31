import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  advanceDemand,
  assessCandidates,
  decideMove,
  initialAutoState,
  initialIncumbentState,
  proposeAutoRoute,
  selectTarget,
} from '../lib/auto-engine.mjs';
import { loadConfig, TIERS } from '../lib/config.mjs';
import * as costs from '../lib/cost.mjs';
import { applyEvidenceOverlay } from '../lib/evidence-apply.mjs';
import { modeRoute } from '../lib/modes.mjs';
import { advice, T0 } from './helpers.mjs';
import { eachRow } from './table.mjs';

const route = (model, effort = null) => ({ model, effort });
function model(capability = 2, input = 1, extra = {}) {
  return {
    id: 'test-model',
    input,
    cacheRead: input / 10,
    output: input * 2,
    contextWindow: 100_000,
    efforts: [],
    billing: 'plan',
    ...(capability === null ? {} : { capability: { default: capability } }),
    ...extra,
  };
}
function config(models = { a: model(1), b: model(2, 2), c: model(3, 3) }, extra = {}) {
  const base = loadConfig({});
  return {
    ...base,
    models: Object.fromEntries(Object.entries(models).map(([alias, spec]) => [alias, { ...spec, id: alias }])),
    cache: { ...base.cache, mode: 'disabled' },
    ...extra,
  };
}
const facts = (extra = {}) => ({
  contextTokens: 1000,
  historyMeasured: true,
  models: {},
  effort: null,
  downAllowed: true,
  dwellAllowed: true,
  lastRequest: { tokens: 1000, outputTokens: 0 },
  ...extra,
});
function run(extra = {}) {
  return proposeAutoRoute({
    config: config(),
    state: initialAutoState({ demand: 1 }),
    incumbent: route('a'),
    facts: facts(),
    advice: null,
    now: T0,
    ...extra,
  });
}
function targetFor(cfg, demand, mode = 'balanced', extra = {}) {
  const candidates = assessCandidates({ config: cfg, incumbent: route('a'), facts: facts(), now: T0, ...extra });
  return { candidates, target: selectTarget({ candidates, demand, mode, ...extra }) };
}
for (const [mode, failure, pin, expected] of [
  ['cost', true, null, 'ordinary'],
  ['cost', false, 'high', 'ordinary'],
  ['balanced', false, null, 'ordinary'],
  ['balanced', true, null, 'premium'],
  ['quality', false, null, 'premium'],
])
  test(`${mode} auto target with failure=${failure} and pin=${pin} is ${expected}`, () => {
    const cfg = config({
      ordinary: model(2),
      premium: model(3, 3, { autoUse: { cost: 'never', balanced: 'recovery' } }),
    });
    const result = run({
      config: cfg,
      mode,
      pin,
      incumbent: route(failure ? 'ordinary' : 'premium'),
      state: initialAutoState({ demand: 3 }),
      facts: facts(failure ? { failure: { signature: 'failed', index: 1 } } : {}),
    });
    assert.equal(result.target.route.model, expected);
    assert.equal(result.move.route.model, expected);
  });

for (const [phase, continuation, checkpoint, midTurn, expected] of [
  ['produce', 0.05, false, false, 1],
  ['report', 0.95, true, false, 1],
  ['report', 0.95, false, false, 3],
  ['produce', 0.95, true, false, 3],
  ['report', 0.05, true, true, 3],
])
  test(`low ${phase} with continuity ${continuation}, checkpoint=${checkpoint}, midTurn=${midTurn}: demand ${expected}`, () => {
    const signal = {
      ...advice('low', { low: 0.98 }, { continuation }),
      activity: { choice: 'docs', probabilities: { docs: 1 } },
      phase: { choice: phase, probabilities: { [phase]: 1 } },
    };
    const result = run({
      state: initialAutoState({ demand: 3 }),
      advice: signal,
      facts: facts({ downAllowed: checkpoint, midTurn }),
    });
    assert.equal(result.demand.raw, expected);
  });

// The plan model costs more at list price. These check what runs, not just the cheapest target.
for (const [mode, expected] of [
  ['cost', 'plan'],
  ['balanced', 'plan'],
  ['quality', 'premium'],
]) {
  test(`${mode} starts on the preferred qualified route even when the native credit model fits`, () => {
    const cfg = config({
      a: model(2, 0.1, { billing: 'credits' }),
      plan: model(2.5, 4),
      premium: model(3, 8, { billing: 'credits' }),
    });
    const result = run({ config: cfg, mode, startup: true, state: initialAutoState({ demand: 2 }) });
    assert.equal(result.target.route.model, expected);
    assert.equal(result.move.route.model, expected);
  });
}

test('balanced spends credits for a full capability step, not for ordinary low demand', () => {
  const cfg = config({ a: model(2, 1), b: model(3, 3, { billing: 'credits' }) });
  assert.equal(targetFor(cfg, 2).target.route.model, 'b');
  assert.equal(targetFor(cfg, 1).target.route.model, 'a');
  assert.equal(targetFor(cfg, 2, 'cost').target.route.model, 'a');
  assert.equal(targetFor(cfg, 2, 'balanced', { held: ['b'] }).target.route.model, 'a');
});

test('a profile can tune the three presets independently without weakening a tier pin', () => {
  const cfg = config(
    { a: model(1, 1), b: model(2.5, 2), c: model(3, 6, { billing: 'credits' }) },
    { autoTuning: { costDiscount: 1, balancedCreditGap: 0.5, qualityHeadroom: 0 } },
  );
  const target = (mode, pin = null) =>
    run({ config: cfg, mode, pin, state: initialAutoState({ demand: 2 }) }).target.route.model;
  assert.equal(target('cost'), 'a');
  assert.equal(target('balanced'), 'c');
  assert.equal(target('quality'), 'b');
  assert.equal(target('cost', 'medium'), 'b');
});

test('a switch from credits to plan at unchanged demand respects dwell, progress and recovery', () => {
  const cfg = config({ a: model(2, 0.1, { billing: 'credits' }), b: model(2, 4) });
  const state = initialAutoState({ demand: 2 });
  const serve = (extra, patch = {}) =>
    run({ config: cfg, mode: 'cost', state: { ...state, ...patch }, facts: facts(extra) }).move;
  assert.equal(serve({}).route.model, 'b');
  assert.equal(serve({ dwellAllowed: false }).reason, 'dwell-held');
  assert.equal(serve({ progress: true, downAllowed: false }).reason, 'downgrade-held');
  assert.equal(serve({}, { holdUntilTurn: 2 }).reason, 'hold');
});

test('only leaving a full account for one that is not full skips the dwell', () => {
  const cfg = config({ a: model(2, 1), b: model(2, 4, { account: 'second' }) });
  const serve = (routedDemand, extra, patch = {}) =>
    run({
      config: cfg,
      mode: 'cost',
      state: { ...initialAutoState({ demand: 2 }), routedDemand, ...patch },
      advice: advice('medium', { low: 1 }),
      facts: facts({
        planPressure: ['plan'],
        planFull: ['plan'],
        dwellAllowed: false,
        downAllowed: false,
        checkpointed: true,
        ...extra,
      }),
    }).move;
  // At the accepted demand, and with a drop in demand still to settle.
  for (const demand of [2, 3]) {
    assert.equal(serve(demand, {}).route.model, 'b');
    assert.equal(serve(demand, { planFull: false }).reason, 'dwell-held');
    // The same task still waits for a checkpoint.
    assert.equal(serve(demand, { midTurn: true, checkpointed: false }).reason, 'downgrade-held');
    assert.equal(serve(demand, { midTurn: true }).route.model, 'b');
    // With every plan full there is nowhere to go.
    assert.equal(serve(demand, { planPressure: ['plan', 'second'], planFull: ['plan', 'second'] }).route.model, 'a');
  }
  assert.equal(serve(2, {}, { holdUntilTurn: 2 }).reason, 'hold');
  // Balanced names the move for the credit route it also considers, and the account is as full.
  const paid = config({
    a: model(2, 1),
    b: model(2, 4, { account: 'second' }),
    c: model(3, 4, { billing: 'credits' }),
  });
  const moved = run({
    config: paid,
    mode: 'balanced',
    state: { ...initialAutoState({ demand: 2 }), routedDemand: 2 },
    facts: facts({ planPressure: ['plan'], planFull: ['plan'], dwellAllowed: false, downAllowed: false }),
  }).move;
  assert.deepEqual([moved.reason, moved.move, moved.route.model], ['credit-gap', true, 'c']);
});

test('balanced pressure never admits a route below demand, a held route or a cold write over the cap', () => {
  const cfg = config({
    a: model(2, 4),
    b: model(1, 0.01, { billing: 'credits' }),
    c: model(2, 0.1, { billing: 'credits' }),
    d: model(3, 3000, { billing: 'credits' }),
  });
  const choose = (mode, held = []) =>
    run({ config: cfg, mode, held, facts: facts({ planPressure: true }), state: initialAutoState({ demand: 2 }) })
      .target;
  assert.equal(choose('balanced').route.model, 'c');
  assert.equal(choose('balanced', ['c']).route.model, 'a');
  assert.equal(choose('cost').route.model, 'a');
});

test('a credit alternative cannot hide quality headroom on the current plan', () => {
  const cfg = config({ a: model(2.5, 1), b: model(3, 4), c: model(3, 6, { billing: 'credits' }) });
  const result = run({ config: cfg, mode: 'quality', state: initialAutoState({ demand: 2 }) });
  assert.equal(result.target.route.model, 'b');
  assert.equal(result.move.route.model, 'b');
  assert.equal(result.move.reason, 'quality-headroom');
});

test('quality can use equally strong included capacity even with lower-rated plans in the catalog', () => {
  const cfg = config({ a: model(3, 1, { billing: 'credits' }), b: model(3, 4), c: model(2.5, 2) });
  const result = run({ config: cfg, mode: 'quality', state: initialAutoState({ demand: 2 }), changeCause: 'mode' });
  assert.equal(result.move.route.model, 'b');
});

test('a quality mode upgrade is not a discretionary change of payment source', () => {
  const cfg = config({
    a: model(2, 1, { billing: 'credits' }),
    b: model(2.5, 4),
    c: model(2.5, 2, { billing: 'credits' }),
  });
  const result = run({
    config: cfg,
    mode: 'quality',
    state: initialAutoState({ demand: 2 }),
    changeCause: 'mode',
    facts: facts({ dwellAllowed: false }),
  });
  assert.equal(result.move.reason, 'explicit-up');
  assert.equal(result.move.route.model, 'b');
});

test('balanced can act on a capability gap at a checkpoint after a temporary hold clears', () => {
  const cfg = config({ a: model(2, 1), b: model(3, 3, { billing: 'credits' }) });
  const args = { config: cfg, mode: 'balanced', state: initialAutoState({ demand: 2 }) };
  const held = run({ ...args, held: ['b'] });
  assert.equal(held.move.route.model, 'a');
  const pending = run({ ...args, state: held.state, facts: facts({ midTurn: true, downAllowed: false }) });
  assert.equal(pending.move.route.model, 'a');
  assert.equal(run({ ...args, state: pending.state }).move.route.model, 'b');
});

test('pinning high across turns cannot keep using a recovery-only model on a frozen hold clock', () => {
  const cfg = config({ ordinary: model(2), premium: model(3, 3, { autoUse: { balanced: 'recovery' } }) });
  const result = run({
    config: cfg,
    pin: 'high',
    mode: 'balanced',
    state: { ...initialAutoState({ demand: 3 }), turn: 2, holdUntilTurn: 4, escalatedSignature: 'failed' },
    incumbent: route('premium'),
  });
  assert.deepEqual(result.move.route, route('ordinary'));
});

test('a recovery-only incumbent refits after its failure hold expires even at unchanged high demand', () => {
  const cfg = config({ ordinary: model(2), premium: model(3, 3, { autoUse: { balanced: 'recovery' } }) });
  const result = run({
    config: cfg,
    mode: 'balanced',
    state: { ...initialAutoState({ demand: 3 }), turn: 4, holdUntilTurn: 4, escalatedSignature: 'failed' },
    incumbent: route('premium'),
  });
  assert.deepEqual(result.move.route, route('ordinary'));
  assert.equal(result.move.reason, 'forced');
  assert.equal(result.target.outcome, 'declared-below-demand');
});

function moveFor({
  cfg = config(),
  raw = 2,
  level = raw,
  routed = 1,
  current = 'a',
  target = 'b',
  a = advice('medium', { medium: 1 }),
  f = facts(),
  changeCause = null,
  stateExtra = {},
  escalated = false,
} = {}) {
  const candidates = assessCandidates({ config: cfg, incumbent: route(current), facts: f, now: T0 });
  const proposed = candidates.find((c) => c.route.model === target);
  const state = { ...initialAutoState({ demand: raw, routedDemand: routed }), turn: 20, ...stateExtra };
  return decideMove({
    config: cfg,
    state,
    demandResult: { raw, level, escalated },
    target: { route: proposed.route, capability: proposed.capability, estimate: proposed.estimate },
    candidates,
    advice: a,
    facts: f,
    now: T0,
    changeCause,
  });
}

test('first routed quality decision fits a known incumbent through the startup explicit-up gate', () => {
  for (const raw of [0, 1]) {
    const cfg = config({ a: model(raw), b: model(2, 2) }, { baselineTier: TIERS[raw] });
    const result = run({
      config: cfg,
      state: undefined,
      startup: true,
      mode: 'quality',
      advice: advice(TIERS[raw], { [TIERS[raw]]: 1 }),
    });
    assert.equal(result.target.requirement, raw + 0.5);
    assert.equal(result.demand.raw, raw);
    assert.equal(result.move.reason, 'startup');
    assert.equal(result.move.move, true);
    assert.equal(result.move.evidence.mass, 1);
    assert.equal(result.state.routeCause, 'startup');
    assert.equal(result.state.routedDemand, raw);
  }
});

test('startup requires explicit history eligibility, known incumbent and a declared qualifying target', () => {
  for (const [models, startup] of [
    [{ a: model(1), b: model(2, 2) }, false],
    [{ a: model(1), b: model(2, 2) }, undefined],
    [{ a: model(null), b: model(2, 2) }, true],
    [{ a: model(1), b: model(1, 2) }, true],
    [{ a: model(1), b: model(null, 2) }, true],
  ]) {
    const result = run({
      config: config(models, { baselineTier: 'low' }),
      state: undefined,
      startup,
      mode: 'quality',
      advice: advice('low', { low: 1 }),
    });
    assert.equal(result.move.move, false);
    assert.notEqual(result.state.routeCause, 'startup');
  }
});

test('startup precedes classifier move mass, while later moves retain the unchanged base gate', () => {
  const cfg = config({ a: model(0), b: model(2, 2) }, { baselineTier: 'low' });
  for (const [startup, probabilities, reason, mass] of [
    [true, { micro: 0.2, low: 0.57, medium: 0.13, high: 0.1 }, 'startup', 1],
    [true, { micro: 0.43, low: 0.57 }, 'startup', 1],
    [false, { micro: 0.2, low: 0.57, medium: 0.13, high: 0.1 }, 'upgrade', 0.8],
    [false, { micro: 0.43, low: 0.57 }, 'upgrade-pending', 0.57],
  ]) {
    const result = run({
      config: cfg,
      state: undefined,
      startup,
      advice: advice('low', probabilities),
    });
    assert.equal(result.move.reason, reason);
    assert.ok(Math.abs(result.move.evidence.mass - mass) < 1e-10);
    assert.ok(result.move.evidence.threshold >= cfg.policy.upgradeBase);
    assert.ok(result.move.evidence.threshold < 0.8);
    assert.equal(cfg.policy.upgradeBase, 0.75);
  }
  const down = run({
    config: config({ a: model(1), b: model(2, 2) }, { baselineTier: 'low' }),
    state: { ...initialAutoState({ demand: 1, routedDemand: 2 }), turn: 5 },
    startup: false,
    mode: 'quality',
    advice: advice('low', { micro: 0.43, low: 0.57 }),
    facts: facts({ dwellAllowed: false }),
  });
  assert.equal(down.move.reason, 'dwell-held');
  assert.equal(down.move.evidence.mass, 1);
  const taxed = config(
    { a: model(1), b: model(2, 2) },
    {
      baselineTier: 'low',
      cache: { ...cfg.cache, mode: 'explicit', effortScope: 'separate' },
      policy: { ...cfg.policy, upgradeBase: 1 },
    },
  );
  const blocked = run({
    config: taxed,
    state: undefined,
    startup: true,
    mode: 'quality',
    advice: advice('low', { low: 1 }),
  });
  assert.equal(blocked.move.move, false);
  assert.equal(blocked.move.reason, 'upgrade-pending');
  assert.equal(blocked.move.evidence.mass, 1);
  assert.ok(blocked.move.evidence.threshold > 1);
});

test('startup uses the existing effective requirement without cancelling the accepted execute discount', () => {
  const result = run({
    config: config({ a: model(1), b: model(2, 2) }, { baselineTier: 'low' }),
    state: undefined,
    startup: true,
    mode: 'quality',
    boundedExecute: true,
    advice: advice('low', { low: 1 }),
  });
  assert.equal(result.demand.raw, 1);
  assert.equal(result.demand.level, 0.5);
  assert.equal(result.target.requirement, 1);
  assert.equal(result.move.reason, 'same-route');
  assert.equal(result.move.move, false);
  assert.equal(result.state.routeCause, 'classifier');
  assert.equal(result.state.routedDemand, 0.5);
});

test('startup never restores a target rejected by hard constraints or cash cap', () => {
  for (const overrides of [
    { availableModels: ['a'] },
    { facts: facts({ hasImages: true }), target: { imageInput: false } },
    { facts: facts({ contextTokens: 95000 }), target: { contextWindow: 100000 } },
    { facts: facts({ historyMeasured: false }), target: { contextWindow: 50000 } },
    { target: { billing: 'credits', input: 100000 }, policy: { cashCapUsd: 0 } },
  ]) {
    const cfg = config(
      { a: model(1, 1, { contextWindow: 200000 }), b: model(2, 2, overrides.target) },
      { baselineTier: 'low' },
    );
    if (overrides.policy) cfg.policy = { ...cfg.policy, ...overrides.policy };
    const result = run({
      config: cfg,
      state: undefined,
      startup: true,
      mode: 'quality',
      advice: advice('low', { low: 1 }),
      facts: overrides.facts ?? facts(),
      availableModels: overrides.availableModels,
    });
    assert.equal(result.move.move, false);
    assert.notEqual(result.move.reason, 'startup');
    assert.equal(result.candidates.find((c) => c.route.model === 'b').eligible, false);
  }
});

test('first proposal seeds accepted demand from the actual supported incumbent capability, not baseline', () => {
  const cfg = config(
    {
      a: model(0, 1, { efforts: ['low', 'high'], capability: { low: 0, high: 2 } }),
    },
    { baselineTier: 'low' },
  );
  const result = run({
    config: cfg,
    state: undefined,
    incumbent: route('a', 'low'),
    advice: advice('low', { micro: 0.2, low: 0.57, medium: 0.13, high: 0.1 }),
  });
  assert.equal(result.demand.raw, 1);
  assert.equal(result.demand.state.routedDemand, 0);
  assert.equal(result.move.reason, 'upgrade');
  assert.deepEqual(result.move.route, route('a', 'high'));
  assert.ok(Math.abs(result.move.evidence.mass - 0.8) < Number.EPSILON);
  assert.equal(result.state.routedDemand, 1);

  const weak = run({
    config: cfg,
    state: undefined,
    incumbent: route('a', 'low'),
    advice: advice('low', { micro: 0.43, low: 0.57 }),
  });
  assert.equal(weak.move.reason, 'upgrade-pending');
  assert.equal(weak.state.routedDemand, 0);
  assert.equal(weak.move.evidence.threshold, cfg.policy.upgradeBase);
});

test('startup uses known half-step capability and never guesses unresolved or unsupported native effort', () => {
  const cfg = config(
    {
      a: model(0, 1, { efforts: ['low', 'high'], capability: { low: 0, high: 2.5 } }),
      b: model(null, 2),
    },
    { baselineTier: 'low' },
  );
  for (const [incumbent, effort, expected] of [
    [route('a', 'high'), null, 2.5],
    [route('a'), 'low', 0],
    [route('a'), null, 1],
    [route('a', 17), 17, 1],
    [route('a', 'max'), null, 1],
    [route('b'), null, 1],
    [route('unlisted'), null, 1],
  ]) {
    const result = run({ config: cfg, state: undefined, incumbent, facts: facts({ effort }), pin: 'low' });
    assert.equal(result.state.demand, 1);
    assert.equal(result.state.routedDemand, expected);
    assert.equal(result.state.turn, 0);
    assert.deepEqual(result.state.votes, []);
    assert.equal(result.state.holdUntilTurn, 0);
  }
});

test('external reentry bypasses evidence and dwell but preserves hold and every eligibility filter', () => {
  for (const availableModels of [undefined, [], ['a'], ['b']]) {
    const state = { ...initialAutoState({ demand: 2, routedDemand: 2 }), holdUntilTurn: 9 };
    const result = run({
      state,
      incumbentOrigin: 'external-fallback',
      availableModels,
      facts: facts({ downAllowed: false, dwellAllowed: false }),
    });
    assert.equal(result.state.holdUntilTurn, 9);
    if (availableModels?.length === 0) {
      assert.equal(result.move.reason, 'no-route');
      assert.equal(result.move.route, null);
    } else if (availableModels?.[0] === 'a') {
      assert.equal(result.move.reason, 'same-route');
      assert.equal(result.move.move, false);
    } else {
      assert.equal(result.move.reason, 'reentry');
      assert.deepEqual(result.move.route, route('b'));
      assert.equal(result.state.routeCause, 'reentry');
      assert.equal(result.state.routedDemand, result.demand.level);
    }
  }
});

test('known token lower bounds reject oversized candidates without a fresh context estimate', () => {
  for (const incumbent of [route('a'), route('unlisted-native')]) {
    const cfg = config({ a: model(1, 1, { contextWindow: 1_000_000 }), b: model(3, 2, { contextWindow: 200_000 }) });
    const result = run({
      config: cfg,
      incumbent,
      contextKnown: false,
      facts: facts({
        contextTokens: null,
        historyMeasured: true,
        lastRequest: { tokens: 900_000, outputTokens: 1000 },
      }),
    });
    assert.equal(result.target.outcome, 'no-route');
    assert.equal(result.move.route, null);
    assert.ok(result.candidates.filter((c) => c.selectable).every((c) => c.reasons.includes('context-full')));
  }
});

test('demand has no price, cache, physical incumbent, mode-policy or dwell dependency', () => {
  const a = advice('medium', { medium: 0.8, low: 0.2 });
  const cfg = config();
  const state = initialAutoState({ demand: 1 });
  const first = advanceDemand({ config: cfg, state, advice: a, facts: facts({ downAllowed: false }) });
  assert.equal(first.raw, 1);
  const expected = advanceDemand({ config: cfg, state: first.state, advice: a, facts: facts() });
  assert.equal(expected.raw, 2);
  const altered = {
    ...cfg,
    models: { a: model(null, 1e9) },
    cache: { ...cfg.cache, mode: 'automatic' },
    modes: { quality: { policy: { upgradeVotes: 999, upgradeBase: 1 } } },
  };
  for (const mode of ['cost', 'balanced', 'quality']) {
    const result = run({ config: altered, state: first.state, advice: a, mode, facts: facts({ downAllowed: false }) });
    assert.deepEqual(result.demand, expected, mode);
  }
  assert.equal(state.turn, 0);
  assert.deepEqual(state.votes, []);
});

test('raw demand votes, zero-tax mass bars, jump and fresh-history exception', () => {
  for (const [name, start, choice, probabilities, historyMeasured, turns, expected] of [
    ['upgrade two votes', 1, 'medium', { medium: 0.75 }, true, 2, 2],
    ['upgrade low mass', 1, 'medium', { medium: 0.749 }, true, 3, 1],
    ['jump', 0, 'high', { high: 0.95 }, true, 1, 3],
    ['fresh', 1, 'medium', { medium: 0.75 }, false, 1, 2],
    ['downgrade', 3, 'low', { low: 0.9 }, true, 2, 1],
    ['split downgrade supported middle', 3, 'micro', { micro: 0.7, low: 0.21 }, true, 2, 1],
    ['weak downgrade', 3, 'low', { low: 0.899 }, true, 3, 3],
    ['uncertain', 1, 'uncertain', { uncertain: 1 }, true, 3, 1],
  ]) {
    let state = initialAutoState({ demand: start });
    for (let i = 0; i < turns; i += 1)
      state = advanceDemand({
        config: config(),
        state,
        advice: advice(choice, probabilities),
        facts: facts({ historyMeasured }),
      }).state;
    assert.equal(state.demand, expected, name);
  }
});

test('only an accepted bounded execute discount affects effective demand, never accumulates', () => {
  for (const raw of [0, 1, 2, 3]) {
    let state = initialAutoState({ demand: raw });
    for (let turn = 0; turn < 3; turn += 1) {
      const d = advanceDemand({ config: config(), state, advice: null, facts: facts(), boundedExecute: true });
      assert.equal(d.raw, raw);
      assert.equal(d.level, Math.max(0, raw - 0.5));
      state = d.state;
    }
    assert.equal(advanceDemand({ config: config(), state, facts: facts() }).level, raw);
  }
  const d = run({
    boundedExecute: false,
    advice: { ...advice('low', { low: 1 }), activity: { choice: 'ops' }, phase: { choice: 'verify' } },
  });
  assert.equal(d.demand.level, 1);
});

test('repeated failures advance demand to headroom without stale-occurrence re-escalation', () => {
  const cfg = config({ a: model(2.5), b: model(3, 10) });
  let state = initialAutoState({ demand: 0 });
  let incumbent = route('a');
  for (const [index, expected, headroom] of [
    [10, 1, false],
    [11, 2, true],
    [12, 3, true],
    [13, 3, true],
  ]) {
    const f = facts({ failure: { signature: 'same-error', index }, downAllowed: false });
    const result = run({ config: cfg, state, incumbent, facts: f });
    assert.equal(result.demand.raw, expected);
    assert.equal(result.demand.headroom, headroom);
    assert.equal(result.demand.escalated, true);
    state = result.state;
    incumbent = result.move.route;
    const stale = run({ config: cfg, state, incumbent, facts: f });
    assert.equal(stale.demand.escalated, false);
    assert.equal(stale.demand.raw, expected);
  }
  assert.deepEqual(incumbent, route('b'));
  assert.equal(state.routeCause, 'escalation');
  assert.equal(state.routedDemand, 1);
});

test('max demand failure takes strongest declared eligible pair, not cheapest adequate or unknown', () => {
  const cfg = config({
    a: model(2.5),
    b: model(3, 10),
    unknown: model(null, 0.01),
    filtered: model(3, 0.001, { imageInput: false }),
  });
  const result = run({
    config: cfg,
    state: initialAutoState({ demand: 3 }),
    facts: facts({ failure: { signature: 'x', index: 4 }, hasImages: true }),
  });
  assert.equal(result.target.route.model, 'b');
  assert.equal(result.move.reason, 'escalation');
  assert.equal(result.move.move, true);
  assert.equal(result.demand.state.routedDemand, 3);
});

test('failure hold precedes classifier votes; reset permits the same occurrence in a new history', () => {
  const cfg = config();
  const initial = initialAutoState({ demand: 1 });
  const f = facts({ failure: { signature: 'x', index: 10 } });
  let d = advanceDemand({ config: cfg, state: initial, facts: f });
  assert.equal(d.raw, 2);
  for (let turn = 0; turn < cfg.policy.escalationHoldTurns; turn += 1) {
    d = advanceDemand({ config: cfg, state: d.state, facts: f, advice: advice('micro', { micro: 1 }) });
    assert.equal(d.reason, 'hold');
    assert.equal(d.raw, 2);
  }
  const reset = advanceDemand({ config: cfg, state: initialAutoState({ demand: 1 }), facts: f });
  assert.equal(reset.escalated, true);
});

test('balanced builtin targets follow seeded base routes without inferring other efforts', () => {
  const cfg = loadConfig({});
  const candidates = assessCandidates({ config: cfg, incumbent: route('sonnet', 'low'), facts: facts(), now: T0 });
  const candidate = (model, effort) => candidates.find((c) => c.route.model === model && c.route.effort === effort);
  assert.equal(candidate('haiku', 'low').capability, null);
  assert.equal(candidate('opus', 'low').capability, null);
  assert.deepEqual(candidate('haiku', 'medium').estimate, candidate('haiku', 'high').estimate);
  assert.deepEqual(candidate('opus', 'medium').estimate, candidate('opus', 'high').estimate);
  assert.ok(candidate('haiku', 'medium').estimate.maxUsd < candidate('opus', 'medium').estimate.maxUsd);
  for (const [demand, expected] of [
    [0, route('haiku', 'medium')],
    [1, route('haiku', 'high')],
    [2, route('opus', 'medium')],
    [3, route('opus', 'high')],
  ]) {
    const target = selectTarget({ candidates, demand });
    assert.equal(target.outcome, 'meets-demand');
    assert.deepEqual(target.route, expected);
    assert.equal(target.capability, demand);
  }
  assert.deepEqual(selectTarget({ candidates, demand: 3, mode: 'quality' }).route, route('opus', 'xhigh'));
});

test('target outcome precedence and unknowns, including level zero and empty maps', () => {
  for (const [name, models, demand, expected, outcome, cap] of [
    ['declared below beats cheap unknown', { a: model(null, 0.01), b: model(1) }, 3, 'b', 'declared-below-demand', 1],
    [
      'highest below then cheapest',
      { a: model(1), b: model(2, 3), c: model(2, 2) },
      3,
      'c',
      'declared-below-demand',
      2,
    ],
    ['unknown only', { a: model(null, 3), b: model(null, 1) }, 2, 'b', 'unknown-only', null],
    ['empty map unknown', { a: model(1, 3, { capability: {} }), b: model(null, 1) }, 0, 'b', 'unknown-only', null],
    ['zero is known', { a: model(null, 0.01), b: model(0) }, 0, 'b', 'meets-demand', 0],
    ['adequate cheapest not strongest', { a: model(3, 4), b: model(2, 1) }, 2, 'b', 'meets-demand', 2],
    [
      'lower sufficient capability breaks equal estimate',
      { a: model(1), c: model(3), b: model(2) },
      2,
      'b',
      'meets-demand',
      2,
    ],
    ['config order last tie', { a: model(1), b: model(2), c: model(2) }, 2, 'b', 'meets-demand', 2],
  ]) {
    const { target } = targetFor(config(models), demand);
    assert.deepEqual([target.route.model, target.outcome, target.capability], [expected, outcome, cap], name);
    assert.doesNotMatch(String(target.reason), /^escalation/, name);
  }
});

test('quality at high selects eligible level 3, not unknown; margins clamp at boundaries', () => {
  for (const mode of ['cost', 'balanced', 'quality']) {
    for (const demand of [0, 0.5, 2.5, 3]) {
      const { target } = targetFor(config({ a: model(null, 0.01), b: model(3) }), demand, mode);
      const margin = { cost: -0.5, balanced: 0, quality: 0.5 }[mode];
      assert.equal(target.requirement, Math.max(0, Math.min(3, demand + margin)));
      assert.equal(target.route.model, 'b');
    }
  }
});

test('equal estimates retain the incumbent in all modes inside the preferred pool', () => {
  for (const mode of ['cost', 'balanced', 'quality']) {
    for (const incumbent of ['a', 'b']) {
      const { target } = targetFor(config({ a: model(2.5), b: model(3) }), 1.5, mode, { incumbent: route(incumbent) });
      assert.equal(target.route.model, incumbent, mode);
    }
  }
});

test('equal estimated same-model efforts prefer least sufficient unless the incumbent qualifies', () => {
  const cfg = config({
    a: model(1),
    shared: model(null, 1, { efforts: ['high', 'medium'], capability: { medium: 2, high: 3 } }),
  });
  const f = facts({ lastRequest: { tokens: 1000, outputTokens: 1200 } });
  for (const [incumbent, mode, expected] of [
    [route('a'), 'balanced', 'medium'],
    [route('shared', 'high'), 'balanced', 'high'],
    [route('a'), 'quality', 'high'],
  ]) {
    const candidates = assessCandidates({ config: cfg, incumbent, facts: f, now: T0 });
    const efforts = candidates.filter((candidate) => candidate.route.model === 'shared');
    assert.deepEqual(efforts[0].estimate, efforts[1].estimate);
    assert.equal(selectTarget({ candidates, demand: 2, mode }).route.effort, expected);
  }
  const candidates = assessCandidates({ config: cfg, incumbent: route('a'), facts: f, now: T0 }).filter(
    (candidate) => candidate.route.model === 'shared',
  );
  assert.equal(selectTarget({ candidates, demand: 2 }).route.effort, 'medium');
});

test('escalation ties prefer the least sufficient strictly stronger effort', () => {
  const cfg = config({
    shared: model(null, 1, { efforts: ['low', 'high', 'medium'], capability: { low: 1, medium: 2, high: 3 } }),
  });
  const candidates = assessCandidates({ config: cfg, incumbent: route('shared', 'low'), facts: facts(), now: T0 });
  const target = selectTarget({ candidates, demand: 2, escalation: true });
  assert.deepEqual([target.route.effort, target.capability, target.reason], ['medium', 2, 'escalation']);
});

test('mode capability monotonicity over differing prices, sparse capabilities, unknowns and incumbent ties', () => {
  const caps = [null, 0, 0.5, 1, 1.5, 2, 2.5, 3];
  for (const a of caps)
    for (const b of caps)
      for (const c of caps) {
        for (const prices of [
          [1, 2, 3],
          [3, 1, 2],
          [2, 3, 1],
          [1, 1, 1],
        ]) {
          for (let incumbent = 0; incumbent < 3; incumbent += 1) {
            const candidates = [a, b, c].map((capability, i) => ({
              route: route(String(i)),
              capability,
              eligible: true,
              selectable: true,
              incumbent: i === incumbent,
              estimate: { minUsd: prices[i], maxUsd: prices[i] },
            }));
            for (let demand = 0; demand <= 3; demand += 0.5) {
              const low = selectTarget({ candidates, demand, mode: 'cost' });
              const high = selectTarget({ candidates, demand, mode: 'quality' });
              assert.ok(
                low.capability === null || high.capability >= low.capability,
                JSON.stringify({ a, b, c, prices, incumbent, demand, low, high }),
              );
            }
          }
        }
      }
});

test('all candidate-local constraints precede fallback, including invalid incumbent and no-route', () => {
  for (const [name, mutate, extraFacts, options, reason] of [
    ['context', {}, { contextTokens: 80_001 }, {}, 'context-full'],
    ['images', { imageInput: false }, { hasImages: true }, {}, 'images'],
    ['availability', {}, {}, { availableModels: [] }, 'unavailable'],
    ['known failure', {}, { ineligible: ['a', 'b'] }, {}, 'unavailable'],
    ['cash', { billing: 'credits', input: 3000 }, {}, {}, 'cash-cap'],
  ]) {
    const cfg = config({ a: model(null, 1, mutate), b: model(3, 2, mutate) });
    const result = run({ config: cfg, state: initialAutoState({ demand: 3 }), facts: facts(extraFacts), ...options });
    assert.equal(result.target.outcome, 'no-route', name);
    assert.equal(result.target.route, null, name);
    assert.equal(result.move.route, null, name);
    assert.ok(
      result.candidates.every((c) => !c.eligible && c.reasons.includes(reason)),
      name,
    );
  }
});

test('filtered declared candidates cannot reappear before unknown-only fallback', () => {
  for (const [extra, f, opts] of [
    [{ imageInput: false }, { hasImages: true }, {}],
    [{ contextWindow: 100 }, {}, {}],
    [{}, { ineligible: ['a'] }, {}],
    [{}, {}, { availableModels: ['b'] }],
    [{ billing: 'credits', input: 3000 }, {}, {}],
  ]) {
    const { target, candidates } = targetFor(config({ a: model(3, 1, extra), b: model(null, 2) }), 3, 'quality', {
      facts: facts(f),
      ...opts,
    });
    assert.equal(candidates[0].eligible, false);
    assert.equal(target.outcome, 'unknown-only');
    assert.equal(target.route.model, 'b');
  }
});

test('context margin and unknown smaller-window guard, for each candidate rather than tier winner', () => {
  const cfg = config({ a: model(1), b: model(3, 0.5, { contextWindow: 200_000 }) });
  assert.equal(targetFor(cfg, 3, 'balanced', { facts: facts({ contextTokens: 80_000 }) }).candidates[0].eligible, true);
  assert.equal(
    targetFor(cfg, 3, 'balanced', { facts: facts({ contextTokens: 80_001 }) }).candidates[0].eligible,
    false,
  );
  for (const extra of [{ contextKnown: false }, { facts: facts({ historyMeasured: false }) }]) {
    const { candidates } = targetFor(cfg, 1, 'balanced', { incumbent: route('b'), ...extra });
    assert.equal(candidates[0].eligible, false);
    assert.ok(candidates[0].reasons.includes('context-unknown'));
    assert.equal(candidates[1].eligible, true);
  }
});

test('cold-write cap boundary, warm explicit or automatic cache exception, and disabled semantics', () => {
  const base = config();
  for (const mode of ['explicit', 'automatic', 'disabled']) {
    const cfg = config({ a: model(3, 1, { billing: 'credits' }) }, { cache: { ...base.cache, mode } });
    const cold = costs.coldWriteUsd(cfg, 'a', 1000, T0);
    for (const [cap, expected] of [
      [cold, true],
      [cold - 1e-9, false],
      [cold + 1e-9, true],
    ]) {
      cfg.policy = { ...cfg.policy, cashCapUsd: cap };
      const { candidates } = targetFor(cfg, 3);
      assert.equal(candidates[0].eligible, expected, `${mode} ${cap}`);
    }
    cfg.policy.cashCapUsd = 0;
    const { candidates } = targetFor(cfg, 3, 'balanced', {
      facts: facts({ models: { a: { prefixTokens: 1000, lastAt: T0 } } }),
    });
    assert.equal(candidates[0].eligible, mode !== 'disabled', mode);
  }
});

test('the cash cap counts what a ping did not renew, once the first lifetime is over', () => {
  const cfg = config({ a: model(3, 10, { billing: 'credits' }) }, { cache: { ...config().cache, mode: 'explicit' } });
  cfg.policy = { ...cfg.policy, cashCapUsd: 0.005 };
  const eligible = (entry) => {
    const models = { a: { lastAt: T0, prefixTokens: 600, ...entry } };
    return targetFor(cfg, 3, 'balanced', { facts: facts({ models }) }).candidates[0].eligible;
  };
  assert.equal(eligible({}), true);
  assert.equal(eligible({ restAt: T0 }), true);
  assert.equal(eligible({ restAt: T0 - 300_000 }), false);
  assert.equal(eligible({ restAt: T0 - 300_000, prefixTokens: 900 }), true);
});

test('all efforts are candidates; no universal curve; native null and numeric efforts remain unknown', () => {
  const cfg = config({
    a: model(null, 1, { efforts: ['low', 'high'], capability: { low: 2.5 } }),
    b: model(0, 2),
  });
  const { candidates, target } = targetFor(cfg, 3);
  assert.deepEqual(
    candidates.slice(0, 3).map((c) => [c.route.effort, c.capability]),
    [
      ['low', 2.5],
      ['high', null],
      [null, 0],
    ],
  );
  assert.equal(target.route.effort, 'low');
  for (const effort of [null, 1024]) {
    const result = run({ config: cfg, incumbent: route('a', effort), facts: facts({ effort }) });
    const current = result.candidates.find((c) => c.incumbent);
    assert.equal(current.eligible, true);
    assert.equal(current.capability, null);
  }
  const resolved = run({ config: cfg, incumbent: route('a'), facts: facts({ effort: 'low' }) });
  assert.equal(resolved.candidates.find((c) => c.incumbent).capability, 2.5);
  const invalid = run({ config: cfg, incumbent: route('a', 'max') });
  assert.equal(invalid.candidates.find((c) => c.incumbent).eligible, false);
  assert.equal(invalid.move.reason, 'forced');
});

test('missing catalog incumbent is invalid and cannot defeat an eligible fallback', () => {
  const result = run({ incumbent: route('removed') });
  assert.equal(result.candidates.find((c) => c.incumbent).eligible, false);
  assert.equal(result.move.reason, 'forced');
  assert.equal(result.state.routeCause, 'forced');
});

test('each move case uses only its defined evidence, with no second demand vote', () => {
  for (const [name, input, expected] of [
    ['forced without advice', { f: facts({ ineligible: ['a'], downAllowed: false }), a: null }, ['forced', true]],
    [
      'escalation without advice/dwell',
      { escalated: true, f: facts({ downAllowed: false }), a: null },
      ['escalation', true],
    ],
    [
      'upgrade uses mass above ROUTED demand',
      { a: advice('medium', { low: 0.1, medium: 0.8, high: 0.1 }) },
      ['upgrade', true],
    ],
    ['upgrade insufficient mass', { a: advice('high', { low: 0.9, high: 0.1 }) }, ['upgrade-pending', false]],
    [
      'downgrade uses mass AT OR BELOW demand',
      { raw: 1, routed: 3, current: 'c', target: 'a', a: advice('low', { low: 0.1, high: 0.9 }) },
      ['downgrade-pending', false],
    ],
    [
      'downgrade does not need more votes',
      { raw: 1, routed: 3, current: 'c', target: 'a', a: advice('low', { micro: 0.1, low: 0.9 }) },
      ['downgrade', true],
    ],
    [
      'downgrade same-task checkpoint',
      {
        raw: 1,
        routed: 3,
        current: 'c',
        target: 'a',
        a: advice('low', { low: 1 }, { continuation: 1 }),
        f: facts({ downAllowed: false }),
      },
      ['downgrade-held', false],
    ],
    [
      'mode explicit mass1',
      { raw: 1, routed: 1, changeCause: 'mode', a: null, f: facts({ downAllowed: false }) },
      ['explicit-up', true],
    ],
    ['catalog explicit mass1', { raw: 1, routed: 1, changeCause: 'catalog', a: null }, ['explicit-up', true]],
    [
      'no same-demand stronger implicit move',
      { raw: 1, routed: 1, a: advice('high', { high: 1 }) },
      ['no-evidence', false],
    ],
    ['same-demand cheaper economics', { raw: 2, routed: 2, current: 'b', target: 'a', a: null }, ['cheaper', true]],
    [
      'same-demand cheaper same-task checkpoint',
      {
        raw: 2,
        routed: 2,
        current: 'b',
        target: 'a',
        a: advice('medium', { medium: 1 }, { continuation: 1 }),
        f: facts({ downAllowed: false }),
      },
      ['downgrade-held', false],
    ],
  ]) {
    const result = moveFor(input);
    assert.deepEqual([result.reason, result.move], expected, name);
    if (result.move) assert.equal(result.state.routedDemand, input.level ?? input.raw ?? 2, name);
  }
});

test('route-to-route tax uses existing formulas for upgrade bar and downgrade support bar', () => {
  const base = config();
  const cfg = config(
    { a: model(1, 1, { contextWindow: 1_000_000 }), b: model(2, 10, { contextWindow: 1_000_000 }) },
    { cache: { ...base.cache, mode: 'explicit' } },
  );
  const f = facts({ contextTokens: 100_000, lastRequest: { tokens: 100_000, outputTokens: 0 } });
  const result = moveFor({ cfg, f });
  const tax = Math.max(0, costs.switchingTaxUsd(cfg, route('b'), route('a'), f, T0));
  assert.equal(result.evidence.taxUsd, tax);
  assert.equal(
    result.evidence.threshold,
    cfg.policy.upgradeBase + (cfg.policy.upgradeSlope * tax) / (tax + cfg.policy.upgradePivotUsd),
  );
  const down = moveFor({ cfg, f, raw: 1, routed: 2, current: 'b', target: 'a', a: advice('low', { low: 1 }) });
  const downTax = costs.downgradeTaxUsd(cfg, route('a'), route('b'), f, T0, cfg.policy.downgradeHorizonTurns);
  assert.equal(down.evidence.taxUsd, downTax);
  assert.equal(
    down.evidence.threshold,
    cfg.policy.downgradeMass + (cfg.policy.downgradeSlope * downTax) / (downTax + cfg.policy.downgradePivotUsd),
  );
});

test('equal-demand cheaper move must pay back; no guaranteed automatic cache savings invented', () => {
  const base = config();
  for (const mode of ['explicit', 'automatic']) {
    const cfg = config({ a: model(1), b: model(2, 2) }, { cache: { ...base.cache, mode } });
    const f = facts({ models: { b: { prefixTokens: 500, lastAt: T0 } } });
    const result = moveFor({ cfg, raw: 2, routed: 2, current: 'b', target: 'a', f });
    const tax = costs.downgradeTaxUsd(cfg, route('a'), route('b'), f, T0, cfg.policy.downgradeHorizonTurns);
    assert.equal(result.move, tax <= 0);
    assert.equal(result.evidence.taxUsd, tax);
  }
});

test('pending upgrade survives turns against routed demand, never relabeled by mode/catalog', () => {
  const cfg = config();
  const weak = advice('medium', { medium: 0.74, low: 0.26 });
  let state = initialAutoState({ demand: 2, routedDemand: 1, cause: 'forced' });
  for (const changeCause of [null, 'mode', 'catalog', null]) {
    const result = run({ config: cfg, state, advice: weak, changeCause });
    assert.equal(result.move.reason, 'upgrade-pending');
    assert.equal(result.move.evidence.mass, 0.74);
    assert.equal(result.state.routedDemand, 1);
    assert.equal(result.state.routeCause, 'forced');
    state = result.state;
  }
  const accepted = run({ config: cfg, state, advice: advice('medium', { medium: 1 }) });
  assert.equal(accepted.move.reason, 'upgrade');
  assert.equal(accepted.state.routedDemand, 2);
  assert.equal(accepted.state.routeCause, 'classifier');
  assert.equal(accepted.demand.state.routedDemand, 1);
});

test('pending downgrade retries support and checkpoint until it executes', () => {
  let state = initialAutoState({ demand: 1, routedDemand: 3 });
  for (const downAllowed of [false, false, true]) {
    const result = run({
      state,
      incumbent: route('c'),
      advice: advice('low', { low: 1 }, { continuation: 1 }),
      facts: facts({ downAllowed }),
      changeCause: 'catalog',
    });
    assert.equal(result.move.reason, downAllowed ? 'downgrade' : 'downgrade-held');
    assert.equal(result.state.routedDemand, downAllowed ? 1 : 3);
    state = result.state;
  }
});

test('same-route accepts zero, rising and falling effective demand without changing move history', () => {
  const cfg = config({ a: model(3) });
  const { candidates, target } = targetFor(cfg, 0);
  for (const [routedDemand, level] of [
    [1, 0],
    [0, 1],
    [3, 1],
    [2, 1.5],
  ]) {
    for (const incumbentOrigin of [null, 'external-fallback']) {
      const state = {
        ...initialAutoState({ demand: Math.ceil(level), routedDemand, cause: 'catalog' }),
        turn: 5,
        holdUntilTurn: 8,
        votes: [0, 1],
        escalatedSignature: 'failure',
        escalatedIndex: 3,
      };
      const before = structuredClone(state);
      const result = decideMove({
        config: cfg,
        state,
        demandResult: { level },
        candidates,
        target,
        facts: facts({ downAllowed: false, dwellAllowed: false }),
        now: T0,
        incumbentOrigin,
      });
      assert.equal(result.move, false);
      assert.equal(result.reason, 'same-route');
      assert.deepEqual(result.route, route('a'));
      assert.equal(result.evidence, null);
      assert.deepEqual(result.state, { ...before, routedDemand: level });
      assert.deepEqual(state, before);
    }
  }
});

test('a running route rated too low for an accepted demand moves up on the votes of an ordinary upgrade', async () => {
  const by = (code, docs) => ({ capability: { default: { code, docs } } });
  const cfg = config(
    { a: model(null, 1, by(3, 2)), b: model(3, 2, { contextWindow: 1_000_000 }), c: model(null, 1, by(1, 3)) },
    { routingEngine: 'auto', activityRouting: 'on' },
  );
  const answer = (activity, { level = 'high', p = 0.99, ...extra } = {}) => ({
    activity,
    advice: {
      ...advice(level, { medium: 1 - p, [level]: p }),
      ...(activity ? { activity: { choice: activity, probabilities: { [activity]: 1 } } } : {}),
    },
    ...extra,
  });
  const docs = answer('docs');
  await eachRow(
    [
      { name: 'two hard answers', turns: [docs, docs], moved: 1 },
      { name: 'one hard answer', turns: [docs, { activity: 'docs', advice: null }], moved: -1 },
      { name: 'an easier answer', turns: [docs, answer('docs', { level: 'medium' })], moved: -1 },
      { name: 'the same work', turns: [answer('code'), answer('code')], moved: -1 },
      { name: 'tool steps', turns: [docs, docs].map((t) => ({ ...t, continuation: true })), moved: -1 },
      { name: 'an expensive switch', turns: [0.85, 0.85].map((p) => answer('docs', { p })), price: 400, moved: -1 },
      { name: 'the route the first turn moved to', from: 'c', turns: [docs, docs], moved: 1 },
      {
        name: 'a route picked with the cost margin',
        mode: 'cost',
        level: 'medium',
        ratings: by(1.5, 1),
        turns: [answer('docs', { level: 'medium' }), answer('docs', { level: 'medium' })],
        moved: 1,
      },
    ],
    ({ name }) => name,
    ({ turns, moved, price = 2, from = 'a', mode = 'balanced', level = 'high', ratings = by(3, 2) }) => {
      for (const autoPolicy of ['classic', 'episode']) {
        const { a, b, c } = cfg.models;
        const models = {
          a: { ...a, ...ratings },
          b: { ...b, input: price, cacheRead: price / 10, output: price * 2 },
          ...(from === 'c' ? { c } : {}),
        };
        const step = (turn) =>
          run({
            mode,
            config: { ...cfg, models, autoPolicy },
            ...turn,
            facts: facts({ contextTokens: 80_000, ...turn.facts }),
          });
        const demand = TIERS.indexOf(level);
        const state = initialAutoState(from === 'a' ? { demand } : { demand: 1 });
        const first = step({ ...answer('code', { level }), state, incumbent: route(from) });
        assert.deepEqual(first.move.route, route('a'));
        let last = { ...first.state, votes: [] };
        const at = turns.findIndex((turn) => {
          const result = step({ ...turn, state: last });
          last = result.state;
          return result.move.move;
        });
        assert.equal(at, moved, autoPolicy);
      }
    },
  );
});

test('no-route, exhausted escalation and blocked moves never adopt pending demand', () => {
  const cfg = config();
  const state = { ...initialAutoState({ demand: 2, routedDemand: 0 }), holdUntilTurn: 9 };
  const { candidates, target } = targetFor(cfg, 2);
  for (const [proposal, expected] of [
    [{ ...target, route: null }, 'no-route'],
    [{ ...target, route: route('a'), reason: 'escalation-exhausted' }, 'escalation-exhausted'],
    [target, 'upgrade-pending'],
  ]) {
    const result = decideMove({
      config: cfg,
      state,
      demandResult: { level: 2 },
      candidates,
      target: proposal,
      facts: facts(),
      now: T0,
    });
    assert.equal(result.reason, expected);
    assert.equal(result.move, false);
    assert.strictEqual(result.state, state);
  }
});

test('same-route pin leaves the entire original state unchanged', () => {
  const state = {
    ...initialAutoState({ demand: 2, routedDemand: 3, cause: 'catalog' }),
    votes: [1, 2],
    holdUntilTurn: 8,
  };
  const before = structuredClone(state);
  const result = run({ state, config: config({ a: model(3) }), pin: 'micro' });
  assert.equal(result.move.reason, 'pinned');
  assert.equal(result.move.move, false);
  assert.strictEqual(result.state, state);
  assert.deepEqual(result.state, before);
});

test('estimates use input/cache state plus last output, long-context and offpeak math', () => {
  const base = config();
  for (const mode of ['explicit', 'automatic', 'disabled']) {
    const cfg = config(
      {
        a: model(2, 2, {
          longContext: { above: 1000, multiplier: 2 },
          offPeak: { multiplier: 0.5, peakDays: [1], peakHoursUtc: [[0, 1]] },
        }),
      },
      { cache: { ...base.cache, mode } },
    );
    const f = facts({
      contextTokens: 2000,
      lastRequest: { tokens: 1000, outputTokens: 500 },
      models: { a: { prefixTokens: 1000, lastAt: T0 } },
    });
    const { candidates } = targetFor(cfg, 2, 'balanced', { facts: f });
    const input = costs.inputBounds(cfg, route('a'), 2000, f, T0);
    const output = (costs.ratesAt(cfg.models.a, 2000, T0).output * 500) / 1e6;
    assert.deepEqual(candidates[0].estimate, { minUsd: input.min + output, maxUsd: input.max + output });
  }
});

test('native numeric incumbent uses its real effort cache, not a clamped capability or cache', () => {
  const base = config();
  const cfg = config(
    { a: model(null, 1, { efforts: ['low', 'high'] }) },
    { cache: { ...base.cache, mode: 'explicit' } },
  );
  const f = facts({ effort: 1024, models: { 'a@1024': { prefixTokens: 1000, lastAt: T0 } } });
  const { candidates } = targetFor(cfg, 2, 'balanced', { incumbent: route('a', 1024), facts: f });
  const current = candidates.find((c) => c.incumbent);
  assert.equal(current.eligible, true);
  assert.equal(current.capability, null);
  assert.equal(current.cache, 'fresh');
  assert.equal(candidates[0].cache, 'unknown');
});

test('range boundaries reject invalid demand and treat malformed declarations as unknown', () => {
  for (const demand of [-1, 3.5, NaN, Infinity, '2', 0.25]) {
    assert.throws(() => selectTarget({ candidates: [], demand }), RangeError);
    assert.throws(() => initialAutoState({ demand }), RangeError);
  }
  for (const capability of [-0.5, 3.5, NaN, Infinity, '2', 0.25]) {
    const { target } = targetFor(config({ a: model(capability) }), 2);
    assert.equal(target.capability, null);
    assert.equal(target.outcome, 'unknown-only');
  }
  assert.throws(() => selectTarget({ candidates: [], demand: 1, mode: 'invalid' }), RangeError);
  assert.equal(run({ config: config(undefined, { baselineTier: 'micro' }), state: undefined }).demand.raw, 0);
});

test('demand pins are tier labels or integer raw demand and do not accumulate ops discounts', () => {
  for (const [i, tier] of TIERS.entries()) {
    for (const pin of [i, tier]) {
      const d = run({ pin, boundedExecute: true, facts: facts({ failure: { signature: 'x', index: 1 } }) }).demand;
      assert.equal(d.raw, i);
      assert.equal(d.level, i);
      assert.equal(d.reason, 'pinned');
      assert.equal(d.escalated, false);
    }
  }
  for (const pin of [-1, 4, 1.5, 'unknown']) assert.throws(() => run({ pin }), RangeError);
});

test('escalation searches stronger requests NOW, never a cheaper weaker adequate candidate', () => {
  for (const [incumbentCap, raw, models, expected, outcome, reason] of [
    [
      2.5,
      0,
      { weaker: model(2, 0.1), stronger: model(3, 10), unknown: model(null, 0.01) },
      'stronger',
      'meets-demand',
      'escalation',
    ],
    [2, 3, { stronger: model(2.5, 10), unknown: model(null, 0.01) }, 'stronger', 'declared-below-demand', 'escalation'],
    [1, 1, { adequate: model(2, 1), highest: model(3, 10) }, 'adequate', 'meets-demand', 'escalation'],
    [
      1,
      2,
      { first: model(2.5, 5), highest: model(2.5, 2), unknown: model(null, 0.01) },
      'highest',
      'declared-below-demand',
      'escalation',
    ],
    [2.5, 0, { weaker: model(2, 0.01), unknown: model(null, 10) }, 'unknown', 'unknown-only', 'escalation-unknown'],
    [
      null,
      1,
      { below: model(1.5, 0.01), adequate: model(2, 10), unknown: model(null, 0.001) },
      'adequate',
      'meets-demand',
      'escalation',
    ],
    [null, 1, { below: model(1.5, 0.01), unknown: model(null, 10) }, 'unknown', 'unknown-only', 'escalation-unknown'],
  ]) {
    const result = run({
      config: config({ a: model(incumbentCap), ...models }),
      state: initialAutoState({ demand: raw }),
      facts: facts({ failure: { signature: 'failed', index: 10 }, downAllowed: false }),
    });
    assert.deepEqual(
      [result.target.route.model, result.target.outcome, result.move.reason],
      [expected, outcome, reason],
    );
    assert.equal(result.move.move, true);
    assert.equal(result.state.routeCause, 'escalation');
    assert.equal(result.state.routedDemand, Math.min(raw + 1, 3));
  }
});

for (const [name, strength, effort, expected] of [
  ['a weaker model is not tried, even at a higher effort', 1, 'xhigh', 'escalation-exhausted'],
  ['an equal model is not tried at a lower effort', 2, 'low', 'escalation-exhausted'],
  ['an equal model is tried at a higher effort', 2, 'xhigh', 'escalation-unknown'],
  ['a stronger model is not tried at a lower effort', 3, 'low', 'escalation-exhausted'],
  ['a stronger model is tried at the same effort', 3, 'high', 'escalation-unknown'],
  ['a stronger model is tried at a higher effort', 3, 'xhigh', 'escalation-unknown'],
  ['a model without a strength is not tried at a lower effort', undefined, 'low', 'escalation-exhausted'],
  ['a model without a strength is tried at the same effort', undefined, 'high', 'escalation-unknown'],
])
  test(`escalation past the strongest rating: ${name}`, () => {
    const result = run({
      config: config({
        a: model(3, 10, { strength: 2, efforts: ['high'] }),
        b: model(null, 0.01, { strength, efforts: [effort] }),
      }),
      incumbent: route('a', 'high'),
      state: initialAutoState({ demand: 3 }),
      facts: facts({ effort: 'high', failure: { signature: 'failed', index: 10 } }),
    });
    assert.equal(result.move.reason, expected);
    assert.deepEqual(result.move.route, expected === 'escalation-unknown' ? route('b', effort) : route('a', 'high'));
  });

test('escalation past the strongest rating never takes a lower unrated effort of the same model under another alias', () => {
  const cfg = config({
    a: model(null, 1, { strength: 2, efforts: ['low', 'high'], capability: { high: 3 } }),
    alias: model(null, 0.01, { strength: 4, efforts: ['low'] }),
  });
  cfg.models.alias.id = `${cfg.models.a.id}[1m]`;
  const result = run({
    config: cfg,
    incumbent: route('a', 'high'),
    state: initialAutoState({ demand: 3 }),
    facts: facts({ effort: 'high', failure: { signature: 'failed', index: 10 } }),
  });
  assert.equal(result.move.reason, 'escalation-exhausted');
  assert.deepEqual(result.move.route, route('a', 'high'));
});

test('exhausted escalation retains eligible incumbent and pending headroom, never a known weaker route', () => {
  for (const [incumbentCap, raw] of [
    [2.5, 0],
    [3, 3],
    [null, 1],
  ]) {
    const result = run({
      config: config({ a: model(incumbentCap), below: model(1.5, 0.01) }),
      state: initialAutoState({ demand: raw, routedDemand: raw, cause: 'catalog' }),
      facts: facts({ failure: { signature: 'failed', index: 10 } }),
    });
    assert.equal(result.move.reason, 'escalation-exhausted');
    assert.equal(result.move.move, false);
    assert.deepEqual(result.move.route, route('a'));
    assert.equal(result.target.headroom, true);
    assert.equal(result.demand.headroom, true);
    assert.equal(result.state.headroom, true);
    assert.equal(result.state.routedDemand, raw);
    assert.equal(result.state.routeCause, 'catalog');
  }
});

test('exhausted headroom can take a newly eligible stronger request without new failure or confidence', () => {
  const failed = run({
    config: config({ a: model(2.5), b: model(3) }),
    state: initialAutoState({ demand: 3 }),
    facts: facts({ failure: { signature: 'failed', index: 10 }, ineligible: ['b'] }),
  });
  assert.equal(failed.move.reason, 'escalation-exhausted');
  const retried = run({
    config: config({ a: model(2.5), b: model(3) }),
    state: failed.state,
    facts: facts({ failure: { signature: 'failed', index: 10 }, downAllowed: false }),
  });
  assert.equal(retried.demand.escalated, false);
  assert.equal(retried.move.reason, 'escalation');
  assert.deepEqual(retried.move.route, route('b'));
  assert.equal(retried.state.headroom, false);
});

test('escalation cannot nominate same physical request via another alias or restore filtered stronger models', () => {
  const cfg = config({
    a: model(null),
    alias: model(3, 0.01),
    b: model(3, 10, { imageInput: false }),
    c: model(3, 10, { billing: 'credits', input: 3000 }),
  });
  cfg.models.alias.id = cfg.models.a.id;
  const result = run({
    config: cfg,
    state: initialAutoState({ demand: 1 }),
    facts: facts({ failure: { signature: 'x', index: 1 }, hasImages: true }),
  });
  assert.equal(result.move.reason, 'escalation-exhausted');
  assert.deepEqual(result.move.route, route('a'));
  assert.equal(result.candidates.find((c) => c.route.model === 'b').eligible, false);
  assert.equal(result.candidates.find((c) => c.route.model === 'c').eligible, false);
});

test('failure with invalid incumbent uses forced normal refit, not stronger-only exhaustion', () => {
  const result = run({
    config: config({ a: model(3, 1, { imageInput: false }), b: model(1, 2) }),
    state: initialAutoState({ demand: 2 }),
    facts: facts({ failure: { signature: 'x', index: 1 }, hasImages: true }),
  });
  assert.equal(result.move.reason, 'forced');
  assert.deepEqual(result.move.route, route('b'));
  assert.equal(result.target.outcome, 'declared-below-demand');
});

test('one-turn tier pin ignores modes and ALL move gates without changing any session state', () => {
  const cfg = config({ a: model(1), b: model(2), c: model(2.5, 2) });
  const state = {
    ...initialAutoState({ demand: 3, routedDemand: 3, cause: 'escalation' }),
    turn: 10,
    holdUntilTurn: 100,
    votes: [0, 1],
    escalatedSignature: 'old',
    escalatedIndex: 1,
    headroom: true,
  };
  for (const mode of ['cost', 'balanced', 'quality']) {
    const result = run({
      config: cfg,
      state,
      mode,
      pin: 'medium',
      boundedExecute: true,
      facts: facts({ downAllowed: false, failure: { signature: 'new', index: 2 }, midTurn: true }),
    });
    assert.deepEqual(result.target.route, route('b'));
    assert.equal(result.target.requirement, 2);
    assert.equal(result.move.reason, 'pinned');
    assert.equal(result.move.move, false);
    assert.deepEqual(result.move.route, route('b'));
    assert.strictEqual(result.state, state);
    assert.strictEqual(result.demand.state, state);
    assert.strictEqual(result.move.state, state);
    assert.equal(result.demand.raw, 2);
    assert.equal(result.demand.level, 2);
    const following = run({ config: cfg, state: result.state, incumbent: route('a') });
    assert.equal(following.demand.raw, 3);
    assert.equal(following.demand.reason, 'hold');
  }
});

test('pins never restore filtered candidates, bypass cash cap or hide explicit no-route', () => {
  for (const [f, opts, patch] of [
    [{ hasImages: true }, {}, { imageInput: false }],
    [{ contextTokens: 80_001 }, {}, {}],
    [{}, { availableModels: [] }, {}],
    [{}, {}, { billing: 'credits', input: 3000 }],
  ]) {
    const cfg = config({ a: model(3, 1, patch) });
    const state = initialAutoState({ demand: 1 });
    const result = run({ config: cfg, state, pin: 'high', facts: facts(f), ...opts });
    assert.equal(result.target.outcome, 'no-route');
    assert.equal(result.move.route, null);
    assert.equal(result.move.move, false);
    assert.strictEqual(result.state, state);
  }
  const cfg = config({ a: model(3, 1, { imageInput: false }), b: model(1), unknown: model(null, 0.01) });
  const result = run({ config: cfg, pin: 'high', facts: facts({ hasImages: true }) });
  assert.deepEqual(result.move.route, route('b'));
  assert.equal(result.target.outcome, 'declared-below-demand');
});

test('every incumbent hard-constraint violation forces refit without classifier or dwell evidence', () => {
  for (const [patch, extraFacts, opts] of [
    [{ contextWindow: 100 }, {}, {}],
    [{ imageInput: false }, { hasImages: true }, {}],
    [{}, {}, { availableModels: ['b'] }],
    [{}, { ineligible: ['a'] }, {}],
    [{ billing: 'credits', input: 3000 }, {}, {}],
  ]) {
    const cfg = config({ a: model(3, 1, patch), b: model(1, 2) });
    const result = run({
      config: cfg,
      state: initialAutoState({ demand: 3 }),
      facts: facts({ downAllowed: false, ...extraFacts }),
      ...opts,
    });
    assert.equal(result.move.reason, 'forced');
    assert.deepEqual(result.move.route, route('b'));
    assert.equal(result.state.routeCause, 'forced');
  }
});

test('same canonical request under a different alias never counts as a physical move', () => {
  const cfg = config({ a: model(1, 2), b: model(2, 1) });
  cfg.models.b.id = cfg.models.a.id;
  const result = run({
    config: cfg,
    state: initialAutoState({ demand: 2, routedDemand: 1 }),
    advice: advice('medium', { medium: 1 }),
  });
  assert.deepEqual(result.target.route, route('b'));
  assert.equal(result.move.reason, 'same-route');
  assert.equal(result.state.routedDemand, 2);
  assert.equal(result.move.move, false);
  assert.equal(result.state.routeCause, 'classifier');
});

test('pin ignores preexisting headroom and normal escalation-only selection', () => {
  const state = { ...initialAutoState({ demand: 3, routedDemand: 3 }), headroom: true, demandCause: 'escalation' };
  const cfg = config({ a: model(2.5, 2), b: model(2, 1), c: model(3, 3) });
  const result = run({ config: cfg, state, pin: 'medium' });
  assert.deepEqual(result.target.route, route('b'));
  assert.equal(result.target.reason, null);
  assert.strictEqual(result.state, state);
  assert.equal(result.state.headroom, true);
});

test('headroom exhaustion does not repeatedly move to unknown candidate after it was selected', () => {
  const cfg = config({ a: model(3, 1), unknown: model(null, 2) });
  const prior = { ...initialAutoState({ demand: 3 }), headroom: true, demandCause: 'escalation', holdUntilTurn: 10 };
  const first = run({ config: cfg, state: prior });
  assert.equal(first.move.reason, 'escalation-unknown');
  assert.equal(first.state.headroom, false);
  const second = run({ config: cfg, state: first.state, incumbent: first.move.route });
  assert.notEqual(second.move.reason, 'escalation-unknown');
  assert.notEqual(second.move.reason, 'escalation');
  assert.equal(second.move.move, false);
});

test('native numeric effort remains valid and unknown for models without configured efforts', () => {
  const cfg = config({ a: model(3), b: model(1, 3) });
  const result = run({ config: cfg, incumbent: route('a', 1024), facts: facts({ effort: 1024 }) });
  const incumbent = result.candidates.find((candidate) => candidate.incumbent);
  assert.equal(incumbent.eligible, true);
  assert.equal(incumbent.capability, null);
  const generated = result.candidates.find((candidate) => candidate.selectable);
  assert.equal(incumbent.requestKey, generated.requestKey);
  assert.equal(result.move.reason, 'same-route');
  assert.equal(result.move.move, false);
});

test('unresolved native incumbent wins unknown-only equal estimates in every mode', () => {
  for (const effort of [null, 1024]) {
    const cfg = config({ a: model(null, 1, { efforts: ['low', 'high'] }) });
    for (const mode of ['cost', 'balanced', 'quality']) {
      const result = run({ config: cfg, mode, incumbent: route('a', effort), facts: facts({ effort }) });
      assert.deepEqual(result.target.route, route('a', effort), `${mode} ${effort}`);
      assert.equal(result.target.outcome, 'unknown-only');
      assert.equal(result.move.move, false);
      const declared = config({ a: cfg.models.a, b: model(0, 100) });
      const below = run({ config: declared, mode, incumbent: route('a', effort), facts: facts({ effort }) });
      assert.deepEqual(below.target.route, route('b'));
      assert.equal(below.target.outcome, 'declared-below-demand');
    }
  }
});

test('demand downgrades and cheaper lateral moves need dwell even off the same task', () => {
  for (const path of [
    { raw: 1, routed: 3, current: 'c', target: 'a', a: advice('low', { low: 1 }) },
    { raw: 2, routed: 2, current: 'b', target: 'a', a: null },
  ]) {
    for (const dwellAllowed of [false, undefined, true]) {
      const result = moveFor({ ...path, f: facts({ dwellAllowed, downAllowed: false }) });
      assert.equal(result.move, dwellAllowed === true);
      assert.equal(result.reason, dwellAllowed === true ? (path.routed === 3 ? 'downgrade' : 'cheaper') : 'dwell-held');
    }
    const fresh = moveFor({ ...path, f: facts({ historyMeasured: false, dwellAllowed: true, downAllowed: false }) });
    assert.equal(fresh.move, true);
  }
  for (const input of [
    {},
    { raw: 1, routed: 1, changeCause: 'mode', a: null },
    { escalated: true, a: null },
    { f: facts({ ineligible: ['a'], dwellAllowed: false }), a: null },
  ]) {
    const result = moveFor({ f: facts({ dwellAllowed: false, downAllowed: false }), ...input });
    assert.equal(result.move, true);
  }
});

// A held model is a candidate-local hard constraint: never a
// target, in any mode, and a held incumbent forces the move like any other invalid incumbent.
test('a held model is ineligible with reason held-out, the incumbent included', () => {
  const { candidates } = targetFor(config(), 2, 'balanced', { held: ['b'] });
  const held = candidates.find((c) => c.route.model === 'b');
  assert.equal(held?.eligible, false);
  assert.ok(held?.reasons.includes('held-out'));
  assert.ok(candidates.filter((c) => c.route.model !== 'b').every((c) => !c.reasons.includes('held-out')));
});

test('a held incumbent forces the move to the best eligible candidate', () => {
  for (const [held, expected] of [
    [['a'], 'b'],
    [['a', 'b'], 'c'],
  ]) {
    const result = run({ held });
    assert.equal(result.move.move, true);
    assert.equal(result.move.reason, 'forced');
    assert.equal(result.move.route?.model, expected);
  }
});

test('a pin falls to the next eligible candidate when the best is held', () => {
  const result = run({ pin: 'high', held: ['c'] });
  assert.equal(result.move.move, false);
  assert.equal(result.move.reason, 'pinned');
  assert.equal(result.move.route.model, 'b');
});

test('every candidate held gives no route, and the native request takes the turn', () => {
  const result = run({ held: ['a', 'b', 'c'] });
  assert.equal(result.target.outcome, 'no-route');
  assert.equal(result.move.route, null);
  assert.equal(result.move.reason, 'no-route');
});
test('one activity chooses the capability column for the whole decision', () => {
  const cfg = config({
    a: model(1, 1),
    b: model(null, 2, { efforts: ['high'], capability: { high: { code: 2.5, docs: 0.5 } } }),
  });
  const choose = (activity) => {
    const candidates = assessCandidates({ config: cfg, incumbent: route('a'), facts: facts(), now: T0, activity });
    return { candidates, target: selectTarget({ candidates, demand: 2 }) };
  };
  const capability = (result) => result.candidates.find((candidate) => candidate.route.model === 'b').capability;

  const code = choose('code');
  assert.equal(capability(code), 2.5);
  assert.equal(code.target.route.model, 'b');
  assert.equal(code.target.outcome, 'meets-demand');

  const docs = choose('docs');
  assert.equal(capability(docs), 0.5);
  assert.equal(docs.target.route.model, 'a');
  assert.equal(docs.target.outcome, 'declared-below-demand');

  const none = choose(null);
  assert.equal(capability(none), null);
  assert.equal(none.target.route.model, 'a');
  assert.equal(none.target.outcome, 'declared-below-demand');
});

test('the initial state reads the decision activity column', () => {
  const cfg = config({ a: model(null, 1, { efforts: ['high'], capability: { high: { default: 0.5, code: 3 } } }) });
  const state = initialIncumbentState({ config: cfg, incumbent: route('a', 'high'), facts: facts(), activity: 'code' });
  assert.equal(state.routedDemand, 3);
});

test('a numeric capability is one value for every activity', () => {
  const cfg = config({ a: model(1, 1), b: model(2, 2) });
  for (const activity of ['code', 'docs', null]) {
    const candidates = assessCandidates({
      config: cfg,
      incumbent: route('a'),
      facts: facts(),
      now: T0,
      activity,
    });
    assert.equal(candidates.find((candidate) => candidate.route.model === 'b').capability, 2);
  }
});

const scaled = (input, outputScale, extra = {}) =>
  model(null, input, {
    efforts: ['low', 'max'],
    capability: { low: 2, max: 2 },
    contextWindow: 1_000_000,
    ...(outputScale ? { outputScale } : {}),
    ...extra,
  });
const replied = ({ model, effort }, extra = {}) =>
  facts({ lastRequest: { model, effort, tokens: 1000, outputTokens: 100_000 }, ...extra });
// `reply` names the route that produced the last reply: the incumbent's, unless a case says otherwise.
const upperBounds = (cfg, incumbent, reply = incumbent) =>
  Object.fromEntries(
    assessCandidates({ config: cfg, incumbent, facts: replied(reply), now: T0 })
      .filter((c) => c.selectable)
      .map((c) => [`${c.route.model}@${c.route.effort}`, Number(c.estimate.maxUsd.toFixed(6))]),
  );

test('output scales move the winner from a cheap model at max effort to a pricier model at low effort', () => {
  const pick = (a, b) => {
    const cfg = config({ a: scaled(1, a, { capability: { low: 1, max: 2 } }), b: scaled(2, b) });
    const incumbent = route('a', 'max');
    const candidates = assessCandidates({ config: cfg, incumbent, facts: replied(incumbent), now: T0 });
    return selectTarget({ candidates, demand: 2 }).route;
  };
  assert.deepEqual(pick(null, null), route('a', 'max'));
  assert.deepEqual(pick({ low: 4, max: 20 }, { low: 1, max: 8 }), route('b', 'low'));
});

test('the output estimate scales by the candidate volume over the last reply’s volume, input unchanged', () => {
  // The next context is 101k tokens: $0.101 on a, $0.303 on b. The last reply's output is $0.2 on a, $0.6 on b.
  const cfg = config({ a: scaled(1, { low: 1, max: 4 }), b: scaled(3, { low: 0.5 }) });
  assert.deepEqual(upperBounds(cfg, route('a', 'max')), {
    'a@low': 0.151,
    'a@max': 0.301,
    'b@low': 0.378,
    'b@max': 0.903,
  });
});

test('an output estimate stays unscaled unless both the candidate and the last reply’s volume are known', () => {
  const plain = config({ a: scaled(1), b: scaled(3) });
  const scales = config({ a: scaled(1, { low: 1, max: 4 }), b: scaled(3, { low: 0.5 }) });
  const noMaxScale = config({ a: scaled(1, { low: 1 }), b: scaled(3, { low: 0.5, max: 2 }) });
  const incumbent = route('a', 'low');
  for (const [name, cfg, reply] of [
    ['reply effort without a scale', noMaxScale, route('a', 'max')],
    ['reply with the session effort unknown', scales, route('a', null)],
    ['reply with a numeric effort', scales, route('a', 4000)],
    ['reply from a loop saved without its effort', scales, route('a', undefined)],
    ['reply naming no configured model', scales, route('gone', 'max')],
    ['reply naming no model', scales, route(undefined, 'max')],
  ]) {
    assert.deepEqual(upperBounds(cfg, incumbent, reply), upperBounds(plain, incumbent, reply), name);
  }
  const reply = route('a', 'max');
  assert.equal(upperBounds(scales, incumbent, reply)['b@max'], upperBounds(plain, incumbent, reply)['b@max']);
});

test('after a one-turn pin the reply’s volume comes from the pinned route, not the restored incumbent', () => {
  const cfg = config({ a: scaled(1, { low: 1, max: 4 }), b: scaled(3, { low: 0.5 }) });
  const pinned = route('a', 'max');
  for (const restored of [route('a', 'low'), route('b', 'low'), route('gone', 'max')])
    assert.deepEqual(
      upperBounds(cfg, restored, pinned),
      { 'a@low': 0.151, 'a@max': 0.301, 'b@low': 0.378, 'b@max': 0.903 },
      `${restored.model}@${restored.effort}`,
    );
});

test('a reply from a model two aliases name takes the volume of the one that rates its effort', () => {
  const cfg = config({ a: scaled(1, { low: 1, max: 4 }) });
  cfg.models = {
    unrated: scaled(1, null, { id: 'claude-sonnet-5-6' }),
    a: { ...cfg.models.a, id: 'claude-sonnet-5-6' },
  };
  assert.equal(upperBounds(cfg, route('a', 'low'), route('claude-sonnet-5-6', 'max'))['a@low'], 0.151);
});

test('a model without efforts scales its reply by the default volume', () => {
  const flat = (scale) => model(2, 1, { contextWindow: 1_000_000, outputScale: { default: scale } });
  const cfg = config({ a: flat(4), b: flat(1) });
  const candidates = assessCandidates({ config: cfg, incumbent: route('b'), facts: replied(route('a')), now: T0 });
  assert.equal(Number(candidates.find((c) => c.route.model === 'b').estimate.maxUsd.toFixed(6)), 0.151);
});

test('a stronger route blocked only by the cash cap names the shortfall cash-capped without changing the route', () => {
  const capped = (input, extra = {}) => model(3, input, { billing: 'credits', ...extra });
  for (const [name, blocked, options, outcome, cappedRoute] of [
    ['cheapest cash-capped route', { c: capped(4000), d: capped(3000) }, {}, 'cash-capped', route('d')],
    ['context full', { c: model(3, 1, { contextWindow: 100 }) }, {}, 'declared-below-demand', null],
    ['held out', { c: model(3, 1) }, { held: ['c'] }, 'declared-below-demand', null],
    ['cash cap and held out', { c: capped(3000) }, { held: ['c'] }, 'declared-below-demand', null],
    ['capped but still below demand', { c: model(2, 3000, { billing: 'credits' }) }, {}, 'declared-below-demand', null],
    [
      'capped with unknown capability',
      { c: model(null, 3000, { billing: 'credits' }) },
      {},
      'declared-below-demand',
      null,
    ],
  ]) {
    const cfg = config({ a: model(1), b: model(2, 2), ...blocked });
    const { target } = targetFor(cfg, 3, 'balanced', options);
    assert.deepEqual(
      [target.outcome, target.capped, target.route, target.capability],
      [outcome, cappedRoute, route('b'), 2],
      name,
    );
    assert.equal(target.estimate.maxUsd, targetFor(config({ a: model(1), b: model(2, 2) }), 3).target.estimate.maxUsd);
  }
});

test('a cash-capped route leaves other outcomes alone', () => {
  const capped = model(3, 3000, { billing: 'credits' });
  for (const [name, models, outcome] of [
    ['demand met elsewhere', { a: model(3), c: capped }, 'meets-demand'],
    ['nothing declared is eligible', { a: model(null), c: capped }, 'unknown-only'],
    ['nothing is eligible', { c: capped }, 'no-route'],
  ]) {
    const { target } = targetFor(config(models), 3, 'balanced', { incumbent: route('c') });
    assert.deepEqual([target.outcome, target.capped], [outcome, null], name);
  }
});

test('balanced below-demand fallback prefers an equivalent plan route independent of catalog order', () => {
  const make = (order = ['a', 'credit', 'plan']) =>
    config(
      Object.fromEntries(
        order.map((key) => [
          key,
          key === 'a'
            ? model(1, 1)
            : model(2.5, 2, {
                billing: key === 'credit' ? 'credits' : 'plan',
                capability: { default: 2.5 },
              }),
        ]),
      ),
    );
  for (const order of [
    ['a', 'credit', 'plan'],
    ['plan', 'a', 'credit'],
    ['credit', 'plan', 'a'],
  ]) {
    const cfg = make(order);
    const result = run({ config: cfg, mode: 'balanced', state: initialAutoState({ demand: 3 }) });
    assert.equal(result.target.outcome, 'declared-below-demand');
    assert.equal(result.target.route.model, 'plan');
  }
});

test('plan fallback requires known non-weaker capability for every activity and no greater upper estimate', () => {
  const make = (planCapability, planInput = 2) =>
    config({
      a: model(1),
      credit: model(2.5, 2, { billing: 'credits', capability: { default: 2.5 } }),
      plan: model(2.5, planInput, { capability: planCapability }),
    });
  const choose = (cfg) =>
    run({ config: cfg, mode: 'balanced', state: initialAutoState({ demand: 3 }) }).target.route.model;
  assert.equal(choose(make({ default: { default: 2.5, code: 2 } })), 'credit');
  assert.equal(
    choose(
      make(
        { default: { default: 2.5, code: 2.5, debug: 2.5, explore: 2.5, plan: 2.5, review: 2.5, ops: 2.5, docs: 2.5 } },
        3,
      ),
    ),
    'credit',
  );
  assert.equal(
    choose(
      make({
        default: { default: 2.5, code: 2.5, debug: 2.5, explore: 2.5, plan: 2.5, review: 2.5, ops: 2.5, docs: 2.5 },
      }),
    ),
    'plan',
  );
});

test('plan fallback preserves exclusions, preferences and protected route choices', () => {
  const cfg = config({
    a: model(1),
    credit: model(2.5, 2, { billing: 'credits', capability: { default: 2.5 } }),
    plan: model(2.5, 2, { capability: { default: 2.5 } }),
  });
  const candidates = assessCandidates({ config: cfg, incumbent: route('a'), facts: facts(), now: T0 });
  const runTarget = (extra = {}) => selectTarget({ candidates, demand: 3, mode: 'balanced', ...extra });
  assert.equal(runTarget().route.model, 'plan');
  assert.equal(runTarget({ planPressure: true }).route.model, 'credit');
  const ordinary = runTarget({ keyword: true }).route.model;
  assert.equal(runTarget({ keyword: true }).reason, null);
  assert.equal(runTarget({ recovery: true }).reason, null);
  assert.notEqual(runTarget({ mode: 'cost' }).reason, 'plan-equivalent');
  assert.equal(runTarget({ pinned: true }).reason, null);
  assert.equal(ordinary, 'credit');
  const filtered = candidates.map((candidate) =>
    candidate.route.model === 'plan' ? { ...candidate, eligible: false, reasons: ['held-out'] } : candidate,
  );
  assert.equal(selectTarget({ candidates: filtered, demand: 3, mode: 'balanced' }).route.model, 'credit');
});

test('plan-equivalent fallback keeps a stable incumbent when normal move evidence is absent', () => {
  const cfg = config({
    a: model(1),
    credit: model(2.5, 2, { billing: 'credits', capability: { default: 2.5 } }),
    plan: model(2.5, 2, { capability: { default: 2.5 } }),
  });
  const result = run({
    config: cfg,
    mode: 'balanced',
    incumbent: route('credit'),
    state: initialAutoState({ demand: 3 }),
  });
  assert.equal(result.target.route.model, 'credit');
  assert.notEqual(result.target.reason, 'plan-equivalent');
  assert.deepEqual(result.move.route, route('credit'));
  assert.equal(result.move.reason, 'same-route');
});

test('plan-equivalent target does not bypass the ordinary upgrade gate', () => {
  const cfg = config({
    a: model(1),
    credit: model(2.5, 2, { billing: 'credits', capability: { default: { default: 2.5 } } }),
    plan: model(2.5, 2, { capability: { default: { default: 2.5 } } }),
  });
  const result = run({
    config: cfg,
    mode: 'balanced',
    incumbent: route('a'),
    state: initialAutoState({ demand: 3, routedDemand: 3 }),
    startup: false,
  });
  assert.equal(result.target.route.model, 'plan');
  assert.equal(result.target.reason, 'plan-equivalent');
  assert.deepEqual(result.move.route, route('a'));
  assert.equal(result.move.reason, 'no-evidence');
});

test('equivalent plan fallback handles tied plan efforts and rechecks a later hold', () => {
  const cfg = config({
    a: model(1),
    credit: model(2.5, 2, { billing: 'credits', capability: { default: 2.5 } }),
    plan: model(2.5, 2, {
      efforts: ['low', 'high'],
      capability: { low: { default: 2.5 }, high: { default: 2.5 } },
    }),
  });
  const select = (held = []) =>
    run({ config: cfg, mode: 'balanced', held, state: initialAutoState({ demand: 3 }) }).target;
  assert.deepEqual(select().route, route('plan', 'low'));
  assert.deepEqual(select(['plan']).route, route('credit'));
});

test('equivalent plan fallback refuses unresolved cross-activity capability', () => {
  const cfg = config({
    a: model(1),
    credit: model(2.5, 2, { billing: 'credits', capability: { default: { default: 2.5 } } }),
    plan: model(2.5, 2, { capability: { default: { code: 2.5 } } }),
  });
  const result = run({ config: cfg, mode: 'balanced', activity: 'code', state: initialAutoState({ demand: 3 }) });
  assert.equal(result.target.route.model, 'credit');
});

test('plan-equivalent fallback retains a stronger cash-capped route in the outcome', () => {
  const cfg = config({
    a: model(1),
    credit: model(2.5, 2, { billing: 'credits', capability: { default: { default: 2.5 } } }),
    plan: model(2.5, 2, { capability: { default: { default: 2.5 } } }),
    capped: model(3, 3000, { billing: 'credits', capability: { default: { default: 3 } } }),
  });
  const result = run({ config: cfg, mode: 'balanced', state: initialAutoState({ demand: 3 }) });
  assert.deepEqual(result.target.route, route('plan'));
  assert.equal(result.target.outcome, 'cash-capped');
  assert.deepEqual(result.target.capped, route('capped'));
});

test('a model on its provider’s automatic cache is ranked without a cache-write premium', () => {
  const flash = {
    id: 'custom-flash',
    input: 0.15,
    output: 0.5,
    cacheRead: 0.02,
    contextWindow: 1_000_000,
    billing: 'plan',
    efforts: ['high'],
    capability: { high: 1 },
  };
  const targetWith = (cache) => {
    const config = loadConfig({ userFile: { routingEngine: 'auto', models: { flash: { ...flash, ...cache } } } });
    return proposeAutoRoute({
      config,
      mode: 'balanced',
      incumbent: { model: 'opus', effort: 'medium' },
      now: 1_000_000,
      contextKnown: true,
      facts: { models: {}, contextTokens: 50_000, effort: 'medium' },
      state: initialAutoState({ demand: 1 }),
    }).target.route;
  };
  // A cold prompt on Haiku costs twice $0.10; Flash costs $0.15 as a miss, or twice that as a write. An ID that names
  // no provider family keeps the profile's explicit cache, one that names GLM gets the automatic one.
  assert.deepEqual(targetWith({}), { model: 'haiku', effort: 'high' });
  assert.deepEqual(targetWith({ cache: { mode: 'automatic' } }), { model: 'flash', effort: 'high' });
  assert.deepEqual(targetWith({ id: 'glm-flash' }), { model: 'flash', effort: 'high' });
});

test('the return rule holds a downgrade from a warm explicit cache; shadow moves as without it and records the hold', () => {
  const spec = (capability, input) => ({
    input,
    cacheRead: input / 10,
    output: input * 2,
    contextWindow: 1_000_000,
    efforts: [],
    billing: 'plan',
    capability: { default: capability },
  });
  const decided = (returnRule, mass) => {
    const cfg = {
      ...loadConfig({ userFile: { policy: { returnRule } } }),
      models: { a: { ...spec(3, 4), id: 'claude-opus-5-6' }, b: { ...spec(1, 1), id: 'claude-haiku-5-5' } },
    };
    const f = {
      ...facts({ contextTokens: 150_000, lastRequest: { tokens: 150_000, outputTokens: 0 }, requests: 5 }),
      models: { 'claude-opus-5-6': { prefixTokens: 150_000, lastAt: T0, requests: 5, ttl: '1h' } },
    };
    const candidates = assessCandidates({ config: cfg, incumbent: route('a'), facts: f, now: T0 + 1000 });
    const proposed = candidates.find((c) => c.route.model === 'b');
    return decideMove({
      config: cfg,
      state: { ...initialAutoState({ demand: 1, routedDemand: 3 }), turn: 20 },
      demandResult: { raw: 1, level: 1, escalated: false },
      target: { route: proposed.route, capability: proposed.capability, estimate: proposed.estimate },
      candidates,
      advice: advice('low', { low: mass, high: 1 - mass }),
      facts: f,
      now: T0 + 1000,
    });
  };
  const [off, apply, shadow] = ['off', 'apply', 'shadow'].map((rule) => decided(rule, 0.92));
  assert.equal(off.move, true);
  assert.equal(apply.reason, 'downgrade-pending');
  assert.equal(shadow.move, true);
  assert.equal(shadow.evidence.returnRule.reason, 'downgrade-pending');
  assert.equal(shadow.evidence.taxUsd, off.evidence.taxUsd);
  // A move both would make leaves nothing to record.
  assert.equal(decided('shadow', 0.95).evidence.returnRule, undefined);
});

// [model id, Auto's effort at demand 3, the effort `quality` moves an xhigh route to]. GLM, Kimi, DeepSeek and MiniMax
// offer no xhigh, so their max is an ordinary level; the id says so, not the alias.
for (const [id, auto, quality] of [
  ['claude-opus-5-6', 'xhigh', 'xhigh'],
  ['gpt-6.2-sol', 'xhigh', 'xhigh'],
  ['MiniMax-M4[1m]', 'max', 'max'],
  ['deepseek-flash[1m]', 'max', 'max'],
  ['glm-5.4[1m]', 'max', 'max'],
  ['hf:zai-org/GLM-5.3', 'max', 'max'],
  ['moonshotai/Kimi-K3.1-Pro', 'max', 'max'],
])
  test(`${id} at demand 3 runs ${auto} in Auto and ${quality} in quality mode`, () => {
    const cfg = config(
      { a: model(null, 1, { efforts: ['xhigh', 'max'], capability: { xhigh: 2.5, max: 3 } }) },
      { activities: {}, routes: Object.fromEntries(TIERS.map((tier) => [tier, route('a', 'xhigh')])) },
    );
    cfg.models.a.id = id;
    assert.equal(targetFor(cfg, 3, 'balanced', { incumbent: route('a', 'xhigh') }).target.route.effort, auto);
    assert.equal(modeRoute(cfg, 'quality', 'high').effort, quality);
  });

const FABLE = 'claude-fable-5-2';
for (const [name, ids, incumbent, routes, expected] of [
  ['passes over a better-rated Fable', ['claude-opus-5-6', FABLE], 'a', {}, 'a'],
  ['takes a Fable route the person wrote', ['claude-opus-5-6', FABLE], 'a', { high: route('b', 'high') }, 'b'],
  ['keeps the session’s own Fable route', ['claude-opus-5-6', FABLE], 'b', {}, 'b'],
  ['still routes a profile that lists only Fable', [FABLE, FABLE], 'a', {}, 'b'],
])
  test(`Auto ${name}`, () => {
    const cfg = config(
      {
        a: model(null, 1, { efforts: ['high'], capability: { high: 2 } }),
        b: model(null, 2, { efforts: ['high'], capability: { high: 3 } }),
      },
      { routes, activities: {} },
    );
    [cfg.models.a.id, cfg.models.b.id] = ids;
    const { target } = targetFor(cfg, 3, 'balanced', { incumbent: route(incumbent, 'high') });
    assert.equal(target.route.model, expected);
  });

// A local evidence overlay that rates what the defaults leave unrated.
const OVERLAY = {
  entries: {
    'claude-sonnet-5-6': { capability: { high: 2, xhigh: 2.5, max: 3 } },
    'claude-fable-5-2': { capability: { high: 3, xhigh: 3, max: 3 } },
  },
};
for (const [demand, overlay, expected, outcome] of [
  [3, null, route('sonnet', 'xhigh'), 'unknown-only'],
  [3, OVERLAY, route('sonnet', 'xhigh'), 'declared-below-demand'],
  [2, null, route('sonnet', 'high'), 'unknown-only'],
  [1, null, route('haiku', 'high'), 'meets-demand'],
  [0, OVERLAY, route('haiku', 'medium'), 'meets-demand'],
])
  test(`with Opus held, demand ${demand} ${overlay ? 'with' : 'without'} an overlay runs ${expected.model}@${expected.effort}`, () => {
    const cfg = applyEvidenceOverlay(loadConfig({}), overlay);
    const { target } = targetFor(cfg, demand, 'balanced', {
      incumbent: route('opus', 'xhigh'),
      held: ['claude-opus-5-6'],
    });
    assert.deepEqual([target.route, target.outcome], [expected, outcome]);
  });

test('an overlay that rated only max for October DeepSeek does not send a micro turn to max', () => {
  const overlay = {
    entries: { 'deepseek-v4.1-flash-1017': { aliases: ['deepseek-flash'], capability: { max: 1 } } },
  };
  const cfg = applyEvidenceOverlay(loadConfig({ provider: 'deepseek' }), overlay);
  const { target } = targetFor(cfg, 0, 'balanced', { incumbent: route('flash', 'high') });
  assert.equal(target.route.effort, 'high');
});

test('a Fable route written under one alias allows the model under every alias', () => {
  const rated = (capability, input) => model(null, input, { efforts: ['high'], capability: { high: capability } });
  const cfg = config(
    { a: rated(2, 1), b: rated(3, 2), c: rated(3, 2) },
    { routingEngine: 'auto', autoPolicy: 'episode', activities: {}, routes: { high: route('c', 'high') } },
  );
  [cfg.models.a.id, cfg.models.b.id, cfg.models.c.id] = ['claude-opus-5-6', FABLE, FABLE];
  const { target } = targetFor(cfg, 3, 'balanced', { incumbent: route('a', 'high') });
  assert.equal(cfg.models[target.route.model].id, FABLE);
});

test("auto takes a preset's top route for nobody's choice, and a written max for the person's", () => {
  const marks = (id, routes) => {
    const flash = { id, efforts: ['low', 'high', 'xhigh', 'max'] };
    const cfg = loadConfig({ provider: 'deepseek', userFile: { models: { flash }, routes } });
    const { candidates } = targetFor(cfg, 1, 'balanced', { incumbent: route('flash', 'high') });
    const at = (effort) => candidates.find((c) => c.route.model === 'flash' && c.route.effort === effort);
    return { max: at('max').max === true, fable: at('xhigh').fable === true };
  };
  assert.deepEqual(marks('claude-opus-5-6', {}), { max: true, fable: false });
  assert.deepEqual(marks('claude-opus-5-6', { high: { effort: 'max' } }), { max: false, fable: false });
  assert.deepEqual(marks(FABLE, {}), { max: true, fable: true });
  assert.deepEqual(marks(FABLE, { high: { effort: 'xhigh' } }), { max: true, fable: false });
});

// A stand-in outranks a rated route only when the order between them is known, against every rated route left.
const unordered = { ...loadConfig({}).models.opus, id: 'glm-5.4', capability: { high: 2, max: 2.5 } };
delete unordered.strength;
for (const [name, models, held, expected] of [
  ['a rated model without a strength keeps the task', { glm: unordered }, ['opus', 'sonnet'], route('glm', 'max')],
  [
    'a stronger model rated lower counts as rated',
    { haiku: { capability: { high: 2.5 } }, sonnet: { capability: { medium: 1, high: 1.5, xhigh: 2 } } },
    ['opus'],
    route('haiku', 'high'),
  ],
  [
    'an unrated model does not outrank a stronger rated one',
    { opus: { efforts: ['medium'], capability: { medium: 1.5 } }, haiku: { capability: { high: 2 } } },
    ['fable'],
    route('haiku', 'high'),
  ],
])
  test(`with a model held, ${name}`, () => {
    const cfg = loadConfig({ userFile: { models } });
    const { target } = targetFor(cfg, 3, 'balanced', {
      incumbent: route('haiku', 'high'),
      held: held.map((alias) => cfg.models[alias].id),
    });
    assert.deepEqual(target.route, expected);
  });

// A session across holds, one row per turn start: the aliases held, the classifier's tier, what runs and why.
// Adequate and dearer than Opus, so that only the return moves back from it.
const RATED_STAND_IN = { sonnet: { capability: { xhigh: 3 }, input: 20, output: 100, cacheRead: 2 } };
const rated = [
  [[], 'high', 'opus@high', 'same-route'],
  [['opus'], 'high', 'sonnet@xhigh', 'forced'],
  [[], 'high', 'opus@high', 'reentry'],
  [[], 'high', 'opus@high', 'same-route'],
];
const easy = [
  [[], 'low', 'haiku@high', 'same-route'],
  [['haiku'], 'low', 'opus@medium', 'forced'],
  [[], 'low', 'haiku@high', 'reentry'],
  [[], 'low', 'haiku@high', 'same-route'],
];
for (const [name, autoPolicy, start, turns, models = {}] of [
  ['leaves a rated stand-in (classic)', 'classic', 'opus@high', rated, RATED_STAND_IN],
  ['leaves a rated stand-in (episode)', 'episode', 'opus@high', rated, RATED_STAND_IN],
  ['returns an easy task to Haiku (classic)', 'classic', 'haiku@high', easy],
  ['returns an easy task to Haiku (episode)', 'episode', 'haiku@high', easy],
  [
    'returns to each of two models as its hold ends',
    'classic',
    'opus@high',
    [
      [['opus'], 'high', 'sonnet@xhigh', 'forced'],
      [['opus', 'sonnet'], 'high', 'haiku@high', 'forced'],
      [['opus'], 'high', 'sonnet@xhigh', 'reentry'],
      [[], 'high', 'opus@high', 'reentry'],
    ],
  ],
  [
    'does not return to a model the session then left by itself',
    'classic',
    'opus@high',
    [
      [['opus'], 'high', 'sonnet@xhigh', 'forced'],
      [['opus'], 'low', 'sonnet@xhigh', 'same-route'],
      [['opus'], 'low', 'haiku@high', 'downgrade'],
      [['opus', 'haiku'], 'low', 'sonnet@medium', 'forced'],
      [[], 'low', 'haiku@high', 'reentry'],
    ],
  ],
  [
    'still returns after a pinned turn',
    'classic',
    'opus@high',
    [
      [['opus'], 'high', 'sonnet@xhigh', 'forced'],
      [['opus'], 'pin', 'sonnet@xhigh', 'pinned'],
      [[], 'high', 'opus@high', 'reentry'],
    ],
  ],
  [
    'moves once per turn start while a provider flaps',
    'episode',
    'opus@high',
    [
      [['opus'], 'high', 'sonnet@xhigh', 'forced'],
      [[], 'high', 'opus@high', 'reentry'],
      [['opus'], 'high', 'sonnet@xhigh', 'forced'],
      [[], 'high', 'opus@high', 'reentry'],
    ],
  ],
  [
    'lowers the effort of a model it is already back on only through the gates',
    'episode',
    'opus@high',
    [
      [['opus'], 'high', 'sonnet@xhigh', 'forced'],
      [['sonnet'], 'medium', 'opus@high', 'forced'],
      [['sonnet'], 'medium', 'opus@high', 'dwell-held'],
    ],
  ],
])
  test(`after a hold, Auto ${name}`, () => {
    const cfg = loadConfig({ userFile: { routingEngine: 'auto', autoPolicy, models, cache: { mode: 'disabled' } } });
    const [model, effort] = start.split('@');
    let incumbent = route(model, effort);
    let state = initialAutoState({ demand: TIERS.indexOf(turns[0][1]) });
    const seen = turns.map(([held, tier]) => {
      const pin = tier === 'pin' ? 'high' : null;
      const result = run({
        config: cfg,
        state,
        incumbent,
        pin,
        held: held.map((alias) => cfg.models[alias].id),
        advice: pin ? null : advice(tier, { [tier]: 1 }),
        facts: facts({ dwellAllowed: !name.includes('gates') }),
      });
      state = result.state;
      if (!pin) incumbent = result.move.route;
      return [held, tier, `${incumbent.model}@${incumbent.effort}`, result.move.reason];
    });
    assert.deepEqual(seen, turns);
  });

test('a plan account near its limit gives way to another plan, then to credits', () => {
  // Rated above the demand, so quality mode's margin is met too.
  const rated = (input, extra) => model(2.5, input, extra);
  const cfg = config({
    near: rated(1),
    clear: rated(2, { account: 'second' }),
    credit: rated(3, { billing: 'credits' }),
  });
  const run = (incumbent, planPressure, mode = 'balanced') => {
    const candidates = assessCandidates({ config: cfg, incumbent: route(incumbent), facts: facts(), now: T0 });
    const { route: chosen, reason } = selectTarget({ candidates, demand: 2, mode, planPressure });
    return [chosen.model, reason];
  };
  assert.deepEqual(run('near', false), ['near', 'prefer-plan']);
  assert.deepEqual(run('near', ['plan']), ['clear', 'plan-pressure']);
  // Already clear: nothing to leave, so the move is not named after pressure.
  assert.deepEqual(run('clear', ['plan']), ['clear', 'prefer-plan']);
  assert.deepEqual(run('near', ['plan'], 'quality'), ['clear', 'plan-pressure']);
  assert.deepEqual(run('near', ['plan', 'second']), ['credit', 'plan-pressure']);
  assert.deepEqual(run('near', ['plan', 'second'], 'quality'), ['near', 'prefer-plan']);
});

test('pressure never buys credits over an adequate plan, or moves a route on a clear account', () =>
  // [ratings of the near plan, the clear plan and credits, the running route, the choice]
  eachRow(
    [
      [[3, 2, 3], 'near', ['clear', 'plan-pressure']],
      [[2.5, 2, 3], 'near', ['clear', 'plan-pressure']],
      [[3, 2, 3], 'clear', ['clear', 'prefer-plan']],
      // The running route cannot meet the demand, but its account is clear: the usual votes move it.
      [[2, 1, 2], 'clear', ['credit', null]],
    ],
    ([ratings, incumbent]) => `ratings ${ratings.join('/')}, running ${incumbent}`,
    ([[near, clear, credit], incumbent, expected]) => {
      const cfg = config({
        near: model(near, 1),
        clear: model(clear, 2, { account: 'second' }),
        credit: model(credit, 3, { billing: 'credits' }),
      });
      const candidates = assessCandidates({ config: cfg, incumbent: route(incumbent), facts: facts(), now: T0 });
      const { route: chosen, reason } = selectTarget({
        candidates,
        demand: 2,
        mode: 'balanced',
        planPressure: ['plan'],
      });
      assert.deepEqual([chosen.model, reason], expected);
    },
  ));

test('quality headroom does not keep a plan near its limit, or spend credits to replace it', () => {
  const pick = (credit) => {
    const cfg = config({
      near: model(3, 1),
      clear: model(2.5, 2, { account: 'second' }),
      ...(credit ? { credit: model(3, 3, { billing: 'credits' }) } : {}),
    });
    const candidates = assessCandidates({ config: cfg, incumbent: route('near'), facts: facts(), now: T0 });
    return selectTarget({ candidates, demand: 2, mode: 'quality', planPressure: ['plan'] }).route.model;
  };
  assert.equal(pick(false), 'clear');
  assert.equal(pick(true), 'clear');
});

test('a turn that restarts on an expired cache moves only at equal capability, at a turn start, on a known lifetime', () => {
  const base = config({ a: model(2, 3), b: model(2, 2), weak: model(1, 0.5) });
  const cfg = { ...base, cache: { ...loadConfig({}).cache, mode: 'explicit' } };
  const key = costs.routeCacheKey(cfg, route('a'), null);
  const expired = { [key]: { prefixTokens: 1000, lastAt: T0 - 900_000, ttl: '5m' } };
  const serve = (extra = {}, served = cfg) =>
    run({
      config: served,
      state: initialAutoState({ demand: 2 }),
      advice: advice('medium', { medium: 1 }, { continuation: 0.95 }),
      facts: facts({ downAllowed: false, editsOpen: false, models: expired, ...extra }),
    }).move;
  assert.equal(serve().route.model, 'b');
  // A warm cache is the cheaper one to serve, so the target itself stays.
  assert.equal(serve({ models: { [key]: { ...expired[key], lastAt: T0 - 60_000 } } }).route.model, 'a');
  for (const [name, extra] of [
    ['open edits', { editsOpen: true }],
    ['a trace without the edit fact', { editsOpen: undefined }],
    ['a review inside the turn', { midTurn: true }],
    ['a progress notification', { progress: true }],
    ['no cache seen', { models: {} }],
  ])
    assert.equal(serve(extra).reason, 'downgrade-held', name);
  // Long past any lifetime, an automatic cache is still only likely cold.
  const automatic = { ...cfg, cache: { ...cfg.cache, mode: 'automatic' } };
  const old = { [costs.routeCacheKey(automatic, route('a'), null)]: { ...expired[key], lastAt: T0 - 7_200_000 } };
  assert.equal(serve({ models: old }, automatic).reason, 'downgrade-held');
  // Just before the lifetime ends, the entry can still be read.
  const late = (ms) => serve({ models: { [key]: { ...expired[key], lastAt: T0 - ms } } });
  assert.deepEqual([late(299_000).move, late(300_000).route.model], [false, 'b']);
  // A demand of 1 is settled, and only the weaker route is cheaper for it.
  const weaker = run({
    config: { ...cfg, models: { a: cfg.models.a, weak: cfg.models.weak } },
    state: initialAutoState({ demand: 1, routedDemand: 2 }),
    advice: advice('low', { low: 1 }, { continuation: 0.95 }),
    facts: facts({ downAllowed: false, editsOpen: false, models: expired }),
  });
  assert.deepEqual([weaker.target.route.model, weaker.move.reason], ['weak', 'downgrade-held']);
  // Leaving a plan near its limit for dearer credits at equal capability is no saving, so it waits as before.
  const paid = config({ a: model(2, 1), b: model(2, 3, { billing: 'credits' }) }, { cache: cfg.cache });
  const pressed = run({
    config: paid,
    state: initialAutoState({ demand: 2 }),
    advice: advice('medium', { medium: 1 }, { continuation: 0.95 }),
    facts: facts({ downAllowed: false, editsOpen: false, models: expired, planPressure: ['plan'] }),
  });
  assert.deepEqual([pressed.target.route.model, pressed.move.reason], ['b', 'downgrade-held']);
});

// The ratings stop at 3, so at demand 3 quality takes one more effort step instead of a higher rating.
const EFFORT_POLICIES = ['classic', 'effort-first', 'goal-first', 'session', 'episode'];
const topConfig = (extra = {}) => {
  const efforts = ['low', 'medium', 'high', 'xhigh', 'max'];
  const cfg = config(
    {
      terra: model(null, 1, { efforts, capability: { high: 2, xhigh: 2.5 } }),
      sol: model(null, 2, { efforts, capability: { low: 2.5, medium: 3, high: 3, xhigh: 3, max: 3 } }),
    },
    { routingEngine: 'auto', ...extra },
  );
  for (const spec of Object.values(cfg.models)) spec.outputScale = { low: 1, medium: 2, high: 3, xhigh: 4, max: 9 };
  return cfg;
};
const topRun = (extra = {}) =>
  run({
    config: topConfig(),
    mode: 'quality',
    incumbent: route('terra', 'xhigh'),
    state: initialAutoState({ demand: 3, routedDemand: 2 }),
    advice: advice('high', { high: 1 }),
    facts: facts({ lastRequest: { model: 'terra', effort: 'xhigh', tokens: 1000, outputTokens: 1000 } }),
    ...extra,
  });

test('at the top demand cost, balanced and quality serve three different routes under every Auto policy', () => {
  for (const autoPolicy of EFFORT_POLICIES)
    for (const [mode, expected] of [
      ['cost', route('terra', 'xhigh')],
      ['balanced', route('sol', 'medium')],
      ['quality', route('sol', 'high')],
    ]) {
      const result = topRun({ config: topConfig({ autoPolicy }), mode });
      assert.deepEqual(result.move.route, expected, `${autoPolicy} ${mode}`);
    }
});

test('the quality step settles: it never climbs further and a bounded step does not lower it', () => {
  for (const autoPolicy of EFFORT_POLICIES)
    for (const effortScope of ['shared', 'separate']) {
      const cfg = topConfig({ autoPolicy });
      cfg.cache = { ...cfg.cache, mode: 'explicit', effortScope };
      let [state, incumbent] = [initialAutoState({ demand: 3, routedDemand: 2 }), route('terra', 'xhigh')];
      for (let turn = 0; turn < 8; turn += 1) {
        const result = topRun({ config: cfg, state, incumbent, boundedExecute: turn % 2 === 1 });
        assert.deepEqual(result.move.route, route('sol', 'high'), `${autoPolicy} ${effortScope} turn ${turn}`);
        [state, incumbent] = [result.state, result.move.route];
      }
    }
});

test('quality raises an adequate route that already runs, behind the gates of a preference', () => {
  for (const autoPolicy of EFFORT_POLICIES) {
    const settled = (extra = {}, given = {}) =>
      topRun({
        config: topConfig({ autoPolicy }),
        incumbent: route('sol', 'medium'),
        state: { ...initialAutoState({ demand: 3 }), ...extra },
        ...given,
      }).move;
    const last = { lastRequest: { model: 'sol', effort: 'medium', tokens: 1000, outputTokens: 1000 } };
    for (const [name, move, expected, reason] of [
      ['open', settled(), 'high', 'quality-headroom'],
      ['first turn', settled({}, { startup: true }), 'high', 'startup'],
      ['mode', settled({}, { changeCause: 'mode', facts: facts({ dwellAllowed: false }) }), 'high', 'explicit-up'],
      ['dwell', settled({}, { facts: facts({ ...last, dwellAllowed: false }) }), 'medium', 'dwell-held'],
      ['hold', settled({ turn: 1, holdUntilTurn: 9 }), 'medium', 'hold'],
      ['pin', settled({}, { pin: 'high' }), 'medium', 'pinned'],
    ])
      assert.deepEqual([move.route.effort, move.reason], [expected, reason], `${autoPolicy} ${name}`);
  }
});

test('the quality step takes only an adequate effort that Router may pick, and stays off when tuned off', () => {
  const pressure = facts({ planPressure: ['plan'] });
  for (const [name, change, extra, expected] of [
    ['headroom off', (cfg) => (cfg.autoTuning = { ...cfg.autoTuning, qualityHeadroom: 0 }), {}, 'medium'],
    ['next effort unrated', (cfg) => delete cfg.models.sol.capability.high, {}, 'medium'],
    ['next effort weaker', (cfg) => (cfg.models.sol.capability.high = 2.5), {}, 'medium'],
    ['next effort not offered', (cfg) => (cfg.models.sol.efforts = ['low', 'medium', 'xhigh']), {}, 'xhigh'],
    ['max', (cfg) => (cfg.models.sol.capability = { xhigh: 3, max: 3 }), {}, 'xhigh'],
    ['plan near its limit', () => {}, { facts: pressure }, 'medium'],
  ]) {
    const cfg = topConfig();
    change(cfg);
    assert.equal(topRun({ config: cfg, ...extra }).target.route.effort, expected, name);
  }
});

test('the quality step still leaves a plan account near its limit', () => {
  const cfg = topConfig();
  cfg.models.other = { ...cfg.models.sol, id: 'fixture-other', account: 'other' };
  const { target, move } = topRun({
    config: cfg,
    incumbent: route('other', 'high'),
    state: initialAutoState({ demand: 3 }),
    facts: facts({
      planPressure: ['other'],
      lastRequest: { model: 'other', effort: 'high', tokens: 1000, outputTokens: 1000 },
    }),
  });
  assert.deepEqual([target.route, move.move, move.reason], [route('sol', 'high'), true, 'plan-pressure']);
});

test('the quality step respects the cash cap of the higher effort', () => {
  const candidates = assessCandidates({
    config: topConfig(),
    incumbent: route('sol', 'medium'),
    facts: facts(),
    now: T0,
  });
  const high = candidates.find((c) => c.route.model === 'sol' && c.route.effort === 'high');
  Object.assign(high, { eligible: false, reasons: ['cash-cap'] });
  assert.equal(selectTarget({ candidates, demand: 3, mode: 'quality' }).route.effort, 'medium');
});

test('only a demand that is itself at the top gets the quality step, not a discounted one', () => {
  for (const autoPolicy of EFFORT_POLICIES) {
    const at = (boundedExecute) =>
      topRun({ config: topConfig({ autoPolicy }), boundedExecute, state: initialAutoState({ demand: 3 }) }).target;
    assert.deepEqual([at(false).route, at(false).requirement], [route('sol', 'high'), 3], autoPolicy);
    assert.deepEqual([at(true).route, at(true).requirement], [route('sol', 'medium'), 3], `${autoPolicy} bounded`);
  }
});

test('a route the person wrote on max or Fable does not open them to the quality step', () => {
  const step = (id, capability, written) => {
    const cfg = topConfig({ provider: 'openai' });
    cfg.models = { sol: { ...cfg.models.sol, id, efforts: Object.keys(capability), capability } };
    // Another tier runs the pair above the step, by the person's own choice.
    cfg.routes = { ...cfg.routes, low: route('sol', written) };
    const candidates = assessCandidates({
      config: cfg,
      incumbent: route('sol', Object.keys(capability)[0]),
      facts: facts(),
      now: T0,
    });
    assert.equal(candidates.find((c) => c.route.effort === written).max, undefined, `${id}: written by the person`);
    return selectTarget({ candidates, demand: 3, mode: 'quality' }).route.effort;
  };
  const top = { xhigh: 3, max: 3 };
  for (const id of ['claude-opus-5-6', 'gpt-6.2-sol', 'mimo-v3']) assert.equal(step(id, top, 'max'), 'xhigh', id);
  assert.equal(step('claude-fable-5-2', { medium: 3, high: 3 }, 'high'), 'medium', 'fable');
  for (const id of ['glm-5.3', 'kimi-k3', 'deepseek-v4.1'])
    assert.equal(step(id, { high: 3, max: 3 }, 'max'), 'max', id);
});
