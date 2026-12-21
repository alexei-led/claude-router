import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadConfig } from '../lib/config.mjs';
import * as consultant from '../lib/consultant.mjs';
import { ratesAt } from '../lib/cost.mjs';
import { consultFailureEvidence } from '../lib/facts.mjs';
import { FOLD_MIN, foldKeys, SETTLE_DAYS } from '../lib/ledger-fold.mjs';

const config = loadConfig({ userFile: { consultant: { enabled: true } } });
const { sonnet, opus } = config.models;
const pair = { from: sonnet, to: opus, adviser: opus };
const now = Date.UTC(2026, 11, 21);
const request = { contextTokens: 150_000, now, ttl: '1h', replyTokens: 6_600 };

test('only the incremental miss or write premium is avoided', () => {
  const fee = (cfg) => consultant.consultBudget(cfg, pair, request).switchUsd;
  const policies = [
    [{ mode: 'disabled' }, 0],
    [{ mode: 'automatic' }, [sonnet, opus].reduce((sum, m) => sum + m.input - m.cacheRead, 0)],
    [
      config.cache,
      [sonnet, opus].reduce((sum, m) => {
        const rates = ratesAt(m, request.contextTokens, now);
        return sum + rates.input * config.cache.writeMultiplier['1h'] - rates.cacheRead;
      }, 0),
    ],
  ];
  for (const [cache, rate] of policies)
    assert.ok(
      Math.abs(fee({ ...config, cache: { ...config.cache, ...cache } }) - (rate * request.contextTokens) / 1e6) < 1e-9,
      cache.mode,
    );
});

test('automatic caches use the assumed lifetime, or attempts since the last model move', () => {
  const main = sonnet.id;
  const input = { now, model: main, switchUsd: 1, consultUsd: 0.4, lastMoveAt: now - 1_000 };
  const recent = [{ at: now - 250, asked: true, usd: 0.8 }];
  const withCache = (lifetimeMs) => ({
    ...config,
    cache: { ...config.cache, mode: 'automatic', ttlMs: {}, lifetimeMs },
  });
  assert.equal(consultant.consultFrequent(withCache(500), 'cost', recent, input), true);
  assert.equal(consultant.consultFrequent(withCache(undefined), 'cost', recent, input), true);
  assert.equal(consultant.consultFrequent(withCache(undefined), 'cost', recent, { ...input, lastMoveAt: now }), false);
});

test('an exhausted route with an explicit consultant has no dollar gate or avoided write', () => {
  const cfg = { ...config, consultant: { ...config.consultant, model: 'sonnet' } };
  const exhausted = consultant.consultPair(cfg, {
    current: { model: 'opus', effort: 'xhigh' },
    decision: { route: { model: 'opus', effort: 'xhigh' }, tier: 'high', reason: 'escalation-exhausted' },
    nativeModel: opus.id,
    exhausted: true,
  });
  const budget = consultant.consultBudget(cfg, exhausted, { ...request, contextTokens: 20 });
  assert.equal(budget.switchUsd, 0);
  assert.ok(consultant.consultPrice('tiny context', budget).consultUsd > 0);
  const recent = [{ at: now - 150, asked: true, usd: 0.8 }];
  const input = { now, model: opus.id, ttl: '1h', switchUsd: 0, consultUsd: 0.4, exhausted: true };
  assert.equal(consultant.consultFrequent(cfg, 'cost', recent, input), false);
  assert.equal(consultant.consultFrequent(cfg, { count: 1, minutes: 1 }, recent, input), true);
});

test('unpriced or unknown advisers skip as unavailable, not cheaper', () => {
  for (const key of ['contextWindow', 'output']) {
    const budget = consultant.consultBudget(config, { ...pair, adviser: { ...opus, [key]: undefined } }, request);
    assert.equal(budget.skip, 'unavailable');
  }
});

