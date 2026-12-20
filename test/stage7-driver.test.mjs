import assert from 'node:assert/strict';
import test from 'node:test';
import { decisions, opus, profile, sonnet } from '../experiments/adaptive/stage6-client.mjs';
import { checkRoom, partialUsage, stage7Receipt } from '../experiments/adaptive/stage7-run.mjs';

const now = Date.now(),
  reset = now + 1000000;
function fixture(arm, model = sonnet, i = 1) {
  const usage = { input_tokens: 2, cache_read_input_tokens: 10, cache_creation_input_tokens: 5, output_tokens: 4 };
  const costUSD = ((model === sonnet ? 2 : 4) * (2 + 0.5 + 10 + 20)) / 1e6;
  const id = `response-${i}`;
  const stream = (event) => ({ type: 'stream_event', event });
  const decision = {
    mode: 'balanced',
    classified: 'low',
    route: `${model}@low`,
    reason: 'same-route',
    pinned: false,
    ...(arm === 'episode' ? { episode: false, discovery: true } : {}),
  };
  const events = [
    {
      type: 'rate_limit_event',
      rate_limit_info: {
        status: 'allowed',
        isUsingOverage: false,
        overageStatus: 'rejected',
        unifiedWindows: {
          five_hour: { utilization: 0.1, resetsAt: reset },
          seven_day: { utilization: 0.2, resetsAt: reset },
        },
      },
    },
    stream({ type: 'message_start', message: { model, id, usage: { ...usage, output_tokens: 1 } } }),
    { type: 'assistant', message: { model, id, content: [] } },
    stream({ type: 'message_delta', usage: { output_tokens: 4 } }),
    stream({ type: 'message_stop' }),
  ];
  return {
    events,
    decisions: arm === 'native' ? [] : decisions(`router decision ${JSON.stringify(decision)}\n`.repeat(i)),
    jev: arm === 'native' ? 0 : i,
    result: {
      usage,
      subtype: 'success',
      is_error: false,
      modelUsage: {
        [model]: {
          provider: 'firstParty',
          costBasis: 'list',
          inputTokens: 2,
          outputTokens: 4,
          cacheReadInputTokens: 10,
          cacheCreationInputTokens: 5,
          cacheCreationEphemeral5mInputTokens: 0,
          cacheCreationEphemeral1hInputTokens: 5,
          costUSD,
        },
      },
      total_cost_usd: costUSD,
    },
  };
}

for (const arm of ['native', 'effort-only', 'session', 'episode'])
  test(`stage 7 authenticates the ${arm} receipt and keeps prompt text out of diagnostics`, () => {
    const event = fixture(arm);
    event.result.usage.prompt = 'SYNTHETIC_PRIVATE';
    let audit;
    const { entry } = stage7Receipt(arm, 1, event, null, 100, (r) => {
      audit = r;
    });
    assert.ok(audit.accountingComplete);
    assert.doesNotMatch(JSON.stringify(audit), /SYNTHETIC_PRIVATE|response-1/);
    assert.equal(entry.input, 17);
    assert.equal(entry.output, 4);
    assert.equal(entry.jev, arm === 'native' ? 0 : 1);
  });

test('a new model starts with a zero ledger only after an intact earlier receipt', () => {
  const { next } = stage7Receipt('episode', 1, fixture('episode'), null, 1, () => {});
  const second = fixture('episode', opus, 2);
  Object.assign(second.result.modelUsage, next.modelUsage);
  second.result.total_cost_usd += next.total.usd;
  assert.equal(stage7Receipt('episode', 2, second, next, 1, () => {}).entry.requests[0].model, opus);
  assert.throws(() => stage7Receipt('episode', 2, second, undefined, 1, () => {}));
  delete second.result.modelUsage[sonnet];
  assert.throws(() => stage7Receipt('episode', 2, second, next, 1, () => {}));
});
test('a per-turn discrepancy preserves numeric diagnostics and refuses a grade', () => {
  const event = fixture('native');
  event.result.usage.output_tokens = 3;
  let report;
  assert.throws(
    () =>
      stage7Receipt('native', 1, event, null, 1, (r) => {
        report = r;
      }),
    /accounting disagreement/,
  );
  assert.equal(report.accountingComplete, false);
  assert.equal(report.diagnostics.turn.output, 3);
  assert.equal(report.diagnostics.stream.output, 4);
  assert.ok(report.cumulative.usd > 0);
});

test('zero charges, unverified billing, extra model usage and an unexpected Opus control fail closed', () => {
  for (const patch of [
    { costUSD: 0 },
    { provider: 'other' },
    { costBasis: 'other' },
    { cacheCreationEphemeral5mInputTokens: 5 },
  ]) {
    const event = fixture('native');
    Object.assign(event.result.modelUsage[sonnet], patch);
    assert.throws(() => stage7Receipt('native', 1, event, null, 1, () => {}));
  }
  assert.throws(() => stage7Receipt('effort-only', 1, fixture('effort-only', opus), null, 1, () => {}));
  assert.throws(() => stage7Receipt('episode', 1, fixture('session'), null, 1, () => {}));
});
test('the Sonnet-only control has no Opus route and the two Auto configurations differ only by policy', () => {
  assert.equal(profile('native'), null);
  assert.equal(profile('effort-only').routingEngine, 'table');
  assert.deepEqual(Object.keys(profile('effort-only').models), ['sonnet']);
  assert.deepEqual({ ...profile('session'), autoPolicy: 'episode' }, profile('episode'));
  assert.throws(() =>
    checkRoom([], now, now, { ms: 1, requests: 1, input: 5, output: 1, usd: 1, jev: 0 }, { jev: 1 }, true),
  );
});

