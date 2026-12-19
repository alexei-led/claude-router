import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULTS } from '../lib/config.mjs';
import { routeCacheKey } from '../lib/cost.mjs';
import { episodeCost } from '../lib/episode-cost.mjs';

const from = { model: 'opus', effort: 'high' },
  to = { model: 'sonnet', effort: 'high' },
  now = 1_000_000;
const facts = {
  contextTokens: 100_000,
  requests: 10,
  models: {
    [routeCacheKey(DEFAULTS, from)]: { prefixTokens: 100_000, lastAt: now, requests: 9 },
    [routeCacheKey(DEFAULTS, to)]: { prefixTokens: 100_000, lastAt: now, requests: 9 },
  },
};
const calc = (patch = {}, config = DEFAULTS) =>
  episodeCost(config, { from, to, facts, now, horizon: 40, outputTokens: 178, ...patch });
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);

test('Stage 6 public aggregate direction: apparent saving reverses with cold re-entry', () => {
  const result = calc();
  assert.equal(result.status, 'keep');
  assert.ok(result.noReturnUsd < 0);
  assert.ok(result.coldReentryUsd > 0);
  // Public Stage 6 B: no-reentry difference -$0.4711, then +$0.7576 for re-entry.
  assert.ok(Math.abs(result.noReturnUsd - -0.4711) < 0.0002);
  near(result.noReturnUsd, -0.4712);
  near(result.coldReentryUsd, 0.3088);
});

test('a positive synthetic case beats stay even with no output and disabled caching', () => {
  const result = calc({ outputTokens: 100_000 }, { ...DEFAULTS, cache: { ...DEFAULTS.cache, mode: 'disabled' } });
  assert.equal(result.status, 'favorable');
  assert.ok(result.shortColdReentryUsd < 0);
  assert.ok(result.coldReentryUsd < 0);
});

test('cold entry is charged once and uncertain lookback cannot get a free warm prefix', () => {
  const cold = { ...facts, models: { [routeCacheKey(DEFAULTS, from)]: facts.models[routeCacheKey(DEFAULTS, from)] } };
  const result = calc({ facts: cold, horizon: 1, outputTokens: 0 });
  const expected = (100_000 * (DEFAULTS.models.sonnet.input * 2 - DEFAULTS.models.opus.cacheRead)) / 1e6;
  near(result.noReturnUsd, expected);
  const key = routeCacheKey(DEFAULTS, to);
  const missing = { ...facts, models: { ...facts.models, [key]: { prefixTokens: 100_000, lastAt: now } } };
  near(calc({ facts: missing, horizon: 1, outputTokens: 0 }).noReturnUsd, expected);
});

test('invalid/ambiguous inputs and unsupported cache or price return unknown', () => {
  for (const patch of [
    { horizon: null },
    { horizon: 0 },
    { horizon: 65 },
    { outputTokens: null },
    { now: NaN },
    { to: { model: 'sonnet', effort: null } },
    { facts: {} },
  ])
    assert.equal(calc(patch).status, 'unknown');
  const noPrice = { ...DEFAULTS, models: { ...DEFAULTS.models, sonnet: { ...DEFAULTS.models.sonnet, output: 0 } } };
  assert.equal(calc({}, noPrice).status, 'unknown');
  const automatic = { ...DEFAULTS, cache: { ...DEFAULTS.cache, mode: 'automatic' } };
  assert.equal(calc({}, automatic).status, 'unknown');
});

test('disabled caches have no re-entry premium; shared effort caches cannot be charged twice', () => {
  const disabled = { ...DEFAULTS, cache: { ...DEFAULTS.cache, mode: 'disabled' } };
  const noCache = calc({ horizon: 3 }, disabled);
  near(noCache.noReturnUsd, noCache.coldReentryUsd);
  const same = calc({ from: { model: 'sonnet', effort: 'high' }, to: { model: 'sonnet', effort: 'medium' } });
  near(same.noReturnUsd, same.coldReentryUsd);
  assert.equal(same.status, 'keep');
});

