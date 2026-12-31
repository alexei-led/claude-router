import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { ACTIVITIES, loadConfig, TIERS } from '../lib/config.mjs';
import { decide, initialState } from '../lib/policy.mjs';
import { chooseRoute, continueRoute, emptyLoop } from '../lib/route.mjs';
import { advice, EFFORT_SHARED, T0 } from './helpers.mjs';

// Routing decisions pinned across refactors. Regenerate with UPDATE_GOLDEN=1 node --test test/route-golden.test.mjs
// only for an intended decision change, and say why in the commit.
const FIXTURE = new URL('./fixtures/route-golden.json', import.meta.url);

const NOW = T0 + 1_000_000;
const WARM = NOW - 60_000;
const STALE = NOW - 400_000;
const NATIVE = 'claude-haiku-5-5';
const SONNET = 'claude-sonnet-5-6';
const tiny = {
  id: 'claude-haiku-4-5',
  input: 1,
  output: 5,
  cacheRead: 0.1,
  contextWindow: 200_000,
  billing: 'plan',
  efforts: [],
};
// The record is the 1.5 tier routing, so the configs route with activity routing off; the tests below run the same
// scenarios in the other modes.
// The record was made with this high route.
const OFF = { activityRouting: 'off', routes: { high: { model: 'opus', effort: 'xhigh' } } };
const CONFIGS = {
  defaults: loadConfig({ userFile: OFF }),
  // Window diversity, a route that keeps the session effort and a model with no effort field.
  mixed: loadConfig({
    userFile: {
      ...OFF,
      models: { tiny },
      routes: { ...OFF.routes, micro: { model: 'tiny' }, low: { model: 'sonnet', effort: null } },
    },
  }),
  metered: loadConfig({ userFile: { ...OFF, models: { opus: { billing: 'credits', input: 10 } } } }),
  allCredits: loadConfig({
    userFile: {
      ...OFF,
      models: { opus: { billing: 'credits' }, sonnet: { billing: 'credits' }, haiku: { billing: 'credits' } },
      policy: { cashCapUsd: 0 },
    },
  }),
};

// The cache key a tier's route uses: one cache per effort, except on the models that keep one cache across efforts.
function keyOf(config, tier, sent) {
  const { model, effort } = config.routes[tier];
  const spec = config.models[model];
  const used = spec.efforts.length ? (effort ?? sent) : null;
  return used && !EFFORT_SHARED.includes(spec.id) ? `${spec.id}@${used}` : spec.id;
}

const SHAPES = {
  confident: (c) => ({ [c]: 0.97, uncertain: 0.03 }),
  split: (c) => ({ [c]: 0.8, [TIERS[TIERS.indexOf(c) === 0 ? 1 : TIERS.indexOf(c) - 1]]: 0.2 }),
  weak: (c) => ({ micro: 0.15, low: 0.15, medium: 0.15, high: 0.15, uncertain: 0.15, [c]: 0.4 }),
};
const adviceFor = (choice, shape, continuation = 0) =>
  choice === 'uncertain'
    ? advice('uncertain', { uncertain: 0.9, low: 0.1 }, { continuation })
    : advice(choice, SHAPES[shape](choice), { continuation });

function cacheModels(config, { cache, lastRoute, choice, tokens, effort }) {
  const entry = (at) => ({ lastAt: at, prefixTokens: tokens });
  const warm = {
    none: [],
    incumbent: [[lastRoute, WARM]],
    candidate: [[choice, WARM]],
    both: [
      [lastRoute, WARM],
      [choice, WARM],
    ],
    stale: [[lastRoute, STALE]],
  }[cache];
  return Object.fromEntries(
    warm.filter(([tier]) => TIERS.includes(tier)).map(([tier, at]) => [keyOf(config, tier, effort), entry(at)]),
  );
}

