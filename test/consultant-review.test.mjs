import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadConfig } from '../lib/config.mjs';
import * as consultant from '../lib/consultant.mjs';
import { ratesAt } from '../lib/cost.mjs';
import { RETAIN_MS } from '../lib/decisions.mjs';
import { consultFailureEvidence } from '../lib/facts.mjs';
import { archiveValue, FOLD_MIN, foldKeys, SETTLE_DAYS } from '../lib/ledger-fold.mjs';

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
  const input = { now, model: main, switchUsd: 1, consultUsd: 0.4, lastMoveAt: now - 1_000_000 };
  const recent = [{ at: now - 450_000, asked: true, usd: 0.8 }];
  const withCache = (lifetimeMs) => ({
    ...config,
    cache: { ...config.cache, mode: 'automatic', ttlMs: {}, lifetimeMs, warmMarginMs: 100_000 },
  });
  assert.equal(consultant.consultFrequent(withCache(500_000), 'cost', recent, input), false);
  assert.equal(consultant.consultFrequent(withCache(undefined), 'cost', recent, input), true);
  assert.equal(consultant.consultFrequent(withCache(undefined), 'cost', recent, { ...input, lastMoveAt: now }), false);
});

test('unpriced or unknown advisers skip as unavailable, not cheaper', () => {
  for (const key of ['contextWindow', 'output']) {
    const budget = consultant.consultBudget(config, { ...pair, adviser: { ...opus, [key]: undefined } }, request);
    assert.equal(budget.skip, 'unavailable');
  }
});

test('a missing cache read tariff is unavailable, not a cheap move', () => {
  const unpriced = { ...pair, from: { ...pair.from, cacheRead: undefined } };
  assert.equal(consultant.consultBudget(config, unpriced, request).skip, 'unavailable');
});

test('frequency retention covers the longest configured cache, irrespective of the incumbent', () => {
  const cfg = {
    ...config,
    models: {
      ...config.models,
      sonnet: { ...sonnet, cache: { mode: 'automatic', lifetimeMs: 60_000 } },
      opus: { ...opus, cache: { mode: 'automatic', lifetimeMs: 3_600_000 } },
    },
  };
  const window = consultant.consultRetentionWindow(cfg, now);
  assert.equal(window.oldest, now - 3_600_000);
  const row = {
    asked: true,
    at: now - 120_000,
    usd: 0.8,
    outcome: 'failed:error',
    model: opus.id,
    trigger: 'hard',
    effort: 'high',
    ms: 1,
    inputTokens: 0,
    outputTokens: 0,
  };
  const store = consultant.recordConsult(consultant.emptyConsults(), row, now);
  const afterShortModel = consultant.recordConsult(store, { ...row, at: now, usd: 0 }, now, false, window);
  assert.equal(
    consultant.consultFrequent(cfg, 'cost', afterShortModel.recent, {
      now,
      model: opus.id,
      switchUsd: 1,
      consultUsd: 0.4,
    }),
    true,
  );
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
    'kubeconfig-prod.yaml',
    'clusters/prod.kubeconfig',
    'prod.env',
    'config/production.env',
    'config/env.production',
    'api_keys.txt',
    'apikey.txt',
    'docs/API-keys.md',
    'access_keys.csv',
    'infra/terraform.tfvars',
    'keys/signing.p8',
    'keys/server.ppk',
    'client.ovpn',
    'auth.json',
    'config/service-account.json',
    '.my.cnf',
    '.s3cfg',
    '.boto',
    '.terraformrc',
    '.yarnrc.yml',
    'docs/secrets.md',
    'password-store/notes.txt',
    'config/\u017Fecrets.yaml',
    'config/to\u212Aens.json',
  ])
    assert.equal(consultant.consultFilePath(path), false, path);
});

test('ordinary documents and sources are not taken for secret files', () => {
  for (const path of [
    'docs/keyboard.md',
    'docs/password-reset-flow.md',
    'docs/token-budget.md',
    'docs/environment.md',
    'docs/api-design.md',
    'src/env.ts',
    'lib/monkey.mjs',
  ])
    assert.equal(consultant.consultFilePath(path), true, path);
});

