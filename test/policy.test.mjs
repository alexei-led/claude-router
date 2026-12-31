import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadConfig, resolveRoute } from '../lib/config.mjs';
import { switchingTaxUsd } from '../lib/cost.mjs';
import { adviceOutage, decide, fitTier, initialState } from '../lib/policy.mjs';
import { advice, served, T0 } from './helpers.mjs';
import { eachRow } from './table.mjs';

const config = loadConfig({});
const sonnetLow = loadConfig({ userFile: { routes: { low: { model: 'sonnet', effort: null } } } });
const smallMicro = loadConfig({
  userFile: {
    models: {
      tiny: {
        id: 'claude-haiku-4-5',
        input: 1,
        output: 5,
        cacheRead: 0.1,
        contextWindow: 200_000,
        billing: 'plan',
        efforts: [],
      },
    },
    routes: { micro: { model: 'tiny' } },
  },
});
const NOW = T0 + 10_000;

function facts({
  lastRoute = null,
  tokens = 20_000,
  output = 0,
  failure = null,
  servedBy = 'claude-sonnet-5-6',
  effort = null,
  extraModels = {},
  effortSplits = false,
} = {}) {
  const m = served(servedBy, { tokens, output, at: T0, effort, effortSplits });
  return {
    lastRoute,
    lastRequest: m.lastRequest,
    models: { ...m.models, ...extraModels },
    failure,
    continuation: false,
    prompt: 'x',
    turns: [],
  };
}

function runTurns(f, advices, initial = initialState(), cfg = config) {
  const out = [];
  let state = initial;
  for (const a of advices) {
    const d = decide({ config: cfg, facts: f, advice: a, state, baseline: 'low', now: NOW });
    state = d.state;
    out.push(d);
  }
  return out;
}

const metered = loadConfig({ userFile: { models: { opus: { billing: 'credits', input: 10 } } } });
// A provider that gives each effort its own cache (effortSplitsCache, set by the hook from the session's provider).
const split = (cfg) => ({ ...cfg, effortSplitsCache: true });

test('no advice or uncertain keeps the incumbent', () => {
  assert.equal(runTurns(facts(), [null])[0].tier, 'low');
  const d = runTurns(facts({ lastRoute: 'high' }), [advice('uncertain', { uncertain: 1 })])[0];
  assert.equal(d.tier, 'high');
  assert.equal(d.reason, 'uncertain');
});

test('on the same task a cheaper tier waits for a checkpoint; a stronger one does not', () => {
  const same = { continuation: 0.9 };
  const twice = (choice) => [advice(choice, { [choice]: 0.99 }, same), advice(choice, { [choice]: 0.99 }, same)];
  for (const [name, f, choice, expected] of [
    ['down without a checkpoint', facts({ lastRoute: 'high' }), 'micro', ['high', 'downgrade-held']],
    ['down past a checkpoint', { ...facts({ lastRoute: 'high' }), downAllowed: true }, 'micro', ['micro', 'downgrade']],
    [
      'down inside a turn without one',
      { ...facts({ lastRoute: 'high' }), midTurn: true },
      'micro',
      ['high', 'downgrade-held'],
    ],
    ['up', facts({ lastRoute: 'low' }), 'medium', ['medium', 'upgrade']],
  ]) {
    const d = runTurns(f, twice(choice)).at(-1);
    assert.deepEqual([d.tier, d.reason], expected, name);
  }
});

test('a one-tier switch needs two consecutive votes with enough mass', () => {
  for (const [name, lastRoute, vote, expected] of [
    [
      'upgrade above the incumbent',
      null,
      advice('medium', { medium: 0.9 }),
      [
        ['low', 'upgrade-pending'],
        ['medium', 'upgrade'],
      ],
    ],
    [
      'downgrade with mass',
      'high',
      advice('low', { low: 0.95 }),
      [
        ['high', 'downgrade-pending'],
        ['low', 'downgrade'],
      ],
    ],
    [
      'weak downgrade mass never switches',
      'high',
      advice('low', { low: 0.6, high: 0.4 }),
      [
        ['high', 'downgrade-pending'],
        ['high', 'downgrade-pending'],
      ],
    ],
  ]) {
    const turns = runTurns(facts({ lastRoute }), [vote, vote]);
    assert.deepEqual(
      turns.map((d) => [d.tier, d.reason]),
      expected,
      name,
    );
  }
});

