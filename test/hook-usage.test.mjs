import assert from 'node:assert/strict';
import test from 'node:test';
import { STORE_KEY, STORE_PREFIX } from '../lib/activity-stats.mjs';
import { DEFAULTS } from '../lib/config.mjs';
import { comparedModel } from '../lib/display.mjs';
import { modelAlias } from '../lib/savings.mjs';
import { readUsage, summarize } from '../lib/usage.mjs';
import {
  answering,
  CONFIG,
  drain,
  harness,
  JEV_KEY,
  press,
  projectPatch,
  shadowHarness,
  start,
  step,
  switchModel,
  texts,
  traceOf,
} from './harness.mjs';
import { assistant, jevResponse, savedStats, sessionOf, user } from './helpers.mjs';
import { eachRow } from './table.mjs';

// The usage the hook records per reply and per turn, and the records it keeps across sessions.

// Your model's simulated cache: the one kept for the model /model selects.
const yours = (h) => h.loop().yoursBy[modelAlias(DEFAULTS, h.view().nativeModel)];

const LOW = { micro: 0, low: 0.95, medium: 0.05, high: 0, uncertain: 0 };

// One whole turn on the session's `model`: its prompt, a routed step, then turn.complete over a transcript where the
// assistant called `tools`.
async function turn(h, turnId, model, tools = []) {
  await h.event('turn.start', { turnId, text: 'Next.' });
  h.messages(async () => [user('Next.')]);
  await drain(h.step({ ...step, turnId, model }));
  h.messages(async () => [user('Next.'), assistant('done', tools)]);
  await h.event('turn.complete', { turnId });
}

const USAGE = 'usage:v1:';

const _LEGACY = {
  version: 1,
  since: 500,
  replies: 400,
  routedUsd: 41.18,
  yoursUsd: 52.6,
  cheaperUsd: -14.9,
  strongerUsd: 0,
  switchUsd: 3.48,
};

const ALL = { from: null, to: null };

const totalOf = (value) => summarize(readUsage(value), ALL);

test('a running turn’s replies count once in the session, before and after the turn is recorded, and Delete history clears them', async () => {
  const h = harness(JEV_KEY);
  answering(h, jevResponse('low', LOW));
  h.usage({ startedAt: 0, context: { tokens: 8000 }, rateLimits: [] });
  await h.event('session.start', { cwd: '/fixture' });
  await h.event('turn.start', { turnId: 't1', text: 'Next.' });
  h.messages(async () => [user('Next.')]);
  await drain(h.step({ ...step, turnId: 't1', model: 'claude-haiku-5-5' }));
  await drain(h.step({ ...step, turnId: 't1', index: 1, model: 'claude-haiku-5-5' }));
  assert.deepEqual([h.view().usageLive.length, sessionOf(h).replies], [2, 2]);
  assert.equal(h.preferences.get(`${USAGE}s1`), undefined);
  const live = sessionOf(h);
  await h.event('turn.complete', { turnId: 't1' });
  assert.deepEqual([h.view().usageLive.length, sessionOf(h).replies], [0, 2]);
  assert.ok(Math.abs(sessionOf(h).routedUsd - live.routedUsd) < 1e-9);
  await h.event('turn.start', { turnId: 't2', text: 'Next.' });
  await drain(h.step({ ...step, turnId: 't2', model: 'claude-haiku-5-5' }));
  assert.equal(sessionOf(h).replies, 3);
  await press(h, 'tab-usage');
  await press(h, 'delete-history');
  await press(h, 'delete-confirm');
  assert.deepEqual([h.view().usageLive.length, sessionOf(h).replies], [0, 0]);
});

