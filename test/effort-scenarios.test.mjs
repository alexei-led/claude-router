import assert from 'node:assert/strict';
import test from 'node:test';
import { compareScenarios } from '../experiments/adaptive/effort-scenarios.mjs';
import { DEFAULTS } from '../lib/config.mjs';
import { routeCacheKey } from '../lib/cost.mjs';

const now = 1_000_000;
const sonnet = { model: 'sonnet', effort: 'high' };
const haiku = { model: 'haiku', effort: 'high' };
const zero = { min: 0, max: 0 };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
function request(
  config,
  route,
  { tokens = 100_000, prefix = tokens, away = 1, age = 0, uncertainPrefix = false } = {},
) {
  const key = routeCacheKey(config, route);
  return {
    route,
    at: now,
    output: zero,
    uncertainPrefix,
    facts: {
      contextTokens: tokens,
      requests: 20,
      models: {
        [key]: { prefixTokens: prefix, lastAt: now - age, requests: 20 - away },
      },
    },
  };
}
function scenario(stay, change, extra = zero) {
  return { horizon: stay.length, stay: { requests: stay, other: zero }, change: { requests: change, other: extra } };
}
const compare = (s, config = DEFAULTS) => compareScenarios(config, [s]);

test('warm, partial, cold and requests away use independent price arithmetic', () => {
  const model = DEFAULTS.models.sonnet;
  const cache = DEFAULTS.cache;
  const write = Math.max(...Object.values(cache.writeMultiplier));
  for (const away of [1, 3, 6, 10, 20]) {
    const s = scenario([request(DEFAULTS, sonnet, { away, prefix: 40_000 })], [request(DEFAULTS, sonnet)]);
    const result = compare(s).scenarios[0].stay;
    near(result.min, (40_000 * model.cacheRead + 60_000 * model.input) / 1e6);
    near(
      result.max,
      away <= cache.lookbackRequests
        ? (40_000 * model.cacheRead + 60_000 * model.input * write) / 1e6
        : (100_000 * model.input * write) / 1e6,
    );
  }
});

test('duration, context, compaction and unknown prefix vary independently', () => {
  const model = DEFAULTS.models.sonnet;
  const make = (opts) =>
    compare(scenario([request(DEFAULTS, sonnet, opts)], [request(DEFAULTS, sonnet)])).scenarios[0].stay;
  near(make({ age: 0 }).max, (100_000 * model.cacheRead) / 1e6);
  assert.ok(make({ age: 1_000_000 }).max > make({ age: 0 }).max);
  near(make({ tokens: 20_000, prefix: 100_000 }).max, (20_000 * model.cacheRead) / 1e6);
  assert.ok(make({ uncertainPrefix: true }).max > make({ uncertainPrefix: false }).max);
});

test('provider effort cache scope controls reuse without assuming a shared prefix', () => {
  const low = { model: 'sonnet', effort: 'low' };
  const high = sonnet;
  for (const split of [false, true]) {
    const config = { ...DEFAULTS, effortSplitsCache: split };
    const initial = request(config, low);
    const changed = { ...initial, route: high };
    const result = compare(scenario([initial], [changed]), config).scenarios[0];
    if (split) assert.ok(result.change.max > result.stay.max);
    else near(result.change.max, result.stay.max);
  }
});

test('horizon, return and strict break-even are compared as whole episodes', () => {
  const stay = request(DEFAULTS, sonnet);
  const change = request(DEFAULTS, haiku);
  const a = (DEFAULTS.models.sonnet.cacheRead * 100_000) / 1e6;
  const b = (DEFAULTS.models.haiku.cacheRead * 100_000) / 1e6;
  const saving = a - b;
  assert.ok(saving > 0);
  const cases = (n, cost) => scenario(Array(n).fill(stay), Array(n).fill(change), { min: cost, max: cost });
  assert.equal(compare(cases(1, 2 * saving)).eligible, false);
  assert.equal(compare(cases(2, 2 * saving)).eligible, false);
  assert.equal(compare(cases(3, 2 * saving)).eligible, true);
  assert.equal(compareScenarios(DEFAULTS, [cases(3, 0), cases(3, 4 * saving)]).eligible, false);
});

test('missing bounds, zero prices and unknown horizons never authorize a switch', () => {
  const s = scenario([request(DEFAULTS, sonnet)], [request(DEFAULTS, haiku)]);
  assert.equal(compare({ ...s, horizon: null }).eligible, false);
  assert.equal(compare({ ...s, change: { ...s.change, other: null } }).eligible, false);
  const config = { ...DEFAULTS, models: { ...DEFAULTS.models, haiku: { ...DEFAULTS.models.haiku, output: 0 } } };
  assert.equal(compare(s, config).eligible, false);
  assert.equal(compareScenarios(DEFAULTS, []).eligible, false);
});

test('the documented $0.60 entry plus $0.30 return needs 19 later requests', () => {
  const config = {
    ...DEFAULTS,
    models: {
      ...DEFAULTS.models,
      sonnet: { ...DEFAULTS.models.sonnet, input: 2, cacheRead: 1, output: 1 },
      haiku: { ...DEFAULTS.models.haiku, input: 2, cacheRead: 0.5, output: 1 },
    },
  };
  const stay = request(config, sonnet);
  const change = request(config, haiku);
  // The first request is already priced: its extra $0.60 is an explicit output difference.
  const first = { ...change, output: { min: 650_000, max: 650_000 } };
  const make = (later) =>
    scenario(Array(later + 1).fill(stay), [first, ...Array(later).fill(change)], { min: 0.3, max: 0.3 });
  assert.equal(compare(make(18), config).eligible, false);
  assert.equal(compare(make(19), config).eligible, true);
});