test('interrupted streams retain bounded numeric evidence without claiming final usage', () => {
  const { events } = fixture('native');
  events[1].event.message.usage.output_tokens = 'SYNTHETIC_PRIVATE';
  const attempt = partialUsage(events.slice(0, 3), null);
  assert.equal(attempt.accountingComplete, false);
  assert.equal(attempt.reportedUSD, null);
  assert.equal(attempt.jevCalls, null);
  assert.equal(attempt.modelRequestStarts, 1);
  assert.deepEqual(attempt.counters, [['message_start', 2, 10, 5, null]]);
  assert.doesNotMatch(JSON.stringify(attempt), /SYNTHETIC_PRIVATE|response-1/);
  const over = partialUsage(Array(513).fill(events[1]), 3);
  assert.equal(over.counters.length, 512);
  assert.equal(over.truncated, true);
});
test('stream pairing permits distinct fragments, not repeated envelopes, final deltas or missing cache counters', () => {
  const event = fixture('native');
  const first = event.events[2];
  first.uuid = 'first';
  const second = { ...first, uuid: 'second' };
  event.events.splice(3, 0, second);
  assert.equal(stage7Receipt('native', 1, event, null, 1, () => {}).entry.requests.length, 1);
  for (const duplicate of [first, event.events[4]]) {
    const bad = structuredClone(event);
    bad.events.splice(4, 0, duplicate);
    assert.throws(() => stage7Receipt('native', 1, bad, null, 1, () => {}));
  }
  first.message.stop_reason = 'end_turn';
  second.message = { ...first.message };
  assert.throws(() => stage7Receipt('native', 1, event, null, 1, () => {}));
  const missing = fixture('native');
  delete missing.events[1].event.message.usage.cache_read_input_tokens;
  missing.result.usage.cache_read_input_tokens = 0;
  const row = missing.result.modelUsage[sonnet];
  row.cacheReadInputTokens = 0;
  row.costUSD = missing.result.total_cost_usd = 0.000064;
  assert.throws(() => stage7Receipt('native', 1, missing, null, 1, () => {}));
});
test('price and stream rejections retain the independently available counters', () => {
  const event = fixture('native');
  event.result.modelUsage[sonnet].costBasis = 'other';
  let audit;
  assert.throws(
    () =>
      stage7Receipt('native', 1, event, null, 1, (r) => {
        audit = r;
      }),
    /provider drift/,
  );
  assert.equal(audit.accountingComplete, false);
  assert.equal(audit.cumulative, null);
  assert.equal(audit.diagnostics.turn.output, 4);
  assert.equal(audit.counters[0].cacheRead, 10);
  const broken = fixture('native');
  broken.events.pop();
  assert.throws(
    () =>
      stage7Receipt('native', 1, broken, null, 1, (r) => {
        audit = r;
      }),
    /unpaired/,
  );
  assert.equal(audit.accountingComplete, false);
  assert.equal(audit.cumulative.output, 4);
  assert.equal(audit.modelRequestStarts, 1);
});
test('quota observations expire independently of their reset and cannot cover a new session forever', () => {
  const { entry } = stage7Receipt('native', 1, fixture('native'), null, 1, () => {});
  const limits = { ms: 3600000, requests: 2, input: 1000, output: 100, usd: 1, jev: 1 };
  const at = entry.rate.at;
  entry.rate.until = at + limits.ms;
  checkRoom([entry], at, at, limits, {}, true);
  assert.throws(() => checkRoom([entry], at + 1800000, at, limits, {}, true), /quota/);
  const stale = fixture('native');
  stale.events.shift();
  assert.throws(
    () =>
      stage7Receipt(
        'native',
        2,
        stale,
        {
          total: { usd: 0, input: 0, read: 0, write: 0, output: 0 },
          modelUsage: {},
          rate: { ...entry.rate, at: now - 2000000 },
          jev: 0,
        },
        1,
        () => {},
      ),
    /quota/,
  );
});
test('stream reply IDs cannot reappear on later turns of a session', () => {
  const { next } = stage7Receipt('native', 1, fixture('native'), null, 1, () => {});
  const repeated = fixture('native');
  const row = repeated.result.modelUsage[sonnet];
  for (const [k, v] of Object.entries(row)) if (typeof v === 'number') row[k] *= 2;
  repeated.result.total_cost_usd *= 2;
  assert.throws(() => stage7Receipt('native', 2, repeated, next, 1, () => {}), /identity/);
});

test('even the first probe requires a fresh independent quota observation', () => {
  const limits = { ms: 60000, requests: 10, input: 1000000, output: 65536, usd: 1, jev: 3 };
  const rate = { five: 0.2, week: 0.4, at: now, until: reset };
  const admit = (reading, reserve = { usd: 0.5 }) => checkRoom([], now, now, limits, reserve, true, reading);
  admit(rate);
  for (const bad of [
    null,
    { ...rate, at: now - 1800000 },
    { ...rate, week: 0.7 },
    { ...rate, five: 0.51 },
    { ...rate, five: null },
    { ...rate, until: now },
    { ...rate, at: now + 1 },
  ]) {
    assert.throws(() => admit(bad), /quota/);
  }
  for (const reserve of [{ usd: 1.01 }, { jev: 4 }, { requests: 11 }, { input: 1000001 }, { output: 65537 }])
    assert.throws(() => admit(rate, reserve), /stop/);
});
test('a late result cannot refresh an old rate event', () => {
  const e = fixture('native');
  e.events[0].observedAt = now - 2000000;
  assert.throws(() => stage7Receipt('native', 1, e, null, 1, () => {}), /quota/);
});