test('a routed reply is priced against your model in the session readout and, at turn end, the usage record', async () => {
  // The engine reports the main conversation's cache lifetime. An enterprise account gets 1h and reports no plan
  // windows; a build without the field shows a plan only through them.
  const window = [{ kind: 'five_hour', percentUsed: 10 }];
  for (const [rateLimits, promptCache, ttl, writeMultiplier] of [
    [[], { ttl: '1h' }, '1h', 2],
    [window, { ttl: '5m' }, '5m', 1.25],
    [[], undefined, '5m', 1.25],
    [window, undefined, '1h', 2],
  ]) {
    const h = harness(JEV_KEY);
    answering(h, jevResponse('low', LOW));
    h.usage({ startedAt: 0, context: { tokens: 8000 }, rateLimits, promptCache });
    await h.event('session.start', { cwd: '/fixture' });
    await turn(h, 't1', 'claude-haiku-5-5');
    assert.deepEqual([h.requests[0].model, h.requests[0].effort], ['claude-haiku-5-5', 'high']);
    // Haiku at high against the session's Haiku at medium: one price, and the API read what a single cache would.
    const usd = (0.1 * (100 + 200 * writeMultiplier) + 0.01 * 800 + 0.5 * 10) / 1e6;
    const savings = sessionOf(h);
    assert.equal(savings.replies, 1);
    assert.ok(Math.abs(savings.routedUsd - usd) < 1e-12);
    assert.equal(savings.yoursUsd, savings.routedUsd);
    // Haiku 5.5 keeps one cache across efforts, so the reply ran on your cache.
    assert.deepEqual([yours(h).total, yours(h).onYours], [1100, true]);
    // The warm-cache test and keep-warm count from the same lifetime.
    assert.equal(Object.values(h.loop().models)[0].ttl, ttl);
    const record = h.preferences.get(`${USAGE}s1`);
    const total = totalOf(record);
    assert.deepEqual(
      [total.replies, total.turns, total.inputTokens, total.cacheReadTokens, total.outputTokens],
      [1, 1, 1100, 800, 10],
    );
    assert.ok(Math.abs(total.routedUsd - usd) < 1e-6);
    assert.deepEqual(Object.keys(total.cells), ['balanced|none|low|claude-haiku-5-5@high']);
    assert.deepEqual(total.yours, { 'claude-haiku-5-5': 1 });
    assert.ok(total.whatIf['claude-opus-5-6'], 'What if prices the reply on the other models');
    // What the model's first reply wrote to the cache, and what that cost beyond a read of the same tokens.
    const { first, ...otherCauses } = total.cache.causes;
    assert.deepEqual([first.slice(0, 2), otherCauses], [[1, 200], {}]);
    assert.ok(Math.abs(first[2] - ((0.1 * writeMultiplier - 0.01) * 200) / 1e6) < 1e-9);
    assert.ok(Number.isFinite(record.since));
    assert.deepEqual([h.view().usageSession, h.view().usageStore], [record, record]);
    assert.equal(h.preferences.get('savings:v1:s1'), undefined);
  }
});

test('a reply uses one cache lifetime even if the host setting changes', () =>
  eachRow(
    ['routed', 'native'],
    (routing) => `a ${routing} reply uses one cache lifetime even if the host setting changes`,
    async (routing) => {
      const h = shadowHarness();
      await h.event('session.start', { cwd: '/fixture' });
      if (routing === 'native') await h.event('command.run', { command: 'router', args: 'off' });
      await h.event('turn.start', { turnId: 't1', text: 'Next.' });
      const stream = h.step(step);
      await stream.next(); // Count only the host reads after dispatch.
      const reads = { settings: 0, usage: 0, env: 0 };
      h.$.settings.read = async () => ({ promptCacheTtl: ++reads.settings === 1 ? '1h' : '5m' });
      const usage = h.$.session.usage;
      h.$.session.usage = async () => {
        reads.usage++;
        return usage();
      };
      const env = h.$.env.get;
      h.$.env.get = async (key) => {
        reads.env++;
        return env(key);
      };
      await drain(stream);
      const replyReads = { ...reads };
      await h.event('turn.complete', { turnId: 't1' });

      const estimate = sessionOf(h);
      assert.deepEqual(
        {
          cacheTtl: Object.values(h.loop().models)[0].ttl,
          traceTtl: traceOf(h).events.find((event) => event.type === 'response').ttl,
          microUsd: Math.round(estimate.routedUsd * 1e6),
          replies: estimate.replies,
          reads: replyReads,
        },
        {
          cacheTtl: '1h',
          traceTtl: '1h',
          // Native replies stay out of the ledger. Sonnet's routed reply pays 2× input for its 200 cache writes.
          microUsd: routing === 'native' ? 0 : 1180,
          replies: routing === 'native' ? 0 : 1,
          reads: { settings: 1, usage: 1, env: 3 },
        },
      );
    },
  ));

