import assert from 'node:assert/strict';
import test from 'node:test';
import { compactProposal, compactSummary, readCompact } from '../lib/compact-shadow.mjs';
import { DEFAULTS } from '../lib/config.mjs';
import { decisionRow, readDecisions } from '../lib/decisions.mjs';
import { nativeFacts } from '../lib/route.mjs';

const model = (id, k) => ({ id, input: 5 * k, cacheRead: 0.5 * k, output: 25 * k });
const config = {
  models: { big: model('claude-opus-5-6', 1), small: model('claude-sonnet-5-6', 0.4) },
  cache: { mode: 'explicit', writeMultiplier: { '5m': 1.25 }, ttlMs: { '5m': 300_000 }, warmMarginMs: 0 },
};
const held = { prefixTokens: 300_000, lastAt: 900, requests: 4, ttl: '5m' };
const warmCurrent = { 'claude-opus-5-6': held };
const input = {
  config,
  from: { id: 'claude-opus-5-6', effort: 'high' },
  to: { id: 'claude-sonnet-5-6', effort: 'high' },
  tokens: 300_000,
  states: warmCurrent,
  requests: 4,
  learned: undefined,
  at: 1_000,
  ttl: '5m',
  horizon: 5,
  turnStart: true,
  failing: false,
};
const code = (over) => compactProposal({ ...input, ...over }).code;

test('compacting is proposed only for a clear saving on a large context at a natural break', () => {
  assert.equal(code({}), 'would-compact');
  assert.equal(code({ tokens: 100_000 }), 'small-context');
  assert.equal(code({ turnStart: false }), 'mid-turn');
  assert.equal(code({ failing: true }), 'failing');
  assert.equal(code({ to: { id: 'unlisted', effort: null } }), 'unpriced');
  // The new model still holds the prompt: switching writes nothing, so there is little to save.
  const states = { ...warmCurrent, 'claude-sonnet-5-6': held };
  assert.equal(code({ states }), 'no-clear-saving');
});

test('a cold current model pays to write the summary request', () => {
  const warm = compactProposal(input);
  const cold = compactProposal({ ...input, states: {} });
  assert.equal(Number((warm.usd - cold.usd).toFixed(4)), (300_000 * (5 * 1.25 - 0.5)) / 1e6);
});

test('a row keeps only known compaction fields, and rows without them still read', () => {
  const row = { at: 1, kind: 'start' };
  const read = (compact) => readDecisions({ version: 1, since: 1, rows: [{ ...row, compact }] }).rows[0];
  assert.deepEqual(read(undefined), row);
  assert.deepEqual(read({ code: 'other', wrote: 1 }), row);
  assert.deepEqual(read({ code: 'mid-turn', ctx: 5, note: 'text', usd: 'x' }).compact, { code: 'mid-turn', ctx: 5 });
  assert.equal(readCompact(null), null);
  assert.equal(compactSummary([row]), null);
});

test('a check the consultant already advised on still marks the row as failing', () => {
  const run = (id) => [
    { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'npm test' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'Exit code 1\nboom', is_error: true }] },
  ];
  const edit = [{ role: 'assistant', content: [{ type: 'tool_use', id: 'e', name: 'Edit', input: {} }] }];
  const messages = [{ role: 'user', content: 'Fix the tests.' }, ...run('a'), ...edit, ...run('b')];
  const facts = nativeFacts(
    { context: DEFAULTS.context, policy: DEFAULTS.policy },
    { advisedFailures: ['b'] },
    { messages },
  );
  assert.equal(facts.failure, null);
  assert.equal(decisionRow({ kind: 'start', turnId: 't1', facts }).stuck, true);
});