function scenario(config, s) {
  const {
    lastRoute = 'low',
    choice = 'low',
    shape = 'confident',
    prior = false,
    cache = 'incumbent',
    tokens = 20_000,
    output = 1_500,
    effort = 'medium',
    continuation = 0,
    noAdvice = false,
    failure = null,
    pin = null,
    contextKnown = true,
    historyMeasured = true,
    availableModels,
    ineligible = [],
    resolutions = {},
    factsRoute = lastRoute,
    nativeModel = NATIVE,
    activity,
  } = s;
  const state =
    s.state ?? (prior ? { ...initialState(), turn: 1, votes: [{ tier: choice, turn: 1 }] } : initialState());
  const models = s.models ?? cacheModels(config, { cache, lastRoute, choice, tokens, effort });
  const lastRequest = {
    model: config.models[config.routes[lastRoute].model].id,
    tokens,
    outputTokens: output,
    cacheReadTokens: tokens,
    cacheWriteTokens: 0,
    at: WARM,
  };
  const loop = {
    ...emptyLoop(config, nativeModel),
    lastRoute,
    lastActivity: null,
    route: null,
    state,
    models,
    resolutions,
    lastRequest,
    historyMeasured,
    ineligible,
  };
  const facts = {
    lastRoute: factsRoute,
    lastRequest,
    models,
    effort,
    failure,
    contextTokens: tokens,
    continuation: false,
    prompt: 'x',
    turns: [],
    pin: null,
    turnKey: 't',
    historyMeasured,
  };
  const tierAdvice = noAdvice ? null : adviceFor(choice, shape, continuation);
  const input = {
    facts,
    advice: tierAdvice && activity ? { ...tierAdvice, activity } : tierAdvice,
    pin,
    nativeModel,
    now: NOW,
  };
  return { loop, input: { ...input, contextKnown, availableModels } };
}

const record = (loop) => {
  const { tier, reason, model, effort, state, estimate, comparison } = loop.decision;
  return { tier, reason, model, effort, votes: state.votes.length, estimate, comparison, lastRoute: loop.lastRoute };
};

