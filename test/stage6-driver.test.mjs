import assert from 'node:assert/strict';
import { linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkInit, decisions, opus, profile, sonnet } from '../experiments/adaptive/stage6-client.mjs';
import {
  auditTools,
  budget,
  limits,
  observedRequests,
  quota,
  receipt,
  repeatGate,
} from '../experiments/adaptive/stage6-evidence.mjs';
import { ledgerCommand, ledgerFiles } from '../experiments/adaptive/stage6-tools.mjs';

const route = { mode: 'balanced', classified: 'high', reason: 'upgrade', route: `${opus}@xhigh`, pinned: false };
const msg = (model = opus) => [
  {
    type: 'stream_event',
    event: {
      type: 'message_start',
      message: {
        id: 'a',
        model,
        usage: { input_tokens: 1, cache_read_input_tokens: 4, cache_creation_input_tokens: 5, output_tokens: 1 },
      },
    },
  },
  { type: 'assistant', message: { id: 'a', model, content: [] } },
  { type: 'stream_event', event: { type: 'message_delta', usage: { output_tokens: 7 } } },
  { type: 'stream_event', event: { type: 'message_stop' } },
];
test('native has no profile; the two policies see the same catalog and no background reviews', () => {
  assert.equal(profile('native'), null);
  const c = profile('session');
  assert.deepEqual({ ...c, autoPolicy: 'effort-first' }, profile('effort-first'));
  assert.equal(c.policy.reviewEveryRequests, 0);
});
test('request accounting ignores assistant fragments and uses final stream counters', () => {
  const events = msg();
  events.splice(2, 0, events[1]);
  assert.deepEqual(observedRequests(events, 'session'), [{ model: opus, input: 10, read: 4, write: 5, output: 7 }]);
  assert.throws(() => observedRequests(events.slice(0, -1), 'session'));
  assert.throws(() => observedRequests(events, 'native'));
  assert.throws(() => observedRequests([...events, ...events], 'session'));
});
test('only debug route records feed the passive decision check', () => {
  const rows = decisions(`[debug] router decision ${JSON.stringify(route)}\nunrelated`);
  assert.equal(rows[0].route, route.route);
  const price = ((1 + 0.2 + 10 + 35) * 4) / 1e6;
  const row = {
    arm: 'session',
    turn: 1,
    ms: 1,
    events: msg(),
    result: {
      subtype: 'success',
      total_cost_usd: price,
      modelUsage: {
        [opus]: {
          costUSD: price,
          provider: 'firstParty',
          costBasis: 'list',
          inputTokens: 1,
          cacheReadInputTokens: 4,
          cacheCreationInputTokens: 5,
          cacheCreationEphemeral5mInputTokens: 0,
          cacheCreationEphemeral1hInputTokens: 5,
          outputTokens: 7,
        },
      },
    },
    decisions: rows,
    jev: 1,
    rate: { at: 0, until: 1e14 },
  };
  assert.equal(receipt(row).entry.pair, route.route);
  for (const change of [
    { decisions: [] },
    { decisions: [{ ...route, classified: null }] },
    { events: msg(sonnet) },
    { jev: 0 },
    { decisions: [{ ...route, mode: 'cost' }] },
  ])
    assert.throws(() => receipt({ ...row, ...change }));
});
test('the second block requires actual same-arm return or a grade difference', () => {
  const block = ['native', 'session', 'effort-first'].map((arm) => ({
    arm,
    complete: true,
    analysis: { complete: true, returns: [] },
    grades: Array.from({ length: 4 }, () => ({ step_pass: true })),
  }));
  assert.equal(repeatGate(block), false);
  block[1].analysis.returns.push({ model: sonnet, requestsAway: 1 });
  assert.equal(repeatGate(block), true);
  block[1].analysis.returns = [];
  block[0].grades[0].step_pass = false;
  assert.equal(repeatGate(block), true);
  block[0].complete = false;
  assert.equal(repeatGate(block), false);
});
test('expired quota evidence, overage or exhausted limits stop the next turn', () => {
  assert.throws(() => quota([], null, 1));
  assert.throws(() => quota([{ type: 'rate_limit_event', rate_limit_info: { isUsingOverage: true } }], null, 1));
  const t = { input: 3, output: 1, requests: [{}], usd: 1, jev: 0, rate: { five: 0.51, week: 0.3, at: 0, until: 10 } };
  assert.doesNotThrow(() => budget([t], 0, 1));
  assert.throws(() => budget([t], 0, 1, {}, true));
  assert.throws(() => budget([t], 0, 10));
  for (const k of ['requests', 'input', 'output', 'usd', 'jev'])
    assert.throws(() => budget([t], 0, 1, { [k]: limits[k] + 1 }));
  assert.throws(() => budget([], 0, limits.ms));
});
test('tools reject arbitrary operations and invalid file snapshots before Docker', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'stage6-files-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'ledger'));
  writeFileSync(join(root, 'go.mod'), 'module example');
  writeFileSync(join(root, 'ledger', 'ledger.go'), 'package ledger');
  assert.equal(Object.keys(ledgerFiles(root)).length, 2);
  assert.throws(() => ledgerCommand(null, root, { operation: 'test; echo x' }), /unknown operation/);
  assert.throws(() => ledgerCommand(null, root, { operation: 'commit', subject: '$(id)' }), /invalid subject/);
  symlinkSync('/tmp', join(root, 'link'));
  assert.throws(() => ledgerFiles(root), /unsafe/);
  rmSync(join(root, 'link'));
  linkSync(join(root, 'go.mod'), join(root, 'other'));
  assert.throws(() => ledgerFiles(root), /unsafe/);
});
test('a fixed reference rejects an extra plugin before accepting results', () => {
  const init = { session_id: 's', claude_code_version: 'v', plugins: [{ name: 'router' }] };
  assert.throws(() => checkInit(init, { sid: 's', version: 'v', live: true }), /provenance/);
});

test('a fresh clock cannot erase spending on probes or an interrupted control', () => {
  for (const key of ['requests', 'usd', 'input', 'output', 'jev']) {
    const carry = { [key]: limits[key] - 1 };
    assert.doesNotThrow(() => budget([], 0, 1, { [key]: 1 }, true, carry));
    assert.throws(() => budget([], 0, 1, { [key]: 2 }, true, carry));
  }
});

test('only a matching client-side refusal of a nonexistent ledger tool is nonfatal', () => {
  const missing = 'mcp__ledger__verbose';
  const use = { type: 'assistant', message: { content: [{ type: 'tool_use', name: missing, id: 'r1' }] } };
  const rejected = {
    type: 'tool_result',
    tool_use_id: 'r1',
    is_error: true,
    content: '<tool_use_error>Error: No such tool available: mcp__ledger__verbose</tool_use_error>',
  };
  const answer = (...content) => ({ type: 'user', message: { content } });
  assert.deepEqual(auditTools([use, answer(rejected)], []), { executed: [], unavailable: 1 });
  for (const bad of [
    [],
    [answer({ ...rejected, tool_use_id: 'other' })],
    [answer({ ...rejected, is_error: false })],
    [answer({ ...rejected, content: 'error' })],
    [answer(rejected, rejected)],
  ]) {
    assert.throws(() => auditTools([use, ...bad], []), /tool boundary/);
  }
  assert.throws(() => auditTools([use, answer(rejected)], [{ tool_name: missing }]), /tool boundary/);
  assert.throws(
    () =>
      auditTools(
        [{ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', id: 'r1' }] } }, answer(rejected)],
        [],
      ),
    /tool boundary/,
  );
});