test('before the first measured reply one vote moves up or down; the mass bars and the cash gate still apply', () => {
  const haikuMetered = loadConfig({
    userFile: { models: { haiku: { billing: 'credits', input: 10, longContext: null } } },
  });
  const history = (historyMeasured, options) => ({ ...facts(options), historyMeasured });
  const up = advice('medium', { medium: 0.9, low: 0.1 });
  const down = advice('low', { low: 0.95, high: 0.05 });
  for (const [name, cfg, f, vote, expected] of [
    ['fresh upgrade', config, history(false, { lastRoute: 'low' }), up, ['medium', 'upgrade']],
    ['fresh downgrade', config, history(false, { lastRoute: 'high' }), down, ['low', 'downgrade']],
    ['measured upgrade', config, history(true, { lastRoute: 'low' }), up, ['low', 'upgrade-pending']],
    ['measured downgrade', config, history(true, { lastRoute: 'high' }), down, ['high', 'downgrade-pending']],
    ['history state not given', config, facts({ lastRoute: 'low' }), up, ['low', 'upgrade-pending']],
    [
      'fresh upgrade below the mass bar',
      config,
      history(false, { lastRoute: 'low' }),
      advice('medium', { medium: 0.6, low: 0.4 }),
      ['low', 'upgrade-pending'],
    ],
    [
      'fresh downgrade below the mass bar',
      config,
      history(false, { lastRoute: 'high' }),
      advice('low', { low: 0.6, high: 0.4 }),
      ['high', 'downgrade-pending'],
    ],
    [
      'fresh upgrade to a cold credits model above the cap',
      metered,
      history(false, { lastRoute: 'low', tokens: 300_000 }),
      up,
      ['low', 'cash-gate'],
    ],
    [
      'fresh downgrade to a cold credits model above the cap',
      haikuMetered,
      history(false, { lastRoute: 'high', tokens: 300_000, servedBy: 'claude-opus-5-6', effort: 'xhigh' }),
      advice('low', { low: 0.99 }),
      ['high', 'cash-gate'],
    ],
  ]) {
    const [d] = runTurns(f, [vote], initialState(), cfg);
    assert.deepEqual([d.tier, d.reason], expected, name);
  }
});

test('a two-tier jump with high mass switches at once', () => {
  const [d] = runTurns(facts(), [advice('high', { high: 0.96 })]);
  assert.equal(d.reason, 'jump');
  assert.equal(d.tier, 'high');
});

test('the upgrade threshold rises with the switching tax', () => {
  const votes = [advice('medium', { medium: 0.8, low: 0.2 }), advice('medium', { medium: 0.8, low: 0.2 })];
  assert.equal(runTurns(facts({ tokens: 10_000 }), votes)[1].reason, 'upgrade');
  const [, pending] = runTurns(facts({ tokens: 400_000 }), votes);
  assert.equal(pending.reason, 'upgrade-pending');
  assert.ok(pending.estimate.threshold > 0.8);
});

test('a cold metered model above the cash cap is gated, which only a user-billed model can trigger', () => {
  const haikuMetered = loadConfig({
    userFile: { models: { haiku: { billing: 'credits', input: 10, longContext: null } } },
  });
  const upgrade = advice('high', { high: 0.97 });
  const downgrade = advice('low', { low: 0.99 });
  for (const [name, cfg, f, votes, tier] of [
    [
      'an upgrade from micro routes to the strongest plan tier instead',
      metered,
      facts({ lastRoute: 'micro', tokens: 300_000, servedBy: 'claude-haiku-4-5-20251001' }),
      [upgrade],
      'low',
    ],
    [
      'a downgrade stays on the incumbent',
      haikuMetered,
      facts({ lastRoute: 'high', tokens: 300_000, servedBy: 'claude-opus-5-6', effort: 'xhigh' }),
      [downgrade, downgrade],
      'high',
    ],
    [
      'an escalation stays on the strongest plan tier',
      metered,
      facts({ lastRoute: 'low', tokens: 300_000, failure: { signature: 'sig' } }),
      [null],
      'low',
    ],
    [
      'a blocked downgrade stays on the incumbent even when a plan tier ranks above it',
      haikuMetered,
      facts({ lastRoute: 'medium', tokens: 300_000, servedBy: 'claude-opus-5-6', effort: 'medium' }),
      [downgrade, downgrade],
      'medium',
    ],
  ]) {
    const d = runTurns(f, votes, initialState(), cfg).at(-1);
    assert.deepEqual(
      [d.tier, d.reason, d.estimate],
      [tier, 'cash-gate', { coldUsd: 6, cap: 2, cache: 'unknown' }],
      name,
    );
  }
});