test('a reply that joins the turn while its usage record is read is recorded with it', async () => {
  let gate = null;
  const preferences = new (class extends Map {
    get(key) {
      // The usage flush's read of the reset marker, told apart from the other ledgers' by its async stack.
      if (!gate || key !== 'savings:reset:v1' || !new Error().stack.includes('flushUsage')) return super.get(key);
      const { reached, released } = gate;
      gate = null;
      reached();
      return released.then(() => super.get(key));
    }
  })();
  const h = harness(JEV_KEY, preferences);
  answering(h, jevResponse('low', LOW));
  await h.event('session.start', { cwd: '/fixture' });
  await h.event('turn.start', { turnId: 't1', text: 'Next.' });
  await drain(h.step({ ...step, model: 'claude-haiku-5-5' }));
  const reached = Promise.withResolvers();
  const released = Promise.withResolvers();
  gate = { reached: reached.resolve, released: released.promise };
  const completing = h.event('turn.complete', { turnId: 't1' });
  await reached.promise;
  await drain(h.step({ ...step, index: 1, model: 'claude-haiku-5-5' }));
  released.resolve();
  await completing;
  assert.deepEqual([h.view().usageLive.length, sessionOf(h).replies], [0, 2]);
  assert.equal(totalOf(h.preferences.get(`${USAGE}s1`)).replies, 2);
});

test('a usage write that fails keeps the turn counted once, and the next turn writes it', async () => {
  let fail = false;
  const preferences = new (class extends Map {
    set(key, value) {
      if (fail && key.startsWith(USAGE)) throw new Error('store full');
      return super.set(key, value);
    }
  })();
  const h = harness(JEV_KEY, preferences);
  answering(h, jevResponse('low', LOW));
  await h.event('session.start', { cwd: '/fixture' });
  fail = true;
  await turn(h, 't1', 'claude-haiku-5-5');
  assert.deepEqual([h.view().usageLive.length, sessionOf(h).replies], [0, 1]);
  assert.equal(h.preferences.get(`${USAGE}s1`), undefined);
  fail = false;
  await h.event('turn.start', { turnId: 't2', text: 'Next.' });
  await drain(h.step({ ...step, turnId: 't2', model: 'claude-haiku-5-5' }));
  assert.equal(sessionOf(h).replies, 2);
  await h.event('turn.complete', { turnId: 't2' });
  assert.equal(totalOf(h.preferences.get(`${USAGE}s1`)).replies, 2);
});

test('two sessions finishing turns at the same moment both add to the usage kept across sessions', async () => {
  const writes = [];
  let gated = false;
  // Each write lands only once both sessions have sent theirs.
  const preferences = new (class extends Map {
    set(key, value) {
      if (!gated || !key.startsWith(USAGE)) return super.set(key, value);
      const { promise, resolve } = Promise.withResolvers();
      writes.push(() => resolve(super.set(key, value)));
      if (writes.length === 2) for (const write of writes) write();
      return promise;
    }
  })();
  const sessions = [harness(JEV_KEY, preferences), harness(JEV_KEY, preferences)];
  sessions[1].clear('s2');
  for (const h of sessions) {
    answering(h, jevResponse('low', LOW));
    await h.event('session.start', { cwd: '/fixture' });
    await h.event('turn.start', { turnId: 't1', text: 'Next.' });
    await drain(h.step({ ...step, model: 'claude-haiku-5-5' }));
  }
  gated = true;
  await Promise.all(sessions.map((h) => h.event('turn.complete', { turnId: 't1' })));
  gated = false;
  assert.equal(writes.length, 2);
  await sessions[0].event('command.run', { command: 'router', args: '' });
  assert.equal(totalOf(sessions[0].view().usageStore).replies, 2);
  assert.equal(totalOf(sessions[0].view().usageSession).replies, 1);
});

test('a Reset in one session drops what another session still holds from before it', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000 });
  const preferences = new Map();
  const [a, b] = [harness(JEV_KEY, preferences), harness(JEV_KEY, preferences)];
  b.clear('s2');
  for (const h of [a, b]) {
    answering(h, jevResponse('low', LOW));
    await h.event('session.start', { cwd: '/fixture' });
    await turn(h, 't1', 'claude-haiku-5-5');
  }
  assert.equal(totalOf(b.view().usageStore).replies, 2);
  t.mock.timers.tick(1);
  await press(a, 'tab-usage');
  await press(a, 'delete-history');
  await press(a, 'delete-confirm');
  t.mock.timers.tick(1);
  assert.equal(preferences.get(`${USAGE}s2`), undefined);
  await turn(b, 't2', 'claude-haiku-5-5');
  const record = preferences.get(`${USAGE}s2`);
  assert.equal(totalOf(record).replies, 1);
  assert.deepEqual([preferences.get('savings:reset:v1'), record.since], [1_001, 1_002]);
  assert.equal(totalOf(b.view().usageStore).replies, 1);
  assert.deepEqual(b.view().activityStore, savedStats(preferences));
  await a.event('command.run', { command: 'router', args: '' });
  assert.equal(totalOf(a.view().usageStore).replies, 1);
});

