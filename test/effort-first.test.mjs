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

for (const [name, update, accepted] of [
  ['waits while only the hold keeps out a lower adequate effort', () => {}, 3],
  ['is accepted when no lower effort is rated', ({ config }) => delete config.models.opus.capability.medium, 2],
  ['is accepted when the lower effort is too weak', ({ config }) => (config.models.opus.capability.medium = 1), 2],
  ['is accepted in classic Auto', ({ config }) => (config.autoPolicy = 'classic'), 2],
  [
    'is accepted when nobody voted for it',
    (input) => Object.assign(input, { state: initialAutoState({ demand: 2, routedDemand: 3 }), advice: null }),
    2,
  ],
])
  test(`a lower demand at a held effort ${name}`, () => {
    const input = { ...downgrade(), wireHold: { model: 'claude-opus-5-5', effort: 'xhigh' } };
    input.config.models = { opus: input.config.models.opus };
    update(input);
    const result = proposeAutoRoute(input);
    assert.deepEqual(result.move.route, high);
    assert.equal(result.demand.level, 2);
    assert.equal(result.state.routedDemand, accepted);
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

// A voted drop that waits stays through a decision without evidence for it, unless that decision lowers the effort.
for (const [name, update, move, accepted] of [
  ['without advice', (input) => (input.advice = null), 'same-route', 3],
  ['with an uncertain answer', (input) => (input.advice = advice('uncertain', { uncertain: 1 })), 'same-route', 3],
  [
    'during a recovery hold',
    ({ config, state }) => {
      config.models.opus.capability = { xhigh: 3 };
      Object.assign(state, { turn: 2, holdUntilTurn: 5 });
    },
    'same-route',
    3,
  ],
  [
    'that no vote asked for',
    (input) => {
      delete input.state.dropWaits;
      input.advice = null;
    },
    'same-route',
    2,
  ],
  [
    'on the same route after a fallback',
    (input) => Object.assign(input, { incumbentOrigin: 'external-fallback' }),
    'same-route',
    3,
  ],
  [
    'after a fallback that ran below the accepted demand',
    (input) => {
      input.config.models.opus.capability.xhigh = 2.5;
      Object.assign(input, { incumbentOrigin: 'external-fallback' });
    },
    'same-route',
    2,
  ],
  [
    'on a reentry at the same effort',
    (input) => {
      input.config.models.haiku = { ...input.config.models.haiku, efforts: ['xhigh'], capability: { xhigh: 3 } };
      Object.assign(input, { advice: null, incumbentOrigin: 'external-fallback' });
    },
    'reentry',
    3,
  ],
  [
    'on a reentry at a lower effort',
    (input) => {
      input.config.models.haiku = { ...input.config.models.haiku, efforts: ['high'], capability: { high: 3 } };
      Object.assign(input, { advice: null, incumbentOrigin: 'external-fallback' });
    },
    'reentry',
    2,
  ],
])
  test(`a waiting drop ${name}`, () => {
    const input = downgrade();
    if (move === 'same-route') input.config.models = { opus: input.config.models.opus };
    input.state = { ...initialAutoState({ demand: 2, routedDemand: 3 }), dropWaits: true };
    update(input);
    const result = proposeAutoRoute(input);
    assert.equal(result.move.reason, move);
    assert.equal(result.state.routedDemand, accepted);
  });

// Whole turns, because a rule that is right for one decision can leave a state that blocks the next one.
const on = (activity, level, p = 0.99, extra = {}) => {
  const other = { high: 'medium', medium: 'low', low: 'micro' }[level];
  const signal = advice(level, { [level]: p, [other]: 1 - p }, { continuation: 1 });
  return {
    activity,
    advice: { ...signal, activity: { choice: activity, probabilities: { [activity]: 1 } } },
    ...extra,
  };
};
const closed = { facts: { dwellAllowed: false } };
const review = { facts: { midTurn: true }, wireHold: true };
const by = (code, docs) => ({ code, docs, default: code });
for (const {
  name,
  models,
  from,
  to,
  turns,
  mode = 'balanced',
  contextTokens = 1000,
  state,
  votes = 1,
  autoPolicy = 'effort-first',
} of [
  {
    name: 'a drop held by a gate still lowers the effort of a route rated no higher than it',
    models: { opus: { medium: 2, xhigh: by(3, 2) } },
    from: high,
    to: low,
    turns: [
      on('code', 'high'),
      on('docs', 'medium', 0.99, closed),
      on('docs', 'medium', 0.99, closed),
      on('docs', 'medium'),
    ],
  },
  {
    name: 'hard new work after a held drop moves up',
    models: { sonnet: { low: 1, high: by(3, 2), xhigh: 3 } },
    from: { model: 'sonnet', effort: 'high' },
    to: { model: 'sonnet', effort: 'xhigh' },
    turns: [
      ...[on('code', 'high'), on('docs', 'low', 0.99, closed), on('docs', 'low', 0.99, { ...closed, ...review })],
      ...[on('docs', 'high'), on('docs', 'high')],
    ],
  },
  {
    name: 'hard new work after a start rated above its demand moves up',
    models: { opus: { medium: 2, xhigh: by(3, 2) }, sonnet: { xhigh: by(2, 3) } },
    from: high,
    to: { model: 'sonnet', effort: 'xhigh' },
    state: initialAutoState({ demand: 2, routedDemand: 3 }),
    votes: 2,
    turns: [on('code', 'medium', 0.85, closed), on('docs', 'high'), on('docs', 'high'), on('docs', 'high')],
  },
  {
    name: 'new work short of the quality margin moves up',
    models: { opus: { medium: by(2, 1.5), xhigh: by(3, 2) }, sonnet: { xhigh: by(2, 2.5) } },
    mode: 'quality',
    from: high,
    to: { model: 'sonnet', effort: 'xhigh' },
    turns: [
      on('code', 'high'),
      on('docs', 'low', 0.99, closed),
      on('docs', 'medium', 0.99, closed),
      on('docs', 'medium'),
      on('docs', 'medium'),
    ],
  },
  {
    name: 'hard new work adds up below the bar at a large context',
    models: { sonnet: { medium: by(3, 2) }, opus: { xhigh: 3 } },
    contextTokens: 600_000,
    from: { model: 'sonnet', effort: 'medium' },
    to: high,
    turns: [on('code', 'high'), on('docs', 'high', 0.84), on('docs', 'high', 0.84)],
  },
  {
    name: 'new work that needs a stronger route is no downgrade, although its demand is lower',
    models: { sonnet: { xhigh: by(3, 1) }, opus: { medium: 2, xhigh: 3 } },
    from: { model: 'sonnet', effort: 'xhigh' },
    to: low,
    turns: [on('code', 'high'), ...Array(3).fill(on('docs', 'medium', 0.99, { facts: { downAllowed: false } }))],
  },
  {
    name: 'a drop outlives an easy answer on the return from a fallback',
    models: { sonnet: { low: 1, medium: 2, xhigh: 3 } },
    from: { model: 'sonnet', effort: 'xhigh' },
    to: { model: 'sonnet', effort: 'low' },
    turns: [
      on('code', 'low', 0.99, closed),
      on('code', 'low', 0.99, { incumbentOrigin: 'external-fallback' }),
      on('code', 'low'),
    ],
  },
  {
    name: 'a weak answer that carries a drop to a stronger route still moves it',
    models: { sonnet: { xhigh: by(3, 1) }, opus: { medium: 2, xhigh: 3 } },
    contextTokens: 100_000,
    from: { model: 'sonnet', effort: 'xhigh' },
    to: low,
    turns: [on('code', 'high'), ...Array(2).fill(on('docs', 'medium', 0.62))],
  },
  {
    name: 'a mode change to quality moves a route that falls short at once',
    models: { sonnet: { medium: 2 }, opus: { medium: 2, xhigh: 3 } },
    mode: 'quality',
    contextTokens: 600_000,
    state: initialAutoState({ demand: 2 }),
    from: { model: 'sonnet', effort: 'medium' },
    to: high,
    turns: [on('code', 'medium', 0.55, { changeCause: 'mode' })],
  },
  {
    name: 'answers for a route that falls short add up across a held tool step with other work',
    models: { sonnet: { medium: by(2, 1), xhigh: by(3, 1) }, opus: { medium: 2 } },
    contextTokens: 600_000,
    state: { ...initialAutoState({ demand: 2, routedDemand: 3 }), dropWaits: true },
    from: { model: 'sonnet', effort: 'xhigh' },
    to: low,
    turns: [
      on('docs', 'medium', 0.84, closed),
      on('code', 'medium', 0.84, { ...closed, continuation: true, wireHold: true }),
      on('docs', 'medium', 0.84, closed),
    ],
  },
  {
    name: 'an answer counted for a route that falls short does not count for a higher demand',
    models: { sonnet: { low: by(2, 1) }, opus: { medium: 2, xhigh: 3 } },
    contextTokens: 600_000,
    state: initialAutoState({ demand: 2 }),
    from: { model: 'sonnet', effort: 'low' },
    to: { model: 'sonnet', effort: 'low' },
    turns: [on('docs', 'medium', 0.84), on('docs', 'high', 0.84)],
  },
  {
    name: 'a drop outlives a move that a full context forces on a held tool step',
    models: { sonnet: { medium: 2, xhigh: 3 }, opus: { medium: 2, xhigh: 3 } },
    from: { model: 'sonnet', effort: 'xhigh' },
    to: low,
    turns: [
      on('code', 'medium', 0.99, closed),
      on('code', 'medium', 0.99, { ineligible: 'claude-sonnet-5-6', continuation: true, wireHold: true }),
      on('code', 'medium'),
    ],
  },
  {
    name: 'answers for a route that falls short add up across reviews that cannot send the right effort',
    models: { sonnet: { xhigh: by(3, 2) }, opus: { high: 3, xhigh: 3 } },
    contextTokens: 600_000,
    from: { model: 'sonnet', effort: 'xhigh' },
    to: { model: 'opus', effort: 'high' },
    votes: 2,
    turns: [on('docs', 'high', 0.84), on('docs', 'high', 0.84, review), on('docs', 'high', 0.84)],
  },
  ...[
    { votes: 1, autoPolicy: 'effort-first' },
    { votes: 2, autoPolicy: 'effort-first' },
    { votes: 2, autoPolicy: 'classic' },
  ].map(({ votes, autoPolicy }) => ({
    name: `a review on a held tool step leaves a move that needs a lower effort to the next turn: ${autoPolicy}, ${votes} votes`,
    autoPolicy,
    models: { sonnet: { xhigh: by(3, 1) }, opus: { medium: 2, xhigh: 3 } },
    from: { model: 'sonnet', effort: 'xhigh' },
    to: low,
    votes,
    turns: [
      on('code', 'medium', 0.99, closed),
      on('docs', 'medium', 0.99, { facts: { ...closed.facts, ...review.facts }, wireHold: true }),
      on('docs', 'medium'),
    ],
  })),
  {
    name: 'an answer counted for one demand does not count for a higher one',
    models: { sonnet: { low: by(1, 2) }, opus: { xhigh: 3 } },
    contextTokens: 600_000,
    state: initialAutoState({ demand: 1 }),
    from: { model: 'sonnet', effort: 'low' },
    to: { model: 'sonnet', effort: 'low' },
    turns: [on('code', 'medium', 0.84), on('docs', 'medium', 0.84, { continuation: true }), on('docs', 'high', 0.84)],
  },
  {
    name: 'hard answers add up across a review on a held tool step',
    models: { sonnet: { medium: 2 }, opus: { medium: 2, xhigh: 3 } },
    contextTokens: 600_000,
    state: initialAutoState({ demand: 2 }),
    from: { model: 'sonnet', effort: 'medium' },
    to: high,
    turns: [on('code', 'high', 0.84), on('code', 'high', 0.84, review), on('code', 'high', 0.84)],
  },
])
  test(name, () => {
    const base = fixture({ mode });
    base.config.autoPolicy = autoPolicy;
    base.config.policy = { ...base.config.policy, upgradeVotes: votes, downgradeVotes: votes };
    const spec = (alias) => {
      const known = {
        ...base.config.models[alias],
        ...{ sonnet: { ...base.config.models.haiku, id: 'claude-sonnet-5-6' } }[alias],
      };
      return { ...known, contextWindow: 1_000_000, efforts: Object.keys(models[alias]), capability: models[alias] };
    };
    base.config.models = Object.fromEntries(Object.keys(models).map((alias) => [alias, spec(alias)]));
    let last = { state: state ?? initialAutoState({ demand: 3 }), incumbent: from };
    const seen = turns.map(({ wireHold, facts, ineligible, ...turn }) => {
      const result = proposeAutoRoute({
        ...base,
        ...last,
        ...turn,
        facts: { ...base.facts, contextTokens, ...facts, ...(ineligible ? { ineligible: [ineligible] } : {}) },
        ...(wireHold
          ? { wireHold: { model: base.config.models[last.incumbent.model].id, effort: last.incumbent.effort } }
          : {}),
      });
      last = { state: result.state, incumbent: result.move.route };
      return `${result.move.route.model}@${result.move.route.effort} ${result.move.reason}`;
    });
    assert.deepEqual(last.incumbent, to, seen.join(', '));
  });