test('an upgrade to a gated credits tier still needs its votes and mass before the gate moves it', () => {
  const f = facts({ lastRoute: 'micro', tokens: 300_000, servedBy: 'claude-haiku-4-5-20251001' });
  const weak = advice('high', { high: 0.5, micro: 0.5 });
  const strong = advice('medium', { medium: 0.9, micro: 0.1 });
  assert.deepEqual(
    runTurns(f, [weak, weak], initialState(), metered).map((d) => [d.tier, d.reason]),
    [
      ['micro', 'upgrade-pending'],
      ['micro', 'upgrade-pending'],
    ],
  );
  assert.deepEqual(
    runTurns(f, [strong, strong], initialState(), metered).map((d) => [d.tier, d.reason]),
    [
      ['micro', 'upgrade-pending'],
      ['low', 'cash-gate'],
    ],
  );
});

test('a vote streak longer than three still moves', () => {
  const cfg = loadConfig({ userFile: { policy: { upgradeVotes: 4, downgradeVotes: 5 } } });
  const up = advice('medium', { medium: 0.9, low: 0.1 });
  const down = advice('low', { low: 0.95, high: 0.05 });
  assert.deepEqual(
    runTurns(facts({ lastRoute: 'low' }), Array(4).fill(up), initialState(), cfg).map((d) => d.reason),
    ['upgrade-pending', 'upgrade-pending', 'upgrade-pending', 'upgrade'],
  );
  assert.deepEqual(
    runTurns(facts({ lastRoute: 'high' }), Array(5).fill(down), initialState(), cfg).map((d) => d.reason),
    ['downgrade-pending', 'downgrade-pending', 'downgrade-pending', 'downgrade-pending', 'downgrade'],
  );
});

test('a metered model warm at the routed effort passes the cash gate; warm at another effort is gated only where efforts split the cache', () => {
  const warmAt = (effort, effortSplits) =>
    facts({
      tokens: 300_000,
      effortSplits,
      extraModels: served('claude-opus-5-6', { tokens: 300_000, ttl: '5m', at: T0, effort, effortSplits }).models,
    });
  const high = [advice('high', { high: 0.97 })];
  for (const [effort, cfg, reason] of [
    ['high', split(metered), 'jump'],
    ['xhigh', split(metered), 'cash-gate'],
    ['xhigh', metered, 'jump'],
    ['high', metered, 'jump'],
  ]) {
    const [d] = runTurns(warmAt(effort, Boolean(cfg.effortSplitsCache)), high, initialState(), cfg);
    assert.equal(d.reason, reason, `warm at ${effort}, efforts ${cfg.effortSplitsCache ? 'split' : 'shared'}`);
  }
});

test('the cash gate counts the part a ping did not renew, once the first lifetime is over', () => {
  const state = { lastAt: T0, prefixTokens: 170_000, ttl: '5m' };
  const gate = (extra, tokens = 290_000) => {
    const f = facts({ tokens, extraModels: { 'claude-opus-5-6': { ...state, ...extra } } });
    const [d] = runTurns(f, [advice('high', { high: 0.97 })], initialState(), metered);
    return d.reason;
  };
  // A request wrote this entry: shorter than the next prompt, and warm all the same.
  assert.equal(gate({}), 'jump');
  // The rest still lives, or is small enough to write again.
  assert.equal(gate({ restAt: T0 }), 'jump');
  assert.equal(gate({ restAt: T0 - 300_000 }, 180_000), 'jump');
  assert.equal(gate({ restAt: T0 - 300_000 }), 'cash-gate');
});