test('another session’s usage with no day left in the kept window is deleted when read; one that does not read stays', async (t) => {
  const now = new Date(2026, 9, 13, 12).getTime();
  t.mock.timers.enable({ apis: ['Date'], now });
  const day = {
    cells: { 'none|low|claude-haiku-5-5@high': [1, 0.1, 0.2, -0.1, 0, 0, 10, 5, 1] },
    whatIf: {},
    yours: {},
    hours: {},
    turns: 1,
    switches: { tier: 0, activity: 0 },
  };
  const old = { version: 1, since: 1, days: { '2025-01-02': day } };
  const later = { version: 3, days: 'kept as written' };
  const widerDay = {
    version: 1,
    since: 1,
    days: { '2025-01-02': { ...day, switches: { tier: 0, activity: 0, x: 0 } } },
  };
  const h = harness(
    JEV_KEY,
    new Map([
      [`${USAGE}s0`, old],
      [`${USAGE}s8`, widerDay],
      [`${USAGE}s9`, later],
    ]),
  );
  await h.event('session.start', { cwd: '/fixture' });
  assert.deepEqual(
    [h.preferences.has(`${USAGE}s0`), h.preferences.get(`${USAGE}s8`), h.preferences.get(`${USAGE}s9`)],
    [false, widerDay, later],
  );
});

test('a record another session wrote again after it was read for pruning stays', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 9, 13, 12).getTime() });
  const day = {
    cells: { 'none|low|claude-haiku-5-5@high': [1, 0.1, 0.2, -0.1, 0, 0, 10, 5, 1] },
    whatIf: {},
    yours: {},
    hours: {},
    turns: 1,
    switches: { tier: 0, activity: 0 },
  };
  const old = { version: 1, since: 1, days: { '2025-01-02': day } };
  const fresh = { version: 1, since: 1, days: { '2025-01-02': day, '2026-10-13': day } };
  let reads = 0;
  const preferences = new (class extends Map {
    get(key) {
      // The other session writes its record between the read for pruning and the delete.
      if (key === `${USAGE}s0` && ++reads === 2) super.set(key, fresh);
      return super.get(key);
    }
  })([[`${USAGE}s0`, old]]);
  const h = harness(JEV_KEY, preferences);
  await h.event('session.start', { cwd: '/fixture' });
  assert.deepEqual(preferences.get(`${USAGE}s0`), fresh);
  assert.equal(totalOf(h.view().usageStore).replies, 2);
});

test('the Usage period is kept across sessions, and a period the store cannot name opens Session', async () => {
  const h = harness(JEV_KEY);
  await h.event('session.start', { cwd: '/fixture' });
  await press(h, 'tab-usage');
  await press(h, 'period-7d');
  assert.deepEqual([h.view().usagePeriod, h.preferences.get('usage:period')], ['7d', '7d']);
  for (const [sessionId, saved, shown] of [
    ['s2', '7d', '7d'],
    ['s3', 'fortnight', 'session'],
  ]) {
    h.preferences.set('usage:period', saved);
    h.clear(sessionId);
    await h.event('session.start', { cwd: '/fixture' });
    assert.equal(h.view().usagePeriod, shown);
  }
});

test('Delete history asks again after a tab change, and when the store refuses, this session alone starts over', async () => {
  const h = harness(JEV_KEY);
  answering(h, jevResponse('low', LOW));
  await h.event('session.start', { cwd: '/fixture' });
  await turn(h, 't1', 'claude-haiku-5-5');
  await press(h, 'tab-usage');
  await press(h, 'delete-history');
  assert.equal(h.view().confirmDelete, true);
  await press(h, 'tab-now');
  assert.equal(h.view().confirmDelete, false);
  await press(h, 'tab-usage');
  const kept = h.preferences.get(`${USAGE}s1`);
  h.$.store.keys = async () => {
    throw new Error('store down');
  };
  await press(h, 'delete-history');
  await press(h, 'delete-confirm');
  assert.equal(h.view().notice, 'This session’s counts cleared. The saved history could not be deleted.');
  assert.equal(totalOf(h.view().usageSession).replies, 0);
  assert.equal(h.preferences.get(`${USAGE}s1`), kept);
  await turn(h, 't2', 'claude-haiku-5-5');
  assert.equal(totalOf(h.preferences.get(`${USAGE}s1`)).replies, 1);
});

