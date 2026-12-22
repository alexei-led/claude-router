import assert from 'node:assert/strict';
import test from 'node:test';
import { observeAutoFallback } from '../lib/auto-route.mjs';
import { DEFAULTS } from '../lib/config.mjs';
import { bindEffort } from '../lib/effort-override.mjs';
import { effortRoute } from '../lib/effort-route.mjs';

test('an effort override without a valid bound route refuses rather than substituting a model', () => {
  const loop = {
    decision: { model: 'claude-haiku-5-5', effort: 'medium', route: { model: 'haiku', effort: 'medium' } },
    ineligible: [],
    resolutions: {},
  };
  const result = effortRoute({ models: {}, mode: 'balanced' }, loop, {
    effortOverride: { model: 'haiku', id: 'claude-haiku-5-5', from: 'medium', effort: 'high' },
    engineModel: 'claude-haiku-5-5',
    nativeModel: 'claude-haiku-5-5',
    facts: { effort: 'medium' },
  });
  assert.equal(result.decision.reason, 'effort-unavailable');
  assert.equal(result.decision.model, 'claude-haiku-5-5');
  assert.equal(result.decision.route, null);
  assert.equal(result.decision.pinned, true);
  assert.equal(result.hasRoutedDecision, true);
});

test('an effort override may route Opus on a Haiku session without changing normal route state', () => {
  const config = DEFAULTS;
  const binding = bindEffort(config, { model: 'claude-opus-5-6', effort: 'medium' }, 'up');
  const loop = {
    turnId: 'old',
    route: { model: 'haiku', effort: 'high' },
    auto: { sentinel: true },
    state: { sentinel: true },
    ineligible: [],
    resolutions: {},
    held: {},
    decision: { model: 'claude-opus-5-6', effort: 'medium', route: { model: 'opus', effort: 'medium' } },
  };
  const result = effortRoute(config, loop, {
    effortOverride: binding,
    engineModel: 'claude-haiku-5-5',
    nativeModel: 'claude-haiku-5-5',
    now: 1000,
    facts: { turnKey: 'next', effort: 'medium', contextTokens: 1000, models: {}, lastRequest: null },
  });
  assert.equal(result.decision.reason, 'effort-up');
  assert.equal(result.hasRoutedDecision, true);
  assert.equal(result.decision.route.effort, 'high');
  assert.equal(result.route, loop.route);
  assert.equal(result.auto, loop.auto);
  assert.equal(result.state, loop.state);
});

test('a refused effort remains refused on the same turn continuation', () => {
  const loop = { turnId: 'same', decision: { reason: 'effort-unavailable' } };
  assert.equal(effortRoute({}, loop, { turnId: 'same', facts: { turnKey: 'same' }, effortOverride: {} }), loop);
});

test('a held target refuses an effort override', () => {
  const binding = bindEffort(DEFAULTS, { model: 'claude-opus-5-6', effort: 'medium' }, 'up');
  const result = effortRoute(
    DEFAULTS,
    { ineligible: [], resolutions: {}, decision: {} },
    {
      effortOverride: binding,
      nativeModel: 'claude-haiku-5-5',
      held: ['claude-opus-5-6'],
      now: 1000,
      facts: { turnKey: 'held', effort: 'medium', contextTokens: 1000, models: {}, lastRequest: null },
    },
  );
  assert.equal(result.decision.reason, 'effort-unavailable');
});

test('binding steps to the next supported effort when intermediate levels are absent', () => {
  const config = {
    ...DEFAULTS,
    models: { ...DEFAULTS.models, opus: { ...DEFAULTS.models.opus, efforts: ['medium', 'xhigh'] } },
  };
  assert.equal(bindEffort(config, { model: 'claude-opus-5-6', effort: 'medium' }, 'up').effort, 'xhigh');
});

test('Table effort candidates ignore Auto-only exclusions', () => {
  const config = {
    ...DEFAULTS,
    routingEngine: 'table',
    models: { ...DEFAULTS.models, opus: { ...DEFAULTS.models.opus, autoUse: { balanced: 'never' } } },
  };
  const binding = bindEffort(config, { model: 'claude-opus-5-6', effort: 'medium' }, 'up');
  const result = effortRoute(
    config,
    { ineligible: [], resolutions: {}, decision: {} },
    {
      effortOverride: binding,
      nativeModel: 'claude-haiku-5-5',
      now: 1000,
      facts: { turnKey: 'table', effort: 'medium', contextTokens: 1000, models: {}, lastRequest: null },
    },
  );
  assert.equal(result.decision.reason, 'effort-up');
});

test('Auto effort candidates honor Auto-only exclusions', () => {
  const config = {
    ...DEFAULTS,
    routingEngine: 'auto',
    models: { ...DEFAULTS.models, opus: { ...DEFAULTS.models.opus, autoUse: { balanced: 'never' } } },
  };
  const binding = bindEffort(config, { model: 'claude-opus-5-6', effort: 'medium' }, 'up');
  const result = effortRoute(
    config,
    { ineligible: [], resolutions: {}, decision: {} },
    {
      effortOverride: binding,
      nativeModel: 'claude-haiku-5-5',
      now: 1000,
      facts: { turnKey: 'auto', effort: 'medium', contextTokens: 1000, models: {}, lastRequest: null },
    },
  );
  assert.equal(result.decision.reason, 'effort-unavailable');
});