test('an effort-only upgrade between one model at two efforts pays the cache rewrite only where efforts split the cache', () => {
  const sonnetMedium = loadConfig({
    userFile: { routes: { low: { model: 'sonnet', effort: null }, medium: { model: 'sonnet', effort: 'xhigh' } } },
  });
  const f = facts({ lastRoute: 'low', tokens: 400_000 });
  const votes = [advice('medium', { medium: 0.8, low: 0.2 }), advice('medium', { medium: 0.8, low: 0.2 })];
  const [, splitSecond] = runTurns(f, votes, initialState(), split(sonnetMedium));
  assert.equal(splitSecond.reason, 'upgrade-pending');
  assert.ok(splitSecond.estimate.taxUsd > 1.5);
  assert.deepEqual(splitSecond.estimate.cache, { candidate: 'unknown', incumbent: 'fresh' });
  const [, shared] = runTurns(f, votes, initialState(), sonnetMedium);
  assert.equal(shared.reason, 'upgrade');
  assert.deepEqual(shared.estimate.cache, { candidate: 'fresh', incumbent: 'fresh' });
  assert.ok(Math.abs(shared.estimate.taxUsd) < 1e-9);
});

test('the default micro to low upgrade is effort-only on Haiku: free on a shared cache, a rewrite where efforts split it', () => {
  const at = (tokens, effortSplits = false) =>
    facts({ lastRoute: 'micro', tokens, servedBy: 'claude-haiku-5-5', effort: 'medium', effortSplits });
  const votes = [advice('low', { low: 0.8, micro: 0.2 }), advice('low', { low: 0.8, micro: 0.2 })];
  const [, second] = runTurns(at(90_000, true), votes, initialState(), split(config));
  assert.deepEqual([second.tier, second.reason], ['low', 'upgrade']);
  assert.deepEqual(second.estimate.cache, { candidate: 'unknown', incumbent: 'fresh' });
  assert.ok(second.estimate.taxUsd > 0);
  assert.ok(second.estimate.threshold > config.policy.upgradeBase);
  // Above 100K tokens Haiku 5.5 bills 5x, so the same rewrite costs enough to hold the upgrade.
  const [, large] = runTurns(at(400_000, true), votes, initialState(), split(config));
  assert.deepEqual([large.tier, large.reason], ['micro', 'upgrade-pending']);
  // One cache for both efforts: nothing to rewrite, so the bar stays at its base even at 400K.
  const [, shared] = runTurns(at(400_000), votes);
  assert.deepEqual([shared.tier, shared.reason], ['low', 'upgrade']);
  assert.equal(shared.estimate.threshold, config.policy.upgradeBase);
});

test('a downgrade to a candidate colder than the incumbent raises the bar by its cache write, as an upgrade tax does', () => {
  const votes = [advice('low', { low: 0.92, high: 0.08 }), advice('low', { low: 0.92, high: 0.08 })];

  const sonnetWarmOpusCold = facts({ lastRoute: 'medium', servedBy: 'claude-sonnet-5-6' });
  const [, warm] = runTurns(sonnetWarmOpusCold, votes, initialState(), sonnetLow);
  assert.equal(warm.reason, 'downgrade');
  assert.equal(warm.estimate.threshold, config.policy.downgradeMass);

  const coldCandidate = facts({ lastRoute: 'medium', servedBy: 'claude-opus-5-6', effort: 'medium', tokens: 100_000 });
  const [, cold] = runTurns(coldCandidate, votes, initialState(), sonnetLow);
  assert.equal(cold.reason, 'downgrade-pending');
  assert.ok(cold.estimate.threshold > config.policy.downgradeMass);
  assert.ok(cold.estimate.taxUsd > 0);
});

test('a downgrade lands on the cheapest tier the whole answer supports, at or above the choice', () => {
  const run = (probabilities, f) =>
    runTurns(f, [advice('micro', probabilities), advice('micro', probabilities)], initialState(), sonnetLow)[1];
  const onOpus = facts({ lastRoute: 'high', servedBy: 'claude-opus-5-6', effort: 'xhigh', tokens: 100_000 });
  for (const [name, probabilities, f, tier, reason] of [
    ['micro alone clears the bar', { micro: 0.95, low: 0.05 }, facts({ lastRoute: 'high' }), 'micro', 'downgrade'],
    [
      'micro and low together clear it',
      { micro: 0.63, low: 0.3, high: 0.07 },
      facts({ lastRoute: 'high' }),
      'low',
      'downgrade',
    ],
    [
      'a cold Sonnet waits, Opus at a lower effort shares the cache',
      { micro: 0.63, low: 0.3, high: 0.07 },
      onOpus,
      'medium',
      'downgrade',
    ],
    [
      'nothing below the incumbent clears it',
      { micro: 0.6, low: 0.2, high: 0.2 },
      facts({ lastRoute: 'high' }),
      'high',
      'downgrade-pending',
    ],
  ]) {
    const result = run(probabilities, f);
    assert.deepEqual([result.tier, result.reason], [tier, reason], name);
  }
});