test('with routing off a reply is not counted, and your model’s cache still follows it', async () => {
  const h = harness(JEV_KEY);
  await h.event('session.start', { cwd: '/fixture' });
  await h.event('command.run', { command: 'router', args: 'off' });
  await turn(h, 't1', 'claude-haiku-5-5');
  assert.equal(h.requests[0].effort, 'medium');
  assert.equal(sessionOf(h).replies, 0);
  assert.deepEqual([yours(h).total, yours(h).onYours], [1100, true]);
  assert.equal(h.preferences.get(`${USAGE}s1`), undefined);
  h.surfaces([]);
  const { text } = await h.event('command.run', { command: 'router', args: '' });
  assert.match(text, /^Session: no routed replies yet$/m);
});

test('after a /model change the session is still compared with the model each reply ran against', async () => {
  const h = harness(JEV_KEY);
  answering(h, jevResponse('low', LOW));
  await h.event('session.start', { cwd: '/fixture' });
  await turn(h, 't1', 'claude-haiku-5-5');
  const before = sessionOf(h);
  assert.equal(comparedModel(DEFAULTS, h.view(), before), 'Haiku 5.5 · medium');
  await switchModel(h, 'claude-opus-5-6');
  const after = sessionOf(h);
  assert.deepEqual([after.replies, after.yoursUsd], [before.replies, before.yoursUsd]);
  assert.equal(comparedModel(DEFAULTS, h.view(), after), 'Haiku 5.5');
});

test('turns on an unchanged session model and effort keep your model’s cache warm', async () => {
  const h = harness(JEV_KEY);
  // Each effort its own cache, so the replies at high are off your Haiku at medium and its cache is simulated.
  h.env.set('CLAUDE_CODE_USE_BEDROCK', '1');
  answering(h, jevResponse('low', LOW));
  h.usage({ startedAt: 0, context: { tokens: 8000 } });
  await h.event('session.start', { cwd: '/fixture' });
  await turn(h, 't1', 'claude-haiku-5-5');
  await turn(h, 't2', 'claude-haiku-5-5');
  assert.deepEqual(
    h.requests.map((request) => request.effort),
    ['high', 'high'],
  );
  assert.deepEqual([yours(h).model, yours(h).effort], ['claude-haiku-5-5', 'medium']);
  const first = (0.1 * (100 + 200 * 1.25) + 0.01 * 800 + 0.5 * 10) / 1e6;
  // The second reply reads the whole previous prompt on your model's cache and writes nothing.
  const warm = (0.1 * 100 + 0.01 * 1_000 + 0.5 * 10) / 1e6;
  assert.ok(Math.abs(sessionOf(h).yoursUsd - (first + warm)) < 1e-12);
});

test('a reply whose cache lifetime cannot be read is not counted, and your model’s cache still follows it', async () => {
  const h = harness(JEV_KEY);
  h.env.set('CLAUDE_CODE_USE_BEDROCK', '1');
  answering(h, jevResponse('low', LOW));
  await h.event('session.start', { cwd: '/fixture' });
  await h.event('command.run', { command: 'router', args: 'off' });
  await turn(h, 't1', 'claude-haiku-5-5');
  assert.equal(yours(h).onYours, true);
  await h.event('command.run', { command: 'router', args: 'on' });
  const usage = h.$.session.usage;
  h.$.session.usage = async () => {
    throw new Error('usage unavailable');
  };
  await turn(h, 't2', 'claude-haiku-5-5');
  assert.equal(h.requests.at(-1).effort, 'high');
  assert.equal(sessionOf(h).replies, 0);
  assert.equal(yours(h).onYours, false);
  h.$.session.usage = usage;
  await turn(h, 't3', 'claude-haiku-5-5');
  assert.equal(sessionOf(h).replies, 1);
});

// What the hook learns about an automatic cache from main replies: kept in memory, written once when the turn completes.

