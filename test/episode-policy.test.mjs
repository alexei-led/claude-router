import assert from 'node:assert/strict';
import test from 'node:test';
import { initialAutoState, proposeAutoRoute } from '../lib/auto-engine.mjs';
import { loadConfig } from '../lib/config.mjs';
import { applyBundledEvidence } from '../lib/evidence-apply.mjs';
import { PROVIDER_DEFAULTS } from '../lib/providers.mjs';
import { observeResponse, resetHistory } from '../lib/route.mjs';
import { advice, T0 } from './helpers.mjs';
import { eachRow } from './table.mjs';

const home = { model: 'sonnet', effort: 'low' };
const away = { model: 'opus', effort: 'medium' };
const config = () =>
  loadConfig({
    userFile: {
      routingEngine: 'auto',
      autoPolicy: 'episode',
      models: {
        sonnet: { capability: { low: 1, high: 2 } },
        opus: { capability: { medium: 2, xhigh: 3 } },
        haiku: { capability: {} },
        fable: { capability: {} },
      },
      policy: { minDwellRequests: 1, downgradeVotes: 1 },
      cache: { mode: 'disabled' },
    },
  });

function reply(cfg, loop, pair, reason, demand, extra = {}) {
  const model = cfg.models[pair.model].id;
  return observeResponse(cfg, loop, {
    requestedModel: model,
    effort: pair.effort,
    now: T0 + loop.requests,
    stopReason: 'end_turn',
    usage: {
      model,
      input_tokens: 1000,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
      output_tokens: 150,
    },
    episodeStep: { reason, demand, first: true, choice: ['micro', 'low', 'medium', 'high'][demand] },
    ...extra,
  });
}
function fixture() {
  const cfg = config();
  let loop = reply(cfg, { requests: 0, models: {}, resolutions: {} }, home, 'startup', 1);
  loop = reply(cfg, loop, { model: 'opus', effort: 'xhigh' }, 'upgrade', 3);
  loop = reply(cfg, loop, away, 'downgrade', 2);
  return {
    config: cfg,
    incumbent: away,
    now: T0 + 100,
    mode: 'balanced',
    advice: advice('low', { low: 1 }),
    state: { ...initialAutoState({ demand: 2 }), turn: 3 },
    contextKnown: true,
    loop,
    facts: {
      ...loop,
      historyMeasured: true,
      contextTokens: 1000,
      dwellAllowed: true,
      downAllowed: true,
      verified: true,
    },
  };
}

test('an adequate effort on the strong model can yield to a verified cheaper working model', () => {
  const input = fixture(),
    before = structuredClone(input);
  const proposal = proposeAutoRoute(input);
  assert.deepEqual(proposal.move.route, home);
  assert.equal(proposal.move.reason, 'episode-return');
  assert.equal(proposal.target.reason, 'episode');
  assert.equal(proposal.state.routedDemand, 1);
  assert.deepEqual(input, before);
  const legacy = proposeAutoRoute({ ...input, config: { ...input.config, autoPolicy: 'session' } });
  assert.equal(legacy.move.route.model, 'opus');
});

test('a rebound below the episode peak cannot send a cheaper return through the upgrade gate', () => {
  const input = fixture();
  input.state = { ...initialAutoState({ demand: 1 }), turn: 4 };
  input.advice = advice('medium', { medium: 1 });
  input.config.policy.upgradeVotes = 1;
  const proposal = proposeAutoRoute(input);
  assert.equal(proposal.demand.level, 2);
  assert.notEqual(proposal.target.reason, 'episode');
  assert.equal(proposal.move.route.model, 'opus');
});

// The return filters the whole catalog itself, so it has its own `max` and Fable guard.
test('an episode return goes to `max` only where the person wrote it', () => {
  const input = fixture();
  const models = {
    ...input.config.models,
    sonnet: { ...input.config.models.sonnet, capability: { low: 0, max: 1 } },
  };
  const returned = (routes) => {
    const cfg = { ...input.config, models, routes: { ...input.config.routes, ...routes } };
    return proposeAutoRoute({ ...input, config: cfg }).move.route.model;
  };
  assert.equal(returned({}), 'opus');
  assert.equal(returned({ low: { model: 'sonnet', effort: 'max' } }), 'sonnet');
});

