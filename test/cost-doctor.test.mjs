import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { costDoctor } from '../scripts/cost-doctor.mjs';

const NOW = Date.parse('2026-12-20T12:00:00Z');
const at = (minute) => new Date(NOW - 86_400_000 + minute * 60_000).toISOString();
const SECRET = 'do-not-print-this';

function reply(id, minute, { model = 'claude-sonnet-5-6', read = 0, write = 0, ttl = '5m', tool } = {}) {
  return {
    type: 'assistant',
    requestId: id,
    timestamp: at(minute),
    message: {
      model,
      content: [tool ? { type: 'tool_use', name: tool, input: { command: SECRET } } : { type: 'text', text: SECRET }],
      usage: {
        input_tokens: 0,
        cache_read_input_tokens: read,
        cache_creation_input_tokens: write,
        cache_creation: { [`ephemeral_${ttl}_input_tokens`]: write },
      },
    },
  };
}

test('the cost doctor reports measured cost, expiries and switches once, and no transcript text', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cost-doctor-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const main = [
    reply('a', 0, { model: 'claude-sonnet-5-5', write: 400_000, tool: 'Bash' }),
    // A tool ran past the 5 minute cache: 400K written again.
    reply('b', 10, { model: 'claude-sonnet-5-5', write: 400_000 }),
    // The person came back after it: written again.
    reply('c', 30, { model: 'claude-sonnet-5-5', write: 400_000, tool: 'AskUserQuestion' }),
    // Waiting on a question is waiting for the person, not for a tool.
    reply('d', 40, { model: 'claude-sonnet-5-5', write: 400_000 }),
    reply('e', 41, { model: 'claude-opus-5-6', write: 401_000 }),
    {
      type: 'system',
      subtype: 'compact_boundary',
      uuid: 'z',
      timestamp: at(60),
      compactMetadata: { trigger: 'auto', preTokens: 401_000, postTokens: 20_000, durationMs: 90_000 },
    },
    // A long pause across a compaction is not an expiry.
    reply('f', 90, { model: 'claude-opus-5-6', write: 20_000 }),
  ];
  const lines = (rows) => `${rows.map((row) => JSON.stringify(row)).join('\n')}\nnot json\n`;
  mkdirSync(join(dir, 'p', 's', 'subagents'), { recursive: true });
  writeFileSync(join(dir, 'p', 's.jsonl'), lines(main));
  // A resumed session repeats the history in its own file.
  writeFileSync(join(dir, 'p', 't.jsonl'), lines(main));
  writeFileSync(
    join(dir, 'p', 's', 'subagents', 'agent-1.jsonl'),
    lines([
      reply('g', 0, { write: 20_000, tool: 'Bash' }),
      reply('h', 20, { model: 'claude-sonnet-5-6', read: 20_000, write: 100 }),
    ]),
  );

  const report = await costDoctor({ dirs: [dir], now: NOW });

  assert.match(report, /estimate at list price/);
  // Every model is priced, so no request is left out of the dollars.
  assert.doesNotMatch(report, /no list price/);
  assert.match(report, /8 requests \(2 by subagents\)/);
  // Four 400K Sonnet writes at $2.50 a million, one 401K and one 20K Opus write at $5.
  assert.match(report, /main thread \$6\.10/);
  assert.match(report, /up to 500K +5 requests +2\.0M tokens +\$6\.00 +98%/);
  assert.match(report, /1 auto compactions, median 401K to 20K tokens in 90 s/);
  assert.match(report, /main, during a tool call +1 times +400K tokens +\$0\.96/);
  assert.match(report, /main, waiting for the next prompt +2 times +800K tokens +\$1\.92/);
  // The subagent read its cache, so its long tool call cost nothing.
  assert.match(report, /subagent, during a tool call +0 times/);
  assert.match(report, /1 switches, 401K tokens written, \$2\.00/);
  assert.match(report, /\/autocompact 300k/);
  assert.match(report, /"promptCacheTtl": "1h"/);
  assert.doesNotMatch(report, /subagentPromptCacheTtl/);
  assert.ok(!report.includes(SECRET));
});

test('a repeated input count is one miss, and each model keeps its own cache lifetime', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cost-doctor-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repeated = reply('s', 0, { model: 'hf:deepseek-ai/DeepSeek-V4.1-Flash' });
  Object.assign(repeated.message.usage, { input_tokens: 200_000, cache_creation_input_tokens: 200_000 });
  const rows = [
    repeated,
    // Sonnet writes for an hour, Opus for five minutes; Sonnet returns on a read alone and writes again 10 minutes on.
    reply('a', 1, { write: 400_000, ttl: '1h' }),
    reply('b', 2, { model: 'claude-opus-5-6', write: 400_000 }),
    reply('c', 3, { read: 400_000 }),
    reply('d', 13, { write: 400_000 }),
  ];
  writeFileSync(join(dir, 's.jsonl'), rows.map((row) => JSON.stringify(row)).join('\n'));

  const report = await costDoctor({ dirs: [dir], now: NOW });

  assert.match(report, /up to 200K +1 requests +200K tokens/);
  assert.match(report, /main, waiting for the next prompt +0 times/);
});