const MODEL = 'vendor-model';
const VENDOR = JSON.stringify({
  models: {
    vendor: {
      id: MODEL,
      input: 1,
      output: 5,
      cacheRead: 0.1,
      contextWindow: 200_000,
      billing: 'credits',
      efforts: [],
      cache: { mode: 'automatic', writeMultiplier: {}, ttlMs: {}, lifetimeMs: 3_600_000 },
    },
  },
});
const usage = (read) => ({
  model: MODEL,
  input_tokens: 10_000 - read,
  cache_read_input_tokens: read,
  cache_creation_input_tokens: 0,
  output_tokens: 20,
});

test('replies of an automatic cache are learned and stored once, when the turn completes', async () => {
  const store = new Map();
  const h = harness({}, store);
  h.files.set(CONFIG, VENDOR);
  await start(h);
  h.model(MODEL);
  await h.event('config.set', { key: 'model', origin: { kind: 'user' } });
  await h.event('turn.start', { turnId: 'learn', text: 'Next.' });
  h.messages(async () => [user('Next.')]);
  const turn = { ...step, turnId: 'learn', model: MODEL };
  await drain(h.step(turn, { usage: usage(0) }));
  await drain(h.step({ ...turn, index: 1 }, { usage: usage(10_000) }));
  assert.equal(store.has('cache:learned:v1'), false);
  h.messages(async () => [user('Next.'), assistant('done')]);
  await h.event('turn.complete', { turnId: 'learn' });
  const stored = store.get('cache:learned:v1');
  // The host's cache does not depend on effort: the record is keyed by the model id alone.
  assert.deepEqual(Object.keys(stored.models), [MODEL]);
  assert.deepEqual(stored.models[MODEL].gap[0], [1, 0]);
});

// The activity counts and latency the hook keeps across sessions: their reads, writes, resets and failures.

const isStats = (key) => key.startsWith('activity:stats:');

// One whole turn on the session's `model`: its prompt, a routed step, then turn.complete over a transcript where the
// assistant called `tools`.

test('the counts across sessions reach the view and survive a restart', async () => {
  const h = harness(JEV_KEY);
  answering(h, jevResponse('low', LOW, 0, { code: 0.9, ops: 0.1 }));
  await h.event('session.start', { cwd: '/fixture' });
  await turn(h, 't1', 'claude-haiku-5-5', ['Edit']);
  await turn(h, 't2', 'claude-haiku-5-5', ['Edit']);
  assert.deepEqual(h.view().activityStore, savedStats(h.preferences));
  await press(h, 'tab-classifier');
  const lines = texts(await h.render());
  // The session's figure sits in the note of the fit across sessions.
  assert.ok(!lines.includes('THIS SESSION'));
  assert.ok(lines.includes('  2 of 2 · this session 100% · too few to judge'), lines.join('\n'));
  h.surfaces([]);
  const detail = async (r) => (await r.event('command.run', { command: 'router', args: '' })).text;
  assert.match(
    await detail(h),
    /^Tool compatibility across sessions \(not accuracy\): 2 of 2 turns \(100%\) · code\/ops\/explore 2 of 2 \(100%\)$/m,
  );
  await h.event('session.end', { reason: 'clear' });

  // The one record all sessions shared before 1.10.3 still counts.
  h.preferences.set(STORE_KEY, {
    version: 1,
    confusion: { ops: { ops: 3 } },
    runs: {},
    lateral: { taken: 0, refused: 0 },
  });
  const reloaded = harness(JEV_KEY, h.preferences);
  await reloaded.event('session.start', { cwd: '/fixture' });
  assert.equal(reloaded.view().activityStats, null);
  assert.deepEqual(reloaded.view().activityStore, savedStats(h.preferences));
  await press(reloaded, 'tab-classifier');
  const restored = texts(await reloaded.render());
  assert.ok(restored.includes(' · 5 turns since the last reset'), restored.join('\n'));
  assert.ok(restored.includes('  5 of 5 · too few to judge'), restored.join('\n'));
});