test('automatic and disabled cache modes preserve a full-miss uncertainty bound', () => {
  for (const mode of ['automatic', 'disabled']) {
    const model = { ...DEFAULTS.models.sonnet, cache: { ...DEFAULTS.cache, mode } };
    const config = { ...DEFAULTS, models: { ...DEFAULTS.models, sonnet: model } };
    const r = request(config, sonnet, { uncertainPrefix: true });
    const priced = compare(scenario([r], [r]), config).scenarios[0].stay;
    near(priced.max, (100_000 * model.input) / 1e6);
    if (mode === 'disabled') near(priced.min, priced.max);
  }
});

test('omitted or malformed prefix uncertainty cannot make a switch qualify', () => {
  for (const mode of ['explicit', 'automatic']) {
    const config = {
      ...DEFAULTS,
      models: { ...DEFAULTS.models, haiku: { ...DEFAULTS.models.haiku, cache: { ...DEFAULTS.cache, mode } } },
    };
    const base = request(config, haiku);
    for (const value of [undefined, null, 'false', 0]) {
      const change = { ...base, uncertainPrefix: value };
      const result = compare(scenario([request(config, sonnet)], [change]), config);
      assert.equal(result.eligible, false, `${mode}: ${String(value)}`);
      assert.equal(result.scenarios[0].status, 'unknown');
    }
  }
});

test('malformed requests and invalid numeric inputs fail closed without throwing', () => {
  const good = request(DEFAULTS, haiku);
  const malformed = [
    null,
    {},
    { ...good, route: { model: 'missing' } },
    { ...good, facts: { ...good.facts, contextTokens: -1 } },
    { ...good, facts: { ...good.facts, contextTokens: NaN } },
    { ...good, facts: { ...good.facts, lastRequest: { tokens: -1, outputTokens: 2 } } },
    {
      ...good,
      facts: {
        ...good.facts,
        models: { [routeCacheKey(DEFAULTS, haiku)]: { prefixTokens: -5, lastAt: now, requests: 19 } },
      },
    },
    { ...good, output: { min: 3, max: 2 } },
  ];
  for (const bad of malformed) {
    const s = scenario([request(DEFAULTS, sonnet)], [bad]);
    assert.doesNotThrow(() => compare(s));
    assert.equal(compare(s).eligible, false);
    assert.equal(compare(s).scenarios[0].status, 'unknown');
  }
  assert.doesNotThrow(() => compareScenarios(DEFAULTS, [null]));
  assert.equal(compareScenarios(DEFAULTS, [null]).eligible, false);
});

test('automatic caches price the full miss even when the fixture declares a known prefix', () => {
  const model = { ...DEFAULTS.models.haiku, cache: { ...DEFAULTS.cache, mode: 'automatic' } };
  const config = { ...DEFAULTS, models: { ...DEFAULTS.models, haiku: model } };
  const known = request(config, haiku, { uncertainPrefix: false });
  const result = compare(scenario([known], [known]), config).scenarios[0];
  near(result.change.max, (100_000 * model.input) / 1e6);
  assert.equal(compareScenarios(config, Array(1)).eligible, false);
});

test('finite lookback requires consistent request counters for reuse', () => {
  const good = request(DEFAULTS, haiku);
  const key = routeCacheKey(DEFAULTS, haiku);
  const make = (current, previous) => ({
    ...good,
    facts: { ...good.facts, requests: current, models: { [key]: { ...good.facts.models[key], requests: previous } } },
  });
  for (const [current, previous] of [
    [undefined, 19],
    [20, undefined],
    [undefined, undefined],
    [19, 20],
    [20.5, 19],
    [20, 19.5],
  ]) {
    const result = compare(scenario([request(DEFAULTS, sonnet)], [make(current, previous)]));
    assert.equal(result.eligible, false, `${current}, ${previous}`);
    if (result.scenarios[0].status === 'priced')
      near(
        result.scenarios[0].change.max,
        (100_000 * DEFAULTS.models.haiku.input * Math.max(...Object.values(DEFAULTS.cache.writeMultiplier))) / 1e6,
      );
  }
  assert.equal(compare(scenario([request(DEFAULTS, sonnet)], [make(20, 19)])).eligible, true);
});

test('missing counters do not prevent disabled or unlimited-lookback cache pricing', () => {
  for (const mode of ['disabled', 'explicit']) {
    const cache = { ...DEFAULTS.cache, mode, lookbackRequests: null };
    const config = { ...DEFAULTS, models: { ...DEFAULTS.models, haiku: { ...DEFAULTS.models.haiku, cache } } };
    const r = request(config, haiku);
    const key = routeCacheKey(config, haiku);
    delete r.facts.requests;
    delete r.facts.models[key].requests;
    const result = compare(scenario([r], [r]), config).scenarios[0];
    assert.equal(result.status, 'priced');
    const rate = mode === 'disabled' ? config.models.haiku.input : config.models.haiku.cacheRead;
    near(result.change.max, (100_000 * rate) / 1e6);
  }
});