// Each row pins a decision no other row pins. Add one only for a decision these miss.
const BOOM = { signature: 'boom', index: 3 };
const PRIOR = { prior: true };
const BOTH = { prior: true, cache: 'both' };
const cold = (tokens) => ({ prior: true, cache: 'none', tokens });
// [name, config, lastRoute, choice, the rest of the scenario]; the name is the key in the fixture.
const ROUTED = [
  ['defaults micro->low cache-none', 'defaults', 'micro', 'low', { ...PRIOR, cache: 'none' }],
  ['defaults low->low weak', 'defaults', 'low', 'low', { shape: 'weak' }],
  ['defaults low->low context-900000', 'defaults', 'low', 'low', { ...BOTH, tokens: 900_000 }],
  ['defaults low->high split', 'defaults', 'low', 'high', { shape: 'split' }],
  ['defaults low->high weak', 'defaults', 'low', 'high', { shape: 'weak' }],
  ['defaults low->uncertain weak', 'defaults', 'low', 'uncertain', { shape: 'weak' }],
  ['defaults low no-advice', 'defaults', 'low', 'low', { noAdvice: true }],
  ['defaults low escalation', 'defaults', 'low', 'micro', { failure: BOOM }],
  ['defaults low hold', 'defaults', 'low', 'micro', { state: { ...initialState(), turn: 1, holdUntilTurn: 3 } }],
  ['defaults high->low weak', 'defaults', 'high', 'low', { shape: 'weak' }],
  ['defaults high->low cache-none', 'defaults', 'high', 'low', { ...PRIOR, cache: 'none' }],
  ['defaults high->low continuation', 'defaults', 'high', 'low', { ...PRIOR, continuation: 0.9 }],
  ['defaults high escalation', 'defaults', 'high', 'micro', { failure: BOOM }],
  ['mixed micro->low split prior-vote', 'mixed', 'micro', 'low', { ...PRIOR, shape: 'split' }],
  ['mixed micro escalation', 'mixed', 'micro', 'micro', { failure: BOOM }],
  ['mixed low->micro split prior-vote', 'mixed', 'low', 'micro', { ...PRIOR, shape: 'split' }],
  ['mixed low pin-micro large', 'mixed', 'low', 'micro', { pin: 'micro', tokens: 600_000 }],
  ['mixed low->low weak', 'mixed', 'low', 'low', { shape: 'weak' }],
  ['mixed low->medium confident', 'mixed', 'low', 'medium', {}],
  ['mixed low->high cache-stale', 'mixed', 'low', 'high', { ...PRIOR, cache: 'stale' }],
  ['mixed low->uncertain weak', 'mixed', 'low', 'uncertain', { shape: 'weak' }],
  ['mixed low no-advice', 'mixed', 'low', 'low', { noAdvice: true }],
  ['mixed low hold', 'mixed', 'low', 'micro', { state: { ...initialState(), turn: 1, holdUntilTurn: 3 } }],
  ['mixed high->low context-900000', 'mixed', 'high', 'low', { ...BOTH, tokens: 900_000 }],
  ['mixed high->low continuation', 'mixed', 'high', 'low', { ...PRIOR, continuation: 0.9 }],
  ['mixed high escalation', 'mixed', 'high', 'micro', { failure: BOOM }],
  // A route that keeps the session effort: none, and a token budget.
  ['mixed effort-null high->low cache-both', 'mixed', 'high', 'low', { ...BOTH, effort: null, tokens: 150_000 }],
  ['mixed effort-2000 high->low cache-both', 'mixed', 'high', 'low', { ...BOTH, effort: 2000, tokens: 150_000 }],
  // Credits billing: a cold write above the cap is blocked.
  ['metered micro->low cache-none context-20000', 'metered', 'micro', 'low', cold(20_000)],
  ['metered low->low cache-none context-20000', 'metered', 'low', 'low', cold(20_000)],
  ['metered low->high cache-none context-20000', 'metered', 'low', 'high', cold(20_000)],
  ['metered medium->high cache-none context-150000', 'metered', 'medium', 'high', cold(150_000)],
  ['metered high->low cache-none context-20000', 'metered', 'high', 'low', cold(20_000)],
  ['metered medium escalation', 'metered', 'medium', 'low', { failure: BOOM, tokens: 150_000 }],
  ['metered high escalation', 'metered', 'high', 'low', { failure: BOOM, tokens: 150_000 }],
  ['allCredits micro escalation', 'allCredits', 'micro', 'low', { failure: BOOM }],
  ['allCredits low->high', 'allCredits', 'low', 'high', PRIOR],
  ['allCredits low->micro', 'allCredits', 'low', 'micro', PRIOR],
  ['allCredits medium->high', 'allCredits', 'medium', 'high', PRIOR],
  ['allCredits high->high', 'allCredits', 'high', 'high', PRIOR],
  ['allCredits high escalation', 'allCredits', 'high', 'low', { failure: BOOM }],
  // A history with no measured reply yet.
  ['mixed fresh-history low->micro', 'mixed', 'low', 'micro', { cache: 'none', historyMeasured: false }],
  // Context the router cannot measure: no switch is priced.
  ['mixed low->micro known-false measured-true', 'mixed', 'low', 'micro', { ...BOTH, contextKnown: false }],
  // Models the session cannot use.
  [
    'mixed available-haiku low->high',
    'mixed',
    'low',
    'high',
    { ...BOTH, availableModels: ['haiku'], nativeModel: SONNET },
  ],
  [
    'mixed available-default low->high',
    'mixed',
    'low',
    'high',
    { ...BOTH, availableModels: ['default'], nativeModel: SONNET },
  ],
  [
    'mixed ineligible-opus low->high',
    'mixed',
    'low',
    'high',
    { ...BOTH, ineligible: ['claude-opus-5-6'], nativeModel: SONNET },
  ],
  // A served snapshot id: its warm cache prices under the resolved id.
  [
    'defaults resolved-snapshot high->medium',
    'defaults',
    'high',
    'medium',
    {
      ...PRIOR,
      tokens: 150_000,
      resolutions: { 'claude-opus-5-6': 'claude-opus-5-6-20260101' },
      models: {
        'claude-opus-5-6-20260101': { lastAt: WARM, prefixTokens: 150_000 },
        'claude-haiku-5-5': { lastAt: WARM, prefixTokens: 150_000 },
      },
    },
  ],
];
// A tool continuation of a turn pinned to `tier`.
const CONTINUED = [
  ['defaults continue pin-low same', 'defaults', 'low', { contextTokens: 20_000, contextKnown: true }],
  [
    'defaults continue pin-low unavailable',
    'defaults',
    'low',
    { contextTokens: 20_000, contextKnown: true, availableModels: ['sonnet'] },
  ],
  ['mixed continue pin-micro grown', 'mixed', 'micro', { contextTokens: 600_000, contextKnown: true }],
  ['mixed continue pin-micro grown-unknown', 'mixed', 'micro', { contextTokens: 600_000, contextKnown: false }],
];
// The session model a fresh loop starts from.
const STARTED = [
  ['mixed empty-loop claude-opus-5-6', 'mixed', 'claude-opus-5-6'],
  ['mixed empty-loop claude-haiku-5-5', 'mixed', 'claude-haiku-5-5'],
];
// decide() on its own, with the default costs.
const DECIDED = [
  ['decide micro->low', 'micro', 'low'],
  ['decide low->low', 'low', 'low'],
  ['decide low->high', 'low', 'high'],
  ['decide high->low', 'high', 'low'],
];

