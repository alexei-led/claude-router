import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { loadConfig } from '../lib/config.mjs';
import {
  accountRows,
  accountText,
  parseQuota,
  planFacts,
  pressuredAccounts,
  proxyKey,
  quotaUrl,
  STALE_MS,
} from '../lib/quota.mjs';

const REPLY = readFileSync(new URL('./fixtures/quota-v1.json', import.meta.url), 'utf8');
const NOW = Date.parse('2026-12-27T12:00:00Z');
const plan = (id, account) => ({ id, billing: 'plan', account });
const config = {
  models: {
    claude: { id: 'claude-sonnet-5-6', billing: 'plan' },
    work: plan('gpt-work[1m]', 'codex-work'),
    mine: plan('gpt', 'codex-personal'),
    spare: plan('gpt-spare', 'codex-spare'),
    open: plan('hf:vendor/Open-Model', 'synthetic'),
    credit: { id: 'other', billing: 'credits' },
  },
};

test('only a well-formed version 1 reply is data', () => {
  assert.equal(parseQuota(REPLY).length, 4);
  const reply = JSON.parse(REPLY);
  const broken = [
    '',
    '[]',
    JSON.stringify({ ...reply, version: 2 }),
    JSON.stringify({ ...reply, accounts: {} }),
    REPLY.replace('"used_percent": 42.5', '"used_percent": "42.5"'),
    REPLY.replace('"used_percent": 100', '"used_percent": 101'),
    REPLY.replace('"resets_at": "2026-12-27T14:00:00Z"', '"resets_at": 1'),
    REPLY.replace('"status": "unknown"', '"status": "ok"'),
  ];
  for (const text of broken) assert.equal(parseQuota(text), null, text.slice(0, 80));
});

test('rows show each other plan account, and no current reading is unknown', () => {
  const rows = (now) => accountRows(config, parseQuota(REPLY), now).map((row) => accountText(row));
  const at = rows(NOW);
  assert.match(at[0], /^codex-work 100% \(resets .+, 0m old\)$/);
  assert.match(at[1], /^codex-personal 42% \(resets .+, 1m old\)$/);
  assert.equal(at[2], 'codex-spare unknown');
  assert.equal(at[3], 'synthetic 38% (regenerates, 0m old)');
  // A reading with no reset time goes stale; one with a reset time counts until then.
  const later = rows(NOW + STALE_MS + 1);
  assert.equal(later[3], 'synthetic unknown (15m old)');
  assert.match(later[0], /^codex-work 100%/);
  // Past its 5h reset the account's weekly window is what is left.
  assert.match(rows(Date.parse('2026-12-27T15:00:00Z'))[0], /^codex-work 71%/);
  // A provider can send a long fraction. It is cut, not rounded: 84.96 is not yet at the 85% threshold.
  const long = parseQuota(REPLY.replace('"used_percent": 42.5', '"used_percent": 84.96125371428571'));
  assert.match(accountText(accountRows(config, long, NOW)[1]), /^codex-personal 84% /);
  assert.deepEqual(accountRows(config, undefined, NOW), []);
});

test('pressure joins the Claude windows with the proxy accounts at 85%', () => {
  const quota = parseQuota(REPLY);
  const claude = { rateLimits: [{ kind: 'seven_day', percentUsed: 85, resetsAt: '2026-12-30T00:00:00Z' }] };
  assert.deepEqual(pressuredAccounts(config, null, quota, NOW), ['codex-work']);
  assert.deepEqual(pressuredAccounts(config, claude, quota, NOW), ['plan', 'codex-work']);
  assert.deepEqual(pressuredAccounts(config, claude, null, NOW), ['plan']);
  assert.equal(pressuredAccounts(config, null, null, NOW), false);
  assert.equal(pressuredAccounts(config, null, quota, Date.parse('2026-12-27T15:00:00Z')), false);
  // The defaults hold Claude models alone, where the proxy has nothing to say.
  assert.deepEqual(pressuredAccounts(loadConfig({}), claude, quota, NOW), ['plan']);
});

test('an account is full only while a current window that does not regenerate is at 100%', () => {
  const claude = (percentUsed) => ({
    rateLimits: [{ kind: 'seven_day', percentUsed, resetsAt: '2026-12-30T00:00:00Z' }],
  });
  const full = (usage, text = REPLY, now = NOW) => planFacts(config, usage, parseQuota(text), now).planFull;
  assert.deepEqual(full(claude(99)), ['codex-work']);
  assert.deepEqual(full(claude(100)), ['plan', 'codex-work']);
  assert.equal(full(null, REPLY, Date.parse('2026-12-27T15:00:00Z')), false);
  // A regenerating budget comes back by itself, and a window without a reset time goes stale.
  const synthetic = REPLY.replace('"used_percent": 38', '"used_percent": 100');
  assert.deepEqual(full(null, synthetic), ['codex-work']);
  const hard = synthetic.replace(/,\s*"next_regen_at"[^,]*,\s*"regen_percent": 2/, '');
  assert.deepEqual(full(null, hard), ['codex-work', 'synthetic']);
  assert.deepEqual(full(null, hard, NOW + STALE_MS + 1), ['codex-work']);
});

test('the token goes to plain http on loopback only, and alone', () => {
  assert.equal(quotaUrl('http://127.0.0.1:8080/'), 'http://127.0.0.1:8080/_proxy/quota');
  assert.equal(quotaUrl('http://localhost:8080'), 'http://localhost:8080/_proxy/quota');
  assert.equal(quotaUrl('http://[::1]:8080'), 'http://[::1]:8080/_proxy/quota');
  for (const base of [
    undefined,
    'https://127.0.0.1:8080',
    'http://example.com',
    'http://127.0.0.1.example.com',
    'http://user@127.0.0.1',
  ])
    assert.equal(quotaUrl(base), null, String(base));
  assert.equal(proxyKey('Authorization: Bearer secret\nx-claude-proxy-key: local\nX-Other: 1'), 'local');
  assert.equal(proxyKey('Authorization: Bearer secret'), null);
  assert.equal(proxyKey('X-Claude-Proxy-Key:  \nX-Other: 1'), null);
});