test('a corrupted or unreadable stats store shows an empty readout and never breaks the session', async () => {
  for (const [name, preferences] of [
    ['corrupted', new Map([[`${STORE_PREFIX}s0`, { version: 1, confusion: 'text' }]])],
    [
      'unreadable',
      {
        get: (key) => {
          if (isStats(key)) throw new Error('store down');
        },
        set: () => {},
      },
    ],
  ]) {
    const h = harness(JEV_KEY, preferences);
    await h.event('session.start', { cwd: '/fixture' });
    assert.equal(h.view().phase, 'ready', name);
    await press(h, 'tab-classifier');
    const lines = texts(await h.render());
    assert.ok(!lines.includes('ACROSS SESSIONS'), name);
    h.surfaces([]);
    const { text } = await h.event('command.run', { command: 'router', args: '' });
    assert.match(text, /^Tool compatibility across sessions: no labelled turns yet$/m, name);
  }
});

test('/router activities writes the project override, off stops the question, and Undo restores it', async () => {
  const h = harness(JEV_KEY);
  const bodies = answering(h, jevResponse('low', LOW, 0, { code: 0.9, ops: 0.1 }));
  await h.event('session.start', { cwd: '/fixture' });
  await turn(h, 't1', 'claude-haiku-5-5');
  assert.ok(bodies[0].questions.activity);
  const command = async (args) => (await h.event('command.run', { command: 'router', args })).text;
  assert.equal(await command('activities later'), 'Choose activities off, on.');
  assert.equal(await command('activities on'), 'Activity routing is already on.');
  assert.equal(
    await command('activities off'),
    'Saved: activity routing on → off. Applies from the next turn in this project.',
  );
  assert.deepEqual(projectPatch(h), { activityRouting: 'off' });
  await turn(h, 't2', 'claude-haiku-5-5');
  assert.equal(bodies.length, 2);
  assert.equal(bodies[1].questions.activity, undefined);
  assert.equal(h.view().activity, null);
  assert.equal(h.view().activityStats.byActivity.code.turns, 1);
  assert.equal(h.view().activityStats.byActivity.none, undefined);
  await press(h, 'undo');
  assert.deepEqual(projectPatch(h), {});
  await turn(h, 't3', 'claude-haiku-5-5');
  assert.ok(bodies[2].questions.activity);
});

test('a failing stats store or transcript never breaks a turn', async () => {
  const saved = new Map();
  const store = {
    get: (key) => {
      if (isStats(key)) throw new Error('store down');
      return saved.get(key);
    },
    set: (key, value) => {
      if (isStats(key)) throw new Error('store down');
      return saved.set(key, value);
    },
  };
  const h = harness(JEV_KEY, store);
  answering(h, jevResponse('low', LOW, 0, { code: 0.9, ops: 0.1 }));
  await h.event('session.start', { cwd: '/fixture' });
  await turn(h, 't1', 'claude-haiku-5-5', ['Edit']);
  assert.equal(h.requests[0].model, 'claude-sonnet-5-6');
  assert.equal(h.view().activityStats.byActivity.code.turns, 1);
  await h.event('turn.start', { turnId: 't2', text: 'Next.' });
  await drain(h.step({ ...step, turnId: 't2' }));
  h.messages(() => Promise.reject(new Error('transcript gone')));
  await h.event('turn.complete', { turnId: 't2' });
  assert.equal(h.requests.length, 2);
  assert.equal(h.view().activityStats.byActivity.code.turns, 1);
  await h.event('session.end', { reason: 'clear' });
});

test('a turn finishing while the session changes records nothing into the new session', async () => {
  const h = harness(JEV_KEY);
  answering(h, jevResponse('low', LOW, 0, { code: 0.9, ops: 0.1 }));
  await h.event('session.start', { cwd: '/fixture' });
  await turn(h, 't1', 'claude-haiku-5-5', ['Edit']);
  await h.event('turn.start', { turnId: 't2', text: 'Next.' });
  await drain(h.step({ ...step, turnId: 't2' }));
  let release;
  h.messages(() => new Promise((resolve) => (release = () => resolve([user('Next.'), assistant('done', ['Edit'])]))));
  const completing = h.event('turn.complete', { turnId: 't2' });
  for (let i = 0; i < 100 && !release; i += 1) await Promise.resolve();
  await h.event('session.end', { reason: 'clear' });
  h.clear('s2');
  await h.event('session.start', { cwd: '/fixture' });
  release();
  await completing;
  assert.equal(h.view().activityStats, null);
  assert.deepEqual(savedStats(h.preferences).confusion, { code: { code: 1 } });
  assert.deepEqual(savedStats(h.preferences).runs, { code: [1, 0, 0, 0, 0] });
});
