import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONSULT_REPLY_PRIOR, loadConfig } from '../lib/config.mjs';
import {
  consultBudget,
  consultEnabled,
  consultFrequent,
  consultPacket,
  consultPair,
  consultPrice,
  consultReplyMedian,
  consultResult,
  consultSummary,
  emptyConsults,
  mergeConsults,
  recordConsult,
} from '../lib/consultant.mjs';
import { ratesAt } from '../lib/cost.mjs';

const config = loadConfig({ userFile: { consultant: { enabled: true } } });
const current = { model: 'sonnet', effort: 'low' };
const decision = { route: { model: 'opus', effort: 'xhigh' }, tier: 'high', activity: 'code' };
const inputs = { current, decision, nativeModel: config.models.sonnet.id, allowed: undefined };
const pair = consultPair(config, inputs);
const now = Date.UTC(2026, 11, 21);
const prices = { contextTokens: 150_000, replyTokens: CONSULT_REPLY_PRIOR, now, ttl: '1h' };

test('the consultant is opt-in and missing keys inherit the same defaults in each provider profile', () => {
  const defaults = {
    enabled: false,
    when: ['hard', 'failure'],
    model: null,
    effort: null,
    switchWhen: 'cost',
    timeoutSeconds: 120,
  };
  assert.deepEqual(loadConfig().consultant, defaults);
  assert.deepEqual(loadConfig({ provider: 'zai', userFile: { consultant: { when: ['failure'] } } }).consultant, {
    ...defaults,
    when: ['failure'],
  });
});

for (const [setting, value, at = setting] of [
  ['enabled', 'PRIVATE_VALUE'],
  ['when', []],
  ['when', ['hard', 'hard']],
  ['when', ['review']],
  ['model', 'constructor'],
  ['effort', 'PRIVATE_VALUE'],
  ['switchWhen', 'PRIVATE_VALUE'],
  ['switchWhen', { count: 0, minutes: 5 }, 'switchWhen.count'],
  ['switchWhen', { count: 2, minutes: 0 }, 'switchWhen.minutes'],
  ['timeoutSeconds', -1],
  ['unknown', true],
]) {
  test(`bad consultant settings name ${at} without printing the value (${JSON.stringify(value).replaceAll('PRIVATE_VALUE', 'invalid')})`, () => {
    assert.throws(
      () => loadConfig({ userFile: { consultant: { [setting]: value } } }),
      (error) => error.message.includes(`consultant.${at}`) && !error.message.includes('PRIVATE_VALUE'),
    );
  });
}

// The adviser takes the destination's effort, but not a GLM `max` onto another family unless the person set it.
for (const [effort, expected] of [
  [null, 'xhigh'],
  ['max', 'max'],
])
  test(`an Opus adviser for a glm@max destination with consultant.effort ${effort} runs ${expected}`, () => {
    const glm = { ...config.models.opus, id: 'glm-5.4', strength: 2.5, efforts: ['high', 'max'], capability: {} };
    const advised = loadConfig({
      userFile: { models: { glm }, consultant: { enabled: true, model: 'opus', effort } },
    });
    const chosen = { ...decision, route: { model: 'glm', effort: 'max' } };
    assert.equal(consultPair(advised, { ...inputs, decision: chosen }).effort, expected);
  });

test('only enabled Table or Auto routing attempts the chosen trigger', () => {
  assert.equal(consultEnabled(loadConfig(), 'hard', 'auto'), false);
  assert.equal(consultEnabled(config, 'hard', 'auto'), true);
  assert.equal(consultEnabled({ ...config, routingEngine: 'auto' }, 'failure', 'auto'), true);
  assert.equal(consultEnabled({ ...config, routingEngine: 'shadow' }, 'hard', 'auto'), false);
  assert.equal(consultEnabled(config, 'hard', 'manual'), false);
  assert.equal(
    consultEnabled({ ...config, consultant: { ...config.consultant, when: ['hard'] } }, 'failure', 'auto'),
    false,
  );
});

