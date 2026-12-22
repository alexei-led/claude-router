import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { main } from './cache-economics.mjs';

const T0 = Date.now() - 3600e3;
const line = (id, model, minute, read, write, extra = {}) =>
  JSON.stringify({
    type: 'assistant',
    timestamp: new Date(T0 + minute * 6e4).toISOString(),
    message: {
      id,
      model,
      stop_reason: 'tool_use',
      usage: {
        input_tokens: 10,
        cache_read_input_tokens: read,
        cache_creation_input_tokens: write,
        cache_creation: { ephemeral_1h_input_tokens: write },
      },
    },
    ...extra,
  });

function fixture(lines) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cache-economics-'));
  const proj = path.join(root, 'proj');
  fs.mkdirSync(proj);
  fs.writeFileSync(path.join(proj, 's.jsonl'), `${lines.join('\n')}\nnot json {\n`);
  return root;
}

async function run(args) {
  const out = [];
  const code = await main(args, (s) => out.push(s));
  return { code, text: out.join('\n') };
}

// 40 continuations on one model, 1 minute apart: the first half hits, the second half misses.
const M = 'claude-sonnet-5-6';
const chain = Array.from({ length: 40 }, (_, i) => {
  const prompt = 10000 + i * 100;
  return i < 20 ? line(`a${i}`, M, i, prompt, 100) : line(`a${i}`, M, i, 0, prompt);
});

test('providers counts hits and misses of continuations by gap', async () => {
  const root = fixture(chain);
  const { code, text } = await run(['providers', root]);
  assert.equal(code, 0);
  assert.match(text, /^claude-sonnet-5-6 \| p1 \| 40 \|/m);
  assert.match(text, /^claude-sonnet-5-6 \| {2}\| 19\/39 m20 \|/m);
});

test('returns reports a return whose old prefix was not read', async () => {
  const root = fixture([
    line('r1', M, 0, 0, 20000),
    line('r2', 'claude-opus-5-6', 1, 0, 20000),
    line('r3', M, 2, 0, 20000),
  ]);
  const { text } = await run(['returns', root]);
  assert.match(text, /"returns":1/);
  assert.match(text, /"no read":1/);
});

test('ttl prices a chain under the oracle and 1h-everywhere', async () => {
  const root = fixture([line('t1', M, 0, 0, 10000), line('t2', M, 1, 10000, 100), line('t3', M, 90, 0, 10100)]);
  const { text } = await run(['ttl', root]);
  assert.match(
    text,
    /^1h everywhere \$\d+ \| best TTL per request \(oracle\) \$\d+ = -?[\d.]+% \| requests written 5m\/1h: \d+\/\d+$/,
  );
});

test('waits sorts a pause by the stop reason before it', async () => {
  const root = fixture([line('w1', M, 0, 0, 100), line('w2', M, 10, 100, 100)]);
  const { text } = await run(['waits', root]);
  assert.match(text, /^5-60m +sub: 0 pauses.*tool: 1 pauses/m);
});

test('unknown subcommand and missing directory fail with a message', async () => {
  assert.equal((await run(['nope'])).code, 2);
  const missing = await run(['providers', path.join(os.tmpdir(), 'cache-economics-missing-dir')]);
  assert.equal(missing.code, 2);
  assert.match(missing.text, /No such directory/);
  assert.equal((await run(['providers', '--days', '0'])).code, 2);
});

test('waits reads the stop reason from the last record of a streamed message', async () => {
  const partial = line('s1', M, 0, 0, 100).replace('"stop_reason":"tool_use"', '"stop_reason":null');
  const final = line('s1', M, 0, 0, 100).replace('"stop_reason":"tool_use"', '"stop_reason":"end_turn"');
  const root = fixture([partial, final, line('s2', M, 10, 100, 100)]);
  const { text } = await run(['waits', root]);
  assert.match(text, /^5-60m +sub: 0 pauses.*human: 1 pauses/m);
});
