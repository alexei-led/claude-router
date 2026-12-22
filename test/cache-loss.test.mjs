import assert from 'node:assert/strict';
import test from 'node:test';
import { cacheLossOf, cacheLossSummary, writeCause } from '../lib/cache-loss.mjs';
import { DEFAULTS, loadConfig } from '../lib/config.mjs';
import { emptyUsage, recordUsage, replyEntry, summarize } from '../lib/usage.mjs';

const NOW = 10_000_000;
const MODEL = 'claude-sonnet-5-6';
const usage = (read, write, input = 10) => ({
  model: MODEL,
  input_tokens: input,
  cache_read_input_tokens: read,
  cache_creation_input_tokens: write,
  output_tokens: 50,
});
// The loop before a reply: the model last replied `ageMs` ago, `away` requests ago, with a 100k prefix.
const loop = ({ ageMs = 60_000, away = 0, ttl = '5m', models, lastTokens = 100_000, requests = 20 } = {}) => ({
  requests,
  lastRequest: { tokens: lastTokens },
  models: models ?? { [MODEL]: { lastAt: NOW - ageMs, prefixTokens: 100_000, requests: requests - away, ttl } },
});
const cause = (before, u, config = DEFAULTS, effort = 'high') =>
  writeCause(config, before, { usage: u, effort, now: NOW });

test('a write that adds new context on top of a read cache is growth', () => {
  assert.equal(cause(loop(), usage(100_000, 2_000)), 'growth');
});

test('a reply without a write has no cause', () => {
  assert.equal(cause(loop(), usage(102_000, 0)), null);
});

test('the first request on a model is blamed on first, also when the model has no state at all', () => {
  assert.equal(cause(loop({ models: {} }), usage(0, 100_000)), 'first');
  assert.equal(
    cause(loop({ models: { 'claude-opus-5-6': { lastAt: NOW, prefixTokens: 9, requests: 1 } } }), usage(0, 100_000)),
    'first',
  );
});

test('a return after the cache lifetime is ttl, by the lifetime the entry was written under', () => {
  assert.equal(cause(loop({ ageMs: 301_000 }), usage(0, 100_000)), 'ttl');
  assert.equal(cause(loop({ ageMs: 301_000, ttl: '1h' }), usage(100_000, 1_000)), 'growth');
  assert.equal(cause(loop({ ageMs: 3_700_000, ttl: '1h' }), usage(0, 100_000)), 'ttl');
});

test('a return after more than the lookback window of other models’ requests is lookback, inside the lifetime', () => {
  assert.equal(cause(loop({ away: 6 }), usage(100_000, 1_000)), 'growth');
  assert.equal(cause(loop({ away: 7 }), usage(0, 100_000)), 'lookback');
});

// claude-proxy marks the old boundary on a return to Claude, so a cache can be read past the lookback window, and the
// proxy's profiles set no lookback limit at all.
test('a write on top of a cache that was read is growth, past its lifetime or the lookback window too', () => {
  assert.equal(cause(loop({ away: 7 }), usage(100_000, 1_000)), 'growth');
  assert.equal(cause(loop({ ageMs: 301_000 }), usage(100_000, 1_000)), 'growth');
});

test('a cache without a lookback limit never blames the lookback', () => {
  const config = loadConfig({ userFile: { cache: { lookbackRequests: null } } });
  assert.equal(cause(loop({ away: 15 }), usage(0, 100_000), config), 'unexplained');
});

test('an expired cache is ttl even when the lookback window was also passed', () => {
  assert.equal(cause(loop({ away: 9, ageMs: 400_000 }), usage(0, 100_000)), 'ttl');
});

test('a prompt that shrank below the history threshold is compaction, before any other cause', () => {
  assert.equal(cause(loop({ models: {} }), usage(0, 30_000)), 'compaction');
  assert.equal(cause(loop({ ageMs: 900_000 }), usage(0, 30_000)), 'compaction');
});

test('a model whose cache effort splits is blamed on effort when it has state under another effort', () => {
  const split = { ...DEFAULTS, effortSplitsCache: true };
  const before = loop({ models: { [`${MODEL}@high`]: { lastAt: NOW, prefixTokens: 100_000, requests: 20 } } });
  assert.equal(cause(before, usage(0, 100_000), split, 'low'), 'effort');
  assert.equal(cause(before, usage(100_000, 2_000), split, 'high'), 'growth');
  // Where the effort shares the cache, the other effort's state is this model's own.
  const shared = loop({ models: { [MODEL]: { lastAt: NOW, prefixTokens: 100_000, requests: 20 } } });
  assert.equal(cause(shared, usage(100_000, 2_000), DEFAULTS, 'low'), 'growth');
});

test('a live cache that read far less than its last prefix is unexplained', () => {
  assert.equal(cause(loop(), usage(20_000, 80_000)), 'unexplained');
  assert.equal(cause(loop(), usage(91_000, 12_000)), 'growth');
});

test('an automatic cache has no lifetime or window here: only growth or unexplained', () => {
  const config = { ...DEFAULTS, cache: { ...DEFAULTS.cache, mode: 'automatic' } };
  const before = loop({ ageMs: 9_000_000, away: 30 });
  assert.equal(cause(before, usage(100_000, 1_000), config), 'growth');
});