// `configs` and `activity` (an activity answer added to every advice) run the same scenarios in another mode.
function scenarios({ configs = CONFIGS, activity } = {}) {
  const out = {};
  for (const [name, configName, lastRoute, choice, rest] of ROUTED) {
    const config = configs[configName];
    const { loop, input } = scenario(config, { ...rest, lastRoute, choice, activity });
    out[name] = record(chooseRoute(config, loop, input));
  }
  for (const [name, configName, tier, extra] of CONTINUED) {
    const config = configs[configName];
    const { loop, input } = scenario(config, { lastRoute: 'low', choice: tier, pin: tier, activity });
    const chosen = chooseRoute(config, loop, input);
    out[name] = record(continueRoute(config, chosen, { nativeModel: NATIVE, effort: 'medium', ...extra }));
  }
  for (const [name, configName, model] of STARTED)
    out[name] = { lastRoute: emptyLoop(configs[configName], model).lastRoute };
  for (const [name, lastRoute, choice] of DECIDED) {
    const config = configs.defaults;
    const { input } = scenario(config, { lastRoute, choice, ...BOTH, tokens: 150_000, activity });
    const state = { ...initialState(), turn: 1, votes: [{ tier: choice, turn: 1 }] };
    const d = decide({ config, facts: input.facts, advice: input.advice, state, baseline: 'low', now: NOW });
    out[name] = { tier: d.tier, reason: d.reason, votes: d.state.votes.length, estimate: d.estimate };
  }
  return out;
}

// Rounded so float noise in the last bits of a price does not count as a change; JSON drops undefined fields.
const normalize = (value) =>
  JSON.parse(JSON.stringify(value, (_, v) => (typeof v === 'number' ? Math.round(v * 1e9) / 1e9 : v)));

const current = normalize(scenarios());
if (process.env.UPDATE_GOLDEN === '1') {
  const lines = Object.entries(current).map(([name, value]) => `  ${JSON.stringify(name)}: ${JSON.stringify(value)}`);
  writeFileSync(FIXTURE, `{\n${lines.join(',\n')}\n}\n`);
}
const golden = JSON.parse(readFileSync(FIXTURE, 'utf8'));

test('every golden scenario decides the same tier, reason, model, effort, estimate and comparison', () => {
  assert.deepEqual(Object.keys(current), Object.keys(golden));
  for (const [name, expected] of Object.entries(golden)) assert.deepEqual(current[name], expected, name);
});

const inMode = (activityRouting, extra = () => ({})) =>
  Object.fromEntries(Object.entries(CONFIGS).map(([name, c]) => [name, { ...c, activityRouting, ...extra(c) }]));
const label = (choice) => ({ choice, probabilities: { [choice]: 0.9, uncertain: 0.1 } });
const LABELS = ['code', 'ops', 'docs', 'explore', 'uncertain'].map(label);

test('off ignores the activity answer and decides as recorded', () => {
  for (const activity of LABELS) {
    const off = normalize(scenarios({ configs: inMode('off'), activity }));
    for (const [name, expected] of Object.entries(golden))
      assert.deepEqual(off[name], expected, `${activity.choice}: ${name}`);
  }
});

test('on with overrides equal to the base routes decides as recorded: equal routes never switch', () => {
  const flat = (c) => ({ activities: Object.fromEntries(ACTIVITIES.map((a) => [a, { ...c.routes }])) });
  for (const activity of LABELS) {
    const on = normalize(scenarios({ configs: inMode('on', flat), activity }));
    for (const [name, expected] of Object.entries(golden))
      assert.deepEqual(on[name], expected, `${activity.choice}: ${name}`);
  }
});

// `on`, the default, also finds the session model among the overrides. Without an activity answer it decides
// as recorded, except that a Haiku session on routes without Haiku starts at the ops cell. A fallback never takes the
// Sonnet cell's `code` label for a turn without one.
test('on without an activity answer decides as recorded, except where the session model is an override model', () => {
  const on = normalize(scenarios({ configs: inMode('on') }));
  const differs = Object.keys(golden).filter((name) => !isDeepStrictEqual(on[name], golden[name]));
  assert.deepEqual(differs, ['mixed empty-loop claude-haiku-5-5']);
  assert.equal(on['mixed empty-loop claude-haiku-5-5'].lastRoute, 'medium');
});