test('a stronger route chooses its model and effort while raising the incumbent effort', () => {
  assert.equal(pair.toModel, config.models.opus.id);
  assert.equal(pair.effort, 'xhigh');
  assert.equal(pair.mainEffort, 'high');
});

test('a downward move, a same-model effort move and user choices do not consult', () => {
  for (const changed of [
    { route: { model: 'haiku', effort: 'high' } },
    { route: { model: 'sonnet', effort: 'high' } },
    { pinned: true },
    { keyword: true },
    { reason: 'forced' },
  ])
    assert.equal(consultPair(config, { ...inputs, decision: { ...decision, ...changed } }), null);
});

test('a named adviser is capped and obeys the host allowlist and model holds', () => {
  const override = { ...config, consultant: { ...config.consultant, model: 'fable', effort: 'max' } };
  const id = config.models.fable.id;
  assert.equal(consultPair(override, inputs).effort, config.models.fable.efforts.at(-1));
  assert.equal(consultPair(override, { ...inputs, held: [id] }).unavailable, true);
  assert.equal(consultPair(override, { ...inputs, allowed: ['sonnet', 'opus'] }).unavailable, true);
});

test('unknown write lifetime falls back to the cheapest configured write premium', () => {
  const cache = config.cache;
  const cheapest = Math.min(...Object.values(cache.writeMultiplier));
  const expected =
    ([pair.from, pair.to].reduce((sum, spec) => {
      const rates = ratesAt(spec, prices.contextTokens, prices.now);
      return sum + (rates.input * cheapest - rates.cacheRead);
    }, 0) *
      prices.contextTokens) /
    1e6;
  assert.equal(consultBudget(config, pair, { ...prices, ttl: null }).switchUsd, expected);
  assert.equal(consultBudget(config, pair, { ...prices, contextTokens: 2_000 }).skip, 'cheaper');
});

test('the reply limit leaves room for the host thinking tokens and keeps the total below the move', () => {
  const budget = consultBudget(config, pair, prices);
  const packet = consultPacket({ pair, trigger: 'hard', prompt: 'Diagnose the routing problem.' }, budget.room);
  assert.equal(consultPrice(packet.finish(), budget).maxTokens, 64_000 - 2048);
  assert.equal(consultPrice('é'.repeat(budget.room), budget), null);
  assert.equal(
    consultBudget(config, { ...pair, adviser: { ...pair.adviser, contextWindow: 5_000 } }, prices).skip,
    'budget',
  );
});

test('the cost frequency gate counts only attempted calls in this cache window', () => {
  const recent = [
    { asked: true, at: now - 10, usd: 1.6 },
    { asked: true, at: now - 3_600_000, usd: 1.5 },
    { asked: false, at: now - 20, usd: 0.9 },
  ];
  const planned = { now, model: pair.fromModel, ttl: '1h', switchUsd: 1.8, consultUsd: 0.3 };
  assert.equal(consultFrequent(config, 'cost', recent, planned), true);
  assert.equal(consultFrequent(config, 'never', recent, planned), false);
  assert.equal(consultFrequent(config, { count: 2, minutes: 5 }, recent, planned), false);
  assert.equal(consultFrequent(config, { count: 1, minutes: 5 }, recent, planned), true);
});

test('observed outputs replace the Stage 4 prior with their median', () => {
  const profile = 'anthropic.123456ab';
  const replies = {
    days: {
      '2026-12-20': {
        'hard|opus@high': {
          replies: {
            [profile]: { 5: 1, 8: 1, 9: 1, 150000: 1 },
            'anthropic.00000000': { 1: 50 },
          },
        },
      },
    },
  };
  assert.equal(consultReplyMedian(profile), CONSULT_REPLY_PRIOR);
  assert.equal(consultReplyMedian(profile, replies), 9);
});