const opusWarm = { lastRoute: 'high', servedBy: 'claude-opus-5-6', effort: 'xhigh', tokens: 100_000, output: 4_000 };
const sonnetWarm = served('claude-sonnet-5-6', { tokens: 100_000, output: 4_000, at: T0 }).models;
const unpriced = (fields = {}) =>
  loadConfig({
    userFile: {
      models: {
        mini: {
          id: 'mini-1',
          input: 1,
          cacheRead: 0.1,
          contextWindow: 200_000,
          billing: 'plan',
          efforts: [],
          ...fields,
        },
      },
      routes: { micro: { model: 'mini' } },
    },
  });

test('the downgrade bar from warm Opus at xhigh rises by the cold candidate’s cache write, less its output savings', () =>
  eachRow(
    [
      [
        'a warm candidate keeps the base bar',
        sonnetLow,
        'low',
        facts({ ...opusWarm, extraModels: sonnetWarm }),
        'base',
      ],
      [
        'equal output prices keep the bar without output savings',
        loadConfig({
          userFile: {
            models: { sonnet: { output: 20, cacheRead: 0.2 } },
            routes: { low: { model: 'sonnet', effort: null } },
          },
        }),
        'low',
        facts(opusWarm),
        'without-output-savings',
      ],
      ['cheaper output lowers a cold bar', sonnetLow, 'low', facts(opusWarm), 'lower'],
      ['much cheaper output lowers a cold bar to the base', config, 'micro', facts(opusWarm), 'base'],
      [
        'a missing output price keeps the bar without output savings',
        unpriced(),
        'micro',
        facts(opusWarm),
        'without-output-savings',
      ],
      [
        'a zero output price keeps the bar without output savings',
        unpriced({ output: 0 }),
        'micro',
        facts(opusWarm),
        'without-output-savings',
      ],
    ],
    ([name]) => name,
    ([, cfg, candidate, f, want]) => {
      const p = cfg.policy;
      const bar = (tax) => p.downgradeMass + p.downgradeSlope * (tax / (tax + p.downgradePivotUsd));
      const withoutOutputSavings = bar(
        Math.max(0, switchingTaxUsd(cfg, resolveRoute(cfg, candidate), resolveRoute(cfg, 'high'), f, NOW)),
      );
      const [d] = runTurns(f, [advice(candidate, { [candidate]: 1 })], initialState(), cfg);
      const { threshold } = d.estimate;
      assert.ok(threshold >= p.downgradeMass);
      if (want === 'base') assert.equal(threshold, p.downgradeMass);
      if (want === 'without-output-savings') assert.equal(threshold, withoutOutputSavings);
      if (want === 'lower') assert.ok(threshold > p.downgradeMass && threshold < withoutOutputSavings);
    },
  ));

test('repeated failure escalates one tier and holds, once per signature', () => {
  const failing = facts({ failure: { signature: 'error: tests failed', index: 9 } });
  const turns = runTurns(failing, [
    advice('micro', { micro: 1 }),
    advice('micro', { micro: 1 }),
    advice('micro', { micro: 1 }),
    advice('micro', { micro: 1 }),
  ]);
  assert.deepEqual(
    turns.slice(0, 3).map((t) => t.reason),
    ['escalation', 'hold', 'hold'],
  );
  assert.notEqual(turns[3].reason, 'hold');
  assert.equal(turns[3].state.escalatedSignature, 'error: tests failed');
  assert.equal(turns[0].tier, 'medium');
});