test('secret files never become packet paths', () => {
  for (const path of [
    'a/.pgpass',
    'a/.htpasswd',
    '.tfstate',
    'a/kubeconfig.yaml',
    'a/terraform.tfstate',
    'a/terraform.tfstate.backup',
    '.docker/config.json',
    'project/kubeconfig',
  ])
    assert.equal(consultant.consultFilePath(path), false, path);
});

test('packet byte density is learned per profile and increases usable room', () => {
  const profile = 'anthropic.123456ab';
  const row = {
    at: now,
    trigger: 'hard',
    model: opus.id,
    effort: 'high',
    asked: true,
    outcome: 'advice',
    ms: 1,
    inputTokens: 500,
    outputTokens: 6_600,
    packetBytes: 1_500,
    profile,
    usd: 0.1,
  };
  const store = consultant.recordConsult(consultant.emptyConsults(), row, now);
  const merged = consultant.mergeConsults([store]);
  const density = consultant.consultPacketDensity(profile, merged);
  assert.equal(density, 3);
  assert.equal(consultant.consultPacketDensity('anthropic.87654321', merged), 1);
  const base = consultant.consultBudget(config, pair, request);
  const learned = consultant.consultBudget(config, pair, { ...request, density });
  assert.ok(learned.room > base.room * 2);
});

test('the failure tail joins tool response blocks with a real line break', () => {
  const id = 'toolu_red';
  const messages = [
    { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'npm test' } }] },
    {
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: id,
          is_error: true,
          content: [
            { type: 'text', text: 'Exit code 1' },
            { type: 'text', text: 'test failed' },
          ],
        },
      ],
    },
  ];
  assert.equal(consultFailureEvidence(messages, { toolId: id }, 500).output, 'Exit code 1\ntest failed');
});

test('folding leaves a session with an outstanding consultation follow-up resumable', () => {
  const future = now + (SETTLE_DAYS + 5) * 86_400_000;
  const keys = Array.from({ length: FOLD_MIN }, (_, i) => [
    `consults:v1:closed-${i}`,
    {
      version: 1,
      since: now,
      days: { '2026-12-21': {} },
    },
  ]);
  const pending = {
    version: 1,
    since: now,
    days: { '2026-12-21': {} },
    pending: [
      {
        kind: 'consult',
        id: 'f'.repeat(32),
        at: now,
        turnId: 'still-owed',
        trigger: 'hard',
        model: opus.id,
        outcome: 'advice',
        followup: 'pending',
      },
    ],
  };
  const liveWindow = {
    ...pending,
    pending: [],
    keepRecentUntil: future + 1,
    recent: [{ asked: true, at: now, usd: 0.1 }],
  };
  const folded = foldKeys([...keys, ['consults:v1:pending', pending], ['consults:v1:window', liveWindow]], {
    read: consultant.readConsults,
    dated: true,
    own: 'consults:v1:archive:next',
    now: future,
  });
  assert.deepEqual(
    folded,
    keys.map(([key]) => key),
  );
});

test('a pending follow-up resides with consultation totals rather than bounded display rows', () => {
  const row = {
    kind: 'consult',
    id: '0'.repeat(32),
    turnId: 'x',
    at: now,
    trigger: 'hard',
    model: opus.id,
    mainModel: sonnet.id,
    effort: 'high',
    asked: true,
    outcome: 'advice',
    ms: 1,
    inputTokens: 500,
    outputTokens: 6_600,
    profile: 'anthropic.123456ab',
    usd: 0.1,
    followup: 'pending',
  };
  const record = consultant.readConsults(consultant.recordConsult(consultant.emptyConsults(), row, now));
  assert.deepEqual(
    record.pending.map((entry) => entry.id),
    [row.id],
  );
  const settled = consultant.recordConsult(record, { ...row, followup: 'held' }, now, true);
  assert.deepEqual(settled.pending, []);
  assert.equal(consultant.consultSummary(settled).held, 1);
  assert.equal(
    consultant.consultSummary(consultant.recordConsult(settled, { ...row, followup: 'held' }, now, true)).held,
    1,
  );
});