test('a discretionary episode return waits for every piece of its evidence', () =>
  eachRow(
    Object.entries({
      'no fresh checkpoint': { downAllowed: false },
      'activity shortcut only': { verified: false },
      'short dwell': { dwellAllowed: false },
      progress: { progress: true },
      'tool continuation': { midTurn: true },
      'unmeasured prefix': { historyMeasured: false },
      'near compaction': { contextTokens: 755000 },
      'invalid cursor': { requests: 100 },
      'missing record': { episode: null },
    }),
    ([name]) => name,
    ([, patch]) => {
      const input = fixture();
      const proposal = proposeAutoRoute({ ...input, facts: { ...input.facts, ...patch } });
      assert.notEqual(proposal.target.reason, 'episode');
      assert.equal(proposal.move.route.model, 'opus');
    },
  ));

test('authorization, weak signals and hard failures take precedence over optional returns', () => {
  const input = fixture();
  for (const patch of [
    { pin: 'high' },
    { advice: null },
    { advice: advice('uncertain', { uncertain: 1 }) },
    { advice: advice('low', { low: 0.6, medium: 0.4 }) },
    { changeCause: 'mode' },
    { incumbentOrigin: 'external-fallback' },
    { contextKnown: false },
    { held: ['claude-sonnet-5-6'] },
    { wireHold: { effort: 'medium' } },
  ]) {
    assert.notEqual(proposeAutoRoute({ ...input, ...patch }).target.reason, 'episode');
  }
  const forced = proposeAutoRoute({
    ...input,
    held: ['claude-opus-5-6'],
    facts: { ...input.facts, downAllowed: false },
  });
  assert.equal(forced.move.reason, 'forced');
  const failure = proposeAutoRoute({ ...input, facts: { ...input.facts, failure: { signature: 'repeat', index: 3 } } });
  assert.equal(failure.move.reason, 'escalation');
});
test('a second hard prompt makes the promoted model the worker; tool use does not', () => {
  const { config: cfg } = fixture();
  const start = reply(cfg, { requests: 0, models: {}, resolutions: {} }, home, 'startup', 1);
  const strong = { model: 'opus', effort: 'xhigh' };
  const first = reply(cfg, start, strong, 'upgrade', 3);
  const tool = reply(cfg, first, strong, 'same-route', 3, {
    episodeStep: { reason: 'same-route', demand: 3, first: false, choice: 'high' },
  });
  assert.equal(tool.episode.home, 'claude-sonnet-5-6');
  const sustained = reply(cfg, tool, strong, 'same-route', 3);
  assert.equal(sustained.episode.home, 'claude-opus-5-6');
  assert.equal(sustained.episode.peak, null);
});
test('manual steps, substitutions, incomplete replies and compaction discard return evidence', () => {
  const { config: cfg, loop } = fixture();
  for (const extra of [
    { usage: null },
    { episodeStep: null },
    { stopReason: null },
    { usage: { model: 'substitute' } },
    { episodeStep: { pinned: true, reason: 'pinned', demand: 1 } },
  ])
    assert.ok(!reply(cfg, loop, away, 'same-route', 1, extra).episode);
  assert.ok(!resetHistory(loop).episode);
});

test('episode fits a split micro/low vote only if the pair covers both, in every mode', () => {
  for (const mode of ['cost', 'balanced', 'quality']) {
    const cfg = loadConfig({
      userFile: {
        routingEngine: 'auto',
        mode,
        autoPolicy: 'episode',
        models: { sonnet: { capability: { low: 1, high: 2, xhigh: 2.5 } } },
      },
    });
    const input = {
      config: cfg,
      mode,
      now: T0,
      incumbent: { model: 'sonnet', effort: 'xhigh' },
      startup: true,
      advice: advice('micro', { micro: 0.55, low: 0.4, medium: 0.05 }),
      facts: { models: {}, historyMeasured: false, requests: 0, contextTokens: 1000, dwellAllowed: true },
    };
    const result = proposeAutoRoute(input);
    assert.equal(result.target.reason, 'session');
    assert.deepEqual(
      result.move.route,
      mode === 'cost'
        ? { model: 'haiku', effort: 'high' }
        : { model: 'sonnet', effort: mode === 'balanced' ? 'low' : 'high' },
    );
    const control = proposeAutoRoute({ ...input, config: { ...cfg, autoPolicy: 'session' } });
    assert.notEqual(control.target.reason, 'session');
    assert.notEqual(
      proposeAutoRoute({ ...input, advice: advice('micro', { micro: 0.55, low: 0.1, medium: 0.35 }) }).target.reason,
      'session',
    );
    const spec = cfg.models[result.move.route.model];
    spec.capability[result.move.route.effort] = mode === 'quality' ? 0.5 : 0;
    assert.notEqual(proposeAutoRoute(input).target.reason, 'session');
  }
});