test('resolved snapshots keep the configured request id and honor its allowlist alias', () => {
  const config = {
    ...DEFAULTS,
    models: { ...DEFAULTS.models, haiku: { ...DEFAULTS.models.haiku, id: 'claude-haiku-4-5' } },
  };
  const binding = bindEffort(config, { model: 'claude-haiku-4-5', effort: 'medium' }, 'up');
  const request = effortRoute(
    config,
    {
      ineligible: [],
      resolutions: { 'claude-haiku-4-5': 'claude-haiku-4-5-20251001' },
      decision: {},
    },
    {
      effortOverride: binding,
      nativeModel: 'claude-haiku-4-5',
      availableModels: ['claude-haiku-4-5'],
      now: 1000,
      facts: { turnKey: 'id', effort: 'medium', contextTokens: 1000, models: {}, lastRequest: null },
    },
  );
  assert.equal(request.decision.reason, 'effort-up');
  assert.equal(request.decision.model, 'claude-haiku-4-5');
});

test('a dated resolved ineligible model remains excluded by its base id', () => {
  const config = {
    ...DEFAULTS,
    models: { ...DEFAULTS.models, haiku: { ...DEFAULTS.models.haiku, id: 'claude-haiku-4-5' } },
  };
  const binding = bindEffort(config, { model: 'claude-haiku-4-5', effort: 'medium' }, 'up');
  const excluded = effortRoute(
    config,
    {
      ineligible: ['claude-haiku-4-5'],
      resolutions: { 'claude-haiku-4-5': 'claude-haiku-4-5-20251001' },
      decision: {},
    },
    {
      effortOverride: binding,
      nativeModel: 'claude-haiku-4-5',
      now: 1000,
      facts: { turnKey: 'excluded', effort: 'medium', contextTokens: 1000, models: {}, lastRequest: null },
    },
  );
  assert.equal(excluded.decision.reason, 'effort-unavailable');
  assert.equal(excluded.hasRoutedDecision, true);
});

test('a resolved snapshot does not replace the configured id for effort availability', () => {
  const config = {
    ...DEFAULTS,
    models: { ...DEFAULTS.models, haiku: { ...DEFAULTS.models.haiku, id: 'claude-haiku-4-5' } },
  };
  const binding = bindEffort(config, { model: 'claude-haiku-4-5', effort: 'medium' }, 'up');
  const baseAllowed = effortRoute(
    config,
    { ineligible: [], resolutions: { 'claude-haiku-4-5': 'claude-haiku-4-5-20251001' }, decision: {} },
    {
      effortOverride: binding,
      nativeModel: 'claude-haiku-4-5',
      availableModels: ['default'],
      now: 1,
      facts: { turnKey: 'base-allowed', effort: 'medium', contextTokens: 1000, models: {}, lastRequest: null },
    },
  );
  assert.equal(baseAllowed.decision.reason, 'effort-up');
  const snapshotOnly = effortRoute(
    config,
    { ineligible: [], resolutions: { 'claude-haiku-4-5': 'claude-haiku-4-5-20251001' }, decision: {} },
    {
      effortOverride: binding,
      nativeModel: 'claude-haiku-4-5',
      availableModels: ['claude-haiku-4-5-20251001'],
      now: 1,
      facts: { turnKey: 'snapshot-only', effort: 'medium', contextTokens: 1000, models: {}, lastRequest: null },
    },
  );
  assert.equal(snapshotOnly.decision.reason, 'effort-unavailable');
});

test('a new effort turn restores the prior pin checkpoint and external fallback', async () => {
  const { restoreSavedPin } = await import('../lib/auto-route.mjs');
  const loop = {
    switchedAt: { requests: 9 },
    servedRoute: 'temporary',
    auto: {
      savedPin: { switchedAt: { requests: 3 }, servedRoute: 'before-pin' },
      fallback: {
        switchedAt: { requests: 7 },
        servedRoute: 'fallback',
        incumbent: { model: 'haiku', effort: null },
        incumbentId: 'actual',
        incumbentOrigin: 'external-fallback',
      },
    },
  };
  const restored = restoreSavedPin(loop);
  assert.deepEqual(restored.switchedAt, { requests: 7 });
  assert.equal(restored.servedRoute, 'fallback');
  assert.equal(restored.auto.incumbentId, 'actual');
  assert.equal(restored.auto.savedPin, null);
  assert.equal(restored.auto.fallback, null);
});

test('a first Auto effort substitution preserves the actual model and unknown effort for initialization', () => {
  const config = DEFAULTS;
  const loop = {
    decision: { effortOverride: { model: 'haiku' }, beforeEffort: { model: 'haiku', effort: 'high' } },
  };
  const observed = observeAutoFallback(config, loop, {
    requestedModel: 'claude-haiku-5-5',
    effort: 'high',
    usage: { model: 'claude-sonnet-5-6' },
  });
  assert.deepEqual(observed.decision.beforeEffort, { model: 'claude-sonnet-5-6', effort: null });
  assert.equal(observed.decision.beforeEffortExternal, true);
});