test('the cache record prices the write by the session lifetime and names the model, hit and cause', () => {
  const record = (ttl) =>
    cacheLossOf(DEFAULTS, loop({ ageMs: 301_000 }), { usage: usage(0, 100_000), effort: 'high', ttl, now: NOW });
  const five = record('5m');
  const hour = record('1h');
  assert.deepEqual([five.model, five.hit, five.cause, five.tokens], [MODEL, false, 'ttl', 100_000]);
  // What the write cost beyond a read of the same tokens: (write multiple - 1) x input here, as the read is a tenth.
  const spec = DEFAULTS.models.sonnet;
  near(five.usd, (100_000 * (spec.input * DEFAULTS.cache.writeMultiplier['5m'] - spec.cacheRead)) / 1e6);
  assert.ok(hour.usd > five.usd);
  assert.equal(cacheLossOf(DEFAULTS, loop(), { usage: usage(102_000, 0), ttl: '5m', now: NOW }).cause, null);
  assert.equal(cacheLossOf(DEFAULTS, loop(), { usage: usage(102_000, 0), ttl: '5m', now: NOW }).hit, true);
});

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

test('a reply without a price, a lifetime or a usable count leaves no cache record', () => {
  const ask = (config, u, ttl = '5m') => cacheLossOf(config, loop(), { usage: u, ttl, now: NOW });
  assert.equal(ask(DEFAULTS, { ...usage(0, 10), model: 'mystery-model' }), null);
  assert.equal(ask(DEFAULTS, usage(0, 10), null), null);
  assert.equal(ask(DEFAULTS, { ...usage(0, 10), input_tokens: Number.NaN }), null);
});

// A reply as the usage record takes it: its cache record, and a priced comparison.
const entry = (at, cacheLoss, route = `${MODEL}@high`) =>
  replyEntry({
    at,
    mode: 'balanced',
    activity: 'code',
    tier: 'medium',
    route,
    yours: 'claude-opus-5-6',
    reply: { routedUsd: 0.1, yoursUsd: 0.1, cheaperUsd: 0, strongerUsd: 0, switchUsd: 0 },
    replies: {},
    usage: usage(1000, 10),
    cacheLoss,
  });
const loss = (model, cause, hit, tokens, usd, read = 0) => ({ model, cause, hit, tokens, usd, read });
const DAY1 = new Date(2026, 9, 13, 12).getTime();
const DAY2 = new Date(2026, 9, 14, 12).getTime();
const RANGE = { from: null, to: null };

test('the record sums writes by cause and replies by model across days, and a summary reads them back', () => {
  let record = emptyUsage();
  record = recordUsage(
    record,
    [entry(DAY1, loss(MODEL, 'first', false, 90_000, 0.5)), entry(DAY1, loss(MODEL, 'growth', true, 2_000, 0.01))],
    { now: DAY1 },
  );
  record = recordUsage(
    record,
    [entry(DAY2, loss(MODEL, 'ttl', false, 100_000, 0.6)), entry(DAY2, loss(MODEL, null, true, 0, 0))],
    { now: DAY2 },
  );
  const { cache } = summarize(record, RANGE);
  assert.deepEqual(cache.causes, { first: [1, 90_000, 0.5], growth: [1, 2_000, 0.01], ttl: [1, 100_000, 0.6] });
  assert.deepEqual(cache.models, { [MODEL]: [4, 2, 192_000, 1.11, 0] });
  assert.deepEqual(summarize(record, { from: '2026-10-14', to: '2026-10-14' }).cache.causes, {
    ttl: [1, 100_000, 0.6],
  });
});

test('the summary lists causes costliest first and gives each model its read share and hit rate', () => {
  let record = emptyUsage();
  record = recordUsage(
    record,
    [
      entry(DAY1, loss(MODEL, 'growth', true, 2_000, 0.01, 98_000)),
      entry(DAY1, loss(MODEL, 'ttl', false, 100_000, 0.6)),
      entry(DAY1, loss('claude-haiku-5-5', 'first', false, 10_000, 0.05), 'claude-haiku-5-5@high'),
    ],
    { now: DAY1 },
  );
  const out = cacheLossSummary(summarize(record, RANGE));
  assert.deepEqual(
    out.causes.map((one) => one.cause),
    ['ttl', 'first', 'growth'],
  );
  near(out.totalUsd, 0.66);
  near(out.lostUsd, 0.65);
  const sonnet = out.models.find((one) => one.model === MODEL);
  assert.deepEqual([sonnet.replies, sonnet.hitRate], [2, 0.5]);
  // 98k read of 98k read + 102k written, over the two replies that kept a cache record.
  near(sonnet.readShare, 98_000 / 200_000);
  assert.deepEqual(
    out.models.map((one) => one.model),
    [MODEL, 'claude-haiku-5-5'],
  );
});

test('a period without a cache record, such as one from before they were kept, reads as none', () => {
  const record = recordUsage(emptyUsage(), [entry(DAY1, null)], { now: DAY1 });
  assert.equal(cacheLossSummary(summarize(record, RANGE)), null);
});

test('a reply served by a substituted model blames its write on no cause but compaction', () => {
  const ask = (u, requested) =>
    cacheLossOf(DEFAULTS, loop({ ageMs: 301_000 }), { usage: u, effort: 'high', ttl: '5m', now: NOW, requested });
  const substitute = ask(usage(0, 100_000), 'claude-opus-5-6');
  assert.equal(substitute.cause, null);
  assert.equal(substitute.model, MODEL);
  assert.ok(substitute.usd > 0);
  assert.equal(ask(usage(0, 100_000), MODEL).cause, 'ttl');
  assert.equal(ask(usage(0, 30_000), 'claude-opus-5-6').cause, 'compaction');
});