test('the bounded packet quotes just the newest usable evidence without secret or binary files', () => {
  const packet = consultPacket(
    {
      pair,
      trigger: 'failure',
      prompt: 'Work on this.',
      images: true,
      recent: ['Newest prompt', 'Older prompt'],
      paths: ['.env.local', 'vendor/credentials.json', 'x.bin', 'src/ok', '../outside'],
      failure: { command: 'npm test', output: 'Exit code 1', edits: ['An edit'] },
    },
    1_000,
  );
  for (const [path, text] of [
    ['src/secret', 'PRIVATE_FILE'],
    ['src/config', 'PASSWORD=PRIVATE_VALUE'],
    ['x.bin', '\x00src'],
    ['src/oversize', 'x'.repeat(50_000)],
    ['src/ok', 'hello'],
  ])
    packet.addFile(path, text);
  const built = packet.finish();
  assert.ok(Buffer.byteLength(built) <= 1_000);
  const data = JSON.parse(built);
  assert.match(data.note, /Images are not sent/);
  assert.deepEqual(data.recent, ['Newest prompt', 'Older prompt']);
  assert.deepEqual(data.paths, ['x.bin', 'src/ok']);
  assert.deepEqual(data.files, [{ path: 'src/ok', text: 'hello' }]);
  assert.deepEqual(data.failure, { command: 'npm test', output: 'Exit code 1', edits: ['An edit'] });
  assert.doesNotMatch(built, /PRIVATE_VALUE|PRIVATE_FILE/);
  assert.equal(consultPacket({ pair, trigger: 'hard', prompt: 'hi' }, 3), null);
});

test('a tool-less response has list-price usage and advice framed as unverified', () => {
  const result = consultResult(
    config,
    pair,
    {
      isAnswered: true,
      text: 'Check the failing assertion.',
      usage: { input_tokens: 10_000, output_tokens: 3_000 },
    },
    now,
  );
  assert.equal(result.outcome, 'advice');
  const { input, output } = ratesAt(config.models.opus, 10_000, now);
  assert.equal(result.usd, (input * 10_000 + output * 3_000) / 1e6);
  assert.match(result.advice, /Unchecked advice from a consultant \(claude-opus-5-6\)/);
  assert.equal(consultResult(config, pair, { isAnswered: true, text: ' ' }, now).outcome, 'failed:empty');
});

test('the Usage summary includes both triggers and filters by calendar period', () => {
  const cell = {
    asked: 1,
    advice: 1,
    held: 1,
    switched: 0,
    failed: 0,
    usd: 0.1,
    avoidedUsd: 2,
    ms: 1_000,
    skipped: {},
  };
  const store = {
    days: {
      '2026-12-20': { 'failure|opus@high': cell },
      '2026-12-21': { 'hard|opus@high': { ...cell, skipped: { cheaper: 2 } } },
    },
  };
  const today = consultSummary(store, { from: '2026-12-21', to: '2026-12-21' });
  assert.equal(today.asked, 1);
  assert.deepEqual(today.skipped, { cheaper: 2 });
  assert.equal(Object.hasOwn(today.byTrigger.hard, 'avoidedUsd'), false);
  assert.equal(consultSummary(store).asked, 2);
  assert.equal(consultSummary().asked, 0);
});

test('failure reasons survive archive merging without backfilling old counts or preserving arbitrary keys', () => {
  const row = {
    at: now,
    trigger: 'hard',
    model: 'opus',
    effort: 'high',
    asked: true,
    inputTokens: 0,
    outputTokens: 0,
    ms: 0,
    usd: null,
    outcome: 'failed:stopped',
  };
  const current = recordConsult(
    recordConsult(emptyConsults(), row, now),
    { ...row, outcome: 'failed:unattached' },
    now,
  );
  const legacy = structuredClone(current);
  const oldCell = Object.values(Object.values(legacy.days)[0])[0];
  delete oldCell.failures;
  oldCell.failed = 1;
  const newCell = Object.values(Object.values(current.days)[0])[0];
  newCell.failures['test-free-text'] = 99;
  const archive = mergeConsults([legacy, current]);
  const summary = consultSummary(archive);
  assert.equal(summary.failed, 3);
  assert.deepEqual(summary.failures, { stopped: 1, unattached: 1 });
  assert.deepEqual(Object.values(Object.values(archive.days)[0])[0].failures, summary.failures);
  const reset = consultSummary(mergeConsults([archive], now + 1));
  assert.equal(reset.failed, 0);
  assert.deepEqual(reset.failures, {});
});