test('episode never invents a Claude route for any provider or mode', () => {
  for (const provider of Object.keys(PROVIDER_DEFAULTS))
    for (const mode of ['cost', 'balanced', 'quality']) {
      const config = applyBundledEvidence(
        loadConfig({ provider, userFile: { routingEngine: 'auto', autoPolicy: 'episode', mode } }),
      );
      const first = config.routes.low;
      const result = proposeAutoRoute({
        ...fixture(),
        config,
        mode,
        incumbent: first,
        nativeModel: config.models[first.model].id,
        startup: true,
        facts: { contextTokens: 1000, models: {}, historyMeasured: false, requests: 0, dwellAllowed: true },
      });
      assert.ok(result.move.route);
      const spec = config.models[result.move.route.model];
      assert.equal(
        spec.efforts.length ? spec.efforts.includes(result.move.route.effort) : result.move.route.effort === null,
        true,
      );
      assert.notEqual(result.target.reason, 'session');
    }
});

test('a held below-demand upgrade leaves the stronger effort pending in adaptive Auto', () => {
  const input = fixture();
  input.incumbent = home;
  input.state = initialAutoState({ demand: 1 });
  input.config.models.opus.capability.low = 2;
  input.advice = advice('high', { high: 1 });
  const result = proposeAutoRoute({ ...input, wireHold: { model: input.config.models.sonnet.id, effort: 'low' } });
  assert.equal(result.target.outcome, 'declared-below-demand');
  assert.deepEqual(result.move.route, { model: 'opus', effort: 'low' });
  assert.equal(result.state.routedDemand, 1);
});

test('an episode return never goes to another account near its limit', () => {
  const input = fixture();
  const models = { ...input.config.models, sonnet: { ...input.config.models.sonnet, account: 'second' } };
  const returned = (planPressure) =>
    proposeAutoRoute({ ...input, config: { ...input.config, models }, facts: { ...input.facts, planPressure } }).move
      .route.model;
  assert.equal(returned(false), 'sonnet');
  assert.equal(returned(['second']), 'opus');
  // Both on one account: the cheaper model is how that account is spared.
  assert.equal(
    proposeAutoRoute({ ...input, facts: { ...input.facts, planPressure: ['plan'] } }).move.route.model,
    'sonnet',
  );
});

// The target Opus runs at whichever effort the ratings reach first.
const stepReason = (capability, planPressure) => {
  const cfg = loadConfig({
    userFile: {
      routingEngine: 'auto',
      autoPolicy: 'episode',
      models: {
        haiku: { capability: {} },
        fable: { capability: {} },
        sonnet: { capability: { low: 1, high: 2, xhigh: 2.5 } },
        opus: { capability },
      },
      policy: { upgradeVotes: 1 },
      cache: { mode: 'disabled' },
    },
  });
  const loop = reply(cfg, { requests: 0, models: {}, resolutions: {} }, home, 'startup', 1);
  return proposeAutoRoute({
    config: cfg,
    incumbent: home,
    now: T0 + 100,
    mode: 'balanced',
    activity: 'code',
    advice: {
      ...advice('high', { high: 1 }),
      activity: { choice: 'code', probabilities: { code: 1 } },
      phase: { choice: 'produce', probabilities: { produce: 1 } },
    },
    state: { ...initialAutoState({ demand: 1 }), turn: 3 },
    contextKnown: true,
    loop,
    facts: {
      ...loop,
      historyMeasured: true,
      contextTokens: 1000,
      dwellAllowed: true,
      downAllowed: true,
      planPressure,
    },
  }).move.reason;
};

test('the effort step comes before Opus at high as well as at xhigh', () => {
  assert.equal(stepReason({ high: 3 }, false), 'effort-step');
  assert.equal(stepReason({ xhigh: 3 }, false), 'effort-step');
  assert.notEqual(stepReason({ medium: 3 }, false), 'effort-step');
});

test('only pressure on the running account stops the effort step', () => {
  const reason = (planPressure) => stepReason({ xhigh: 3 }, planPressure);
  assert.equal(reason(false), 'effort-step');
  assert.equal(reason(['codex-work']), 'effort-step');
  assert.notEqual(reason(['plan']), 'effort-step');
  assert.notEqual(reason(true), 'effort-step');
});