for (const text of [
  'DB_PASS=hunter2',
  'DB_PWD=x',
  'export MYSQL_PWD=x',
  'db_pass: x',
  'dbPass = "x"',
  'pass: hunter2',
  'pwd=hunter2',
  'SMTP_PASSPHRASE=x',
  'API_KEYS=a,b',
  'NPM_AUTH=abc',
  'SECRET_KEY_BASE=abc',
  'set DB_PASS=x',
  '$env:DB_PASS = "x"',
  '//registry.example/:_authToken=abc',
  '{"user":"a","password":"x"}',
  '{"user":"a","password":"correct horse battery"}',
  '{"user":"a","password":"a\\"b"}',
  '    client-key-data: LS0tsynthetic',
  '    client-certificate-data: LS0tsynthetic',
  '    client-key-data:\n      LS0tsynthetic',
  'Server=db;User Id=a;Password=x;',
  'DefaultEndpointsProtocol=https;AccountKey=abc==',
  'machine host login me password x',
  'curl -u me:x https://example.test',
  'mysqldump --password=x db',
  '<password>x</password>',
  '\uFEFFAPI_TOKEN=abcd',
  '\uFF24\uFF22\uFF3F\uFF30\uFF21\uFF33\uFF33=x',
]) {
  test(`a file holding ${JSON.stringify(text)} is not evidence`, () => {
    assert.equal(consultant.consultFileText(text), false);
  });
}

for (const text of [
  'PASS: 12 tests',
  'bypass: true',
  'compass: north',
  'pass: the second argument of the callback',
  'pwd: prints the working directory',
  'PWD=/home/someone',
  'max_tokens: 4096',
  'The password reset flow: a user asks for a link, then sets a new password.',
  'Run curl -u "$USER" https://example.test',
]) {
  test(`a file holding ${JSON.stringify(text)} is ordinary text`, () => {
    assert.equal(consultant.consultFileText(text), true);
  });
}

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
        at: future - 1,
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

test('expired pending rows settle as unseen during folding, including old unknown-TTL records', () => {
  const future = now + RETAIN_MS + 10 * 86_400_000;
  const row = {
    at: now,
    kind: 'consult',
    id: 'a'.repeat(32),
    turnId: 'abandoned',
    trigger: 'failure',
    model: opus.id,
    fromModel: sonnet.id,
    followup: 'pending',
    outcome: 'advice',
    asked: true,
    ms: 1,
    inputTokens: 10,
    outputTokens: 10,
    avoidedUsd: 1,
    usd: 0.1,
  };
  const pending = consultant.recordConsult(consultant.emptyConsults(), row, now, false, { keepRecentUntil: null });
  const copies = Array.from({ length: FOLD_MIN }, (_, i) => [`consults:v1:${i}`, pending]);
  const keys = foldKeys(copies, { read: consultant.readConsults, dated: true, own: 'archive', now: future });
  assert.equal(keys.length, FOLD_MIN);
  const archived = archiveValue(
    { read: consultant.readConsults, merge: consultant.mergeConsults, dated: true },
    {
      archive: null,
      keys,
      values: copies.map(([, value]) => value),
      now: future,
      resetAt: null,
      present: new Set(keys),
      done: new Set(),
    },
  );
  const summary = consultant.consultSummary(archived);
  assert.equal(summary.unseen, FOLD_MIN);
  assert.equal(summary.byTrigger.failure.unseen, FOLD_MIN);
  assert.equal(summary.held + summary.switched, 0);
  assert.ok(!Object.hasOwn(summary, 'avoidedUsd'));
});

test('a pending follow-up resides with consultation totals rather than bounded display rows', () => {
  const row = {
    kind: 'consult',
    id: '0'.repeat(32),
    turnId: 'x',
    at: now,
    trigger: 'hard',
    model: opus.id,
    fromModel: sonnet.id,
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