test('partial and expired entries, lookback, and shorter work are distinct', () => {
  const key = routeCacheKey(DEFAULTS, to);
  const partial = { ...facts, models: { ...facts.models, [key]: { prefixTokens: 25_000, lastAt: now, requests: 9 } } };
  const warm = calc({ facts: partial, horizon: 1, outputTokens: 0 });
  const expected =
    (25_000 * DEFAULTS.models.sonnet.cacheRead +
      75_000 * DEFAULTS.models.sonnet.input * 2 -
      100_000 * DEFAULTS.models.opus.cacheRead) /
    1e6;
  near(warm.noReturnUsd, expected);
  const expired = {
    ...partial,
    models: { ...partial.models, [key]: { ...partial.models[key], lastAt: now - 300_000 } },
  };
  assert.ok(calc({ facts: expired, horizon: 1, outputTokens: 0 }).noReturnUsd > warm.noReturnUsd);
  const away = { ...partial, models: { ...partial.models, [key]: { ...partial.models[key], requests: 3 } } };
  assert.ok(calc({ facts: away, horizon: 1, outputTokens: 0 }).noReturnUsd > warm.noReturnUsd);
  assert.ok(calc().shortColdReentryUsd > 0);
});

test('unattested scope, corrupt cache parameters and inconsistent facts return unknown', () => {
  for (const cache of [
    { ...DEFAULTS.cache, effortScope: 'unknown' },
    { ...DEFAULTS.cache, effortScope: undefined },
    { ...DEFAULTS.cache, writeMultiplier: {} },
    { ...DEFAULTS.cache, writeMultiplier: { '5m': 0 } },
    { ...DEFAULTS.cache, ttlMs: {} },
    { ...DEFAULTS.cache, lookbackRequests: -1 },
  ])
    assert.equal(calc({}, { ...DEFAULTS, cache }).status, 'unknown');
  const key = routeCacheKey(DEFAULTS, to);
  for (const state of [
    { prefixTokens: 100, lastAt: now + 1, requests: 9 },
    { prefixTokens: 100, lastAt: now, requests: 11 },
    { prefixTokens: 100, lastAt: now, requests: 9, ttl: 'invalid' },
  ])
    assert.equal(calc({ facts: { ...facts, models: { ...facts.models, [key]: state } } }).status, 'unknown');
});

test('no effort field on an effort-bearing model is never silently clamped', () => {
  assert.equal(calc({ from: { model: 'opus', effort: 0 } }).status, 'unknown');
  assert.equal(calc({ to: { model: 'sonnet', effort: 'invalid' } }).status, 'unknown');
  assert.equal(calc({ to: { model: 'sonnet' } }).status, 'unknown');
});

test('effort-separated caches add a cold re-entry while shared caches do not', () => {
  const config = { ...DEFAULTS, effortSplitsCache: true };
  const a = { model: 'sonnet', effort: 'high' },
    b = { model: 'sonnet', effort: 'medium' };
  const state = { prefixTokens: 100_000, lastAt: now, requests: 9 };
  const splitFacts = { ...facts, models: { [routeCacheKey(config, a)]: state, [routeCacheKey(config, b)]: state } };
  const result = calc({ from: a, to: b, facts: splitFacts, horizon: 1, outputTokens: 0 }, config);
  near(result.noReturnUsd, 0);
  near(result.coldReentryUsd, 0.39);
  assert.equal(result.status, 'keep');
});

test('the function is deterministic and never mutates caller facts', () => {
  const before = structuredClone(facts);
  assert.deepEqual(calc(), calc());
  assert.deepEqual(facts, before);
  for (const field of ['input', 'cacheRead', 'output']) {
    const bad = {
      ...DEFAULTS,
      models: { ...DEFAULTS.models, sonnet: { ...DEFAULTS.models.sonnet, [field]: undefined } },
    };
    assert.equal(calc({}, bad).status, 'unknown', field);
  }
});

test('a large past answer cannot hide a cold start and a short next reply', () => {
  const cost = calc({ outputTokens: 100000 });
  assert.equal(cost.status, 'keep');
  assert.ok(cost.expiryUsd > 0);
});