test('escalation goes where escalateTo points and uses a failure without a target only at the top tier', () => {
  const failing = facts({ lastRoute: 'low', failure: { signature: 'sig', index: 9 } });
  const vote = advice('low', { low: 1 });
  for (const [name, incumbent, escalateTo, tier, reason, signature] of [
    ['one tier up by default', 'low', undefined, 'medium', 'escalation', 'sig'],
    ['a chosen tier', 'low', () => 'high', 'high', 'escalation', 'sig'],
    ['no tier helps below the top tier', 'low', () => null, 'low', 'same-tier', null],
    ['at the top tier', 'high', undefined, 'high', 'escalation-exhausted', 'sig'],
  ]) {
    const d = decide({
      config,
      facts: { ...failing, lastRoute: incumbent },
      advice: vote,
      state: initialState(),
      baseline: 'low',
      now: NOW,
      escalateTo,
    });
    assert.deepEqual([d.tier, d.reason, d.state.escalatedSignature], [tier, reason, signature], name);
  }
});

test('fitTier climbs past a window the context would overflow, then looks down, then to the largest window', () => {
  const cases = [
    { tier: 'micro', tokens: 100_000, want: 'micro' },
    { tier: 'micro', tokens: 170_000, want: 'low' },
    { tier: 'high', tokens: 900_000, want: 'high' },
  ];
  for (const { tier, tokens, want } of cases)
    assert.equal(fitTier(smallMicro, tier, tokens), want, `${tier} @ ${tokens}`);
  const cfg = loadConfig({
    userFile: {
      models: { tiny: { ...smallMicro.models.tiny } },
      routes: { high: { model: 'tiny' }, medium: { model: 'tiny' }, micro: { model: 'tiny' } },
    },
  });
  assert.equal(fitTier(cfg, 'high', 500_000), 'low');
  assert.equal(fitTier(cfg, 'micro', 5_000_000), 'low');
});

const ANSWER = advice('low', { low: 1 });
test('the route is left only after more than three classifier failures, or at once on a pause', () =>
  eachRow(
    [
      ['advice ends the streak', 5, { advice: ANSWER, error: null }, { streak: 0, ownModel: false }],
      [
        'a first failure keeps the route',
        undefined,
        { advice: null, error: 'timeout' },
        { streak: 1, ownModel: false },
      ],
      ['the third failure keeps the route', 2, { advice: null, error: 'unreachable' }, { streak: 3, ownModel: false }],
      ['the failure after three leaves it', 3, { advice: null, error: 'malformed' }, { streak: 4, ownModel: true }],
      ['a busy classifier counts', 3, { advice: null, error: 'busy' }, { streak: 4, ownModel: true }],
      ['a pause leaves it at once', 0, { advice: null, error: 'paused' }, { streak: 1, ownModel: true }],
      ['a pinned turn asks nothing', 4, { advice: null, error: null }, { streak: 4, ownModel: false }],
      ['a missing key is not an outage', 4, { advice: null, error: 'missing-key' }, { streak: 4, ownModel: false }],
      [
        'a missing account is not an outage',
        4,
        { advice: null, error: 'missing-account' },
        { streak: 4, ownModel: false },
      ],
    ],
    ([name]) => name,
    ([, streak, result, want]) => assert.deepEqual(adviceOutage(streak, result), want),
  ));

test('the return rule in shadow decides as without it and records the tier that applying it would pick', () => {
  // Leaving a warm Opus at 150k tokens risks a late rewrite: with the rule, a downgrade at mass 0.91 stops at medium.
  const asked = (returnRule) =>
    decide({
      config: loadConfig({ userFile: { policy: { returnRule, downgradeVotes: 1 } } }),
      facts: {
        ...facts({ lastRoute: 'high', tokens: 150_000, servedBy: 'claude-opus-5-6' }),
        requests: 5,
      },
      advice: advice('low', { low: 0.91, high: 0.09 }),
      state: initialState(),
      baseline: 'low',
      now: NOW,
    });
  const [off, apply, shadow] = ['off', 'apply', 'shadow'].map(asked);
  assert.equal(off.tier, 'low');
  assert.equal(apply.tier, 'medium');
  assert.equal(shadow.tier, off.tier);
  assert.equal(shadow.reason, off.reason);
  assert.deepEqual(shadow.estimate.returnRule, { tier: 'medium', reason: 'downgrade' });
  assert.equal(off.estimate.returnRule, undefined);
});
