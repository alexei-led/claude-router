import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const data = JSON.parse(readFileSync(new URL('../experiments/mod-router/results/stage8-screen.json', import.meta.url)));
const decode = (row) => Object.fromEntries(data.fields.map((k, i) => [k, row[i]]));
const sum = (rows, k) => rows.reduce((n, t) => n + t[k], 0);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);
test('Stage 8 stops at the first candidate and does not count the post-grade rejection as a win', () => {
  const valid = data.rows.filter((r) => r.complete && !r.probe);
  assert.equal(data.status, 'stopped');
  assert.deepEqual(
    valid.map((r) => [r.arm, r.task]),
    [
      ['session', 1],
      ['effort-only', 1],
    ],
  );
  for (const row of valid) assert.deepEqual(decode(row.turns[1]).grade, [7, 7, true, true]);
  const excluded = data.rows[data.excluded - 1];
  assert.equal(excluded, data.rows.at(-1));
  assert.equal(excluded.complete, false);
  assert.equal(excluded.arm, 'episode');
  assert.equal(excluded.task, 1);
  const hard = decode(excluded.turns[1]);
  assert.equal(hard.reason, 'upgrade');
  assert.equal(hard.pair, 'claude-opus-5-5@xhigh');
  assert.equal(excluded.contrast, 'opus-first');
  assert.ok(data.rows.every((r) => r.task !== 2));
});
test('all probes and the excluded Stage 8 result are charged exactly once', () => {
  const { rows, total } = data;
  assert.equal(rows.filter((r) => r.probe).length, 3);
  for (const row of rows) {
    const turns = row.turns.map(decode);
    assert.equal(turns.length, row.probe ? 1 : 2);
    assert.equal(turns[0].changed, false);
    for (const turn of turns) {
      assert.equal(turn.requests, turn.served.length);
      assert.equal(new Set(turn.served).size, 1);
      assert.equal(turn.pair.split('@')[0], data.served[turn.served[0]]);
      assert.equal(turn.write5m, 0);
      const input = turn.input - turn.read - turn.write;
      assert.ok(input >= 0);
      const rate = turn.served[0] === 'S' ? 2 : 4;
      near(turn.usd, (rate * (input + 0.05 * turn.read + 2 * turn.write + 5 * turn.output)) / 1e6);
    }
    for (const k of ['usd', 'requests', 'input', 'output', 'jev', 'read', 'write']) near(sum(turns, k), row[k]);
    assert.equal(sum(turns, 'ms'), row.activeMs);
  }
  for (const k of ['usd', 'requests', 'input', 'output', 'jev', 'activeMs']) near(sum(rows, k), total[k]);
  near(total.usd, 0.978484);
  assert.equal(total.requests, 36);
  assert.equal(total.jev, 9);
});
