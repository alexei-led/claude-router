import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { orderFor } from '../scripts/preflight-effort-trial.mjs';

const data = JSON.parse(readFileSync(new URL('../experiments/mod-router/results/stage7-screen.json', import.meta.url)));
const arms = ['native', 'effort-only', 'session', 'episode'];
const decode = (row) => Object.fromEntries(data.fields.map((key, i) => [key, row[i]]));
const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} differs from ${b}`);

test('Stage 7 counts probes separately and reconciles every served request with the scored totals', () => {
  const { rows, total } = data;
  assert.deepEqual(
    rows.map((r) => r.arm),
    [...arms, ...orderFor(arms, data.seed, 'ledger', 1)],
  );
  for (const [i, arm] of rows.entries()) {
    assert.equal(arm.probe, i < 4);
    const turns = arm.turns.map(decode);
    assert.equal(turns.length, arm.probe ? 1 : 16);
    for (const field of ['requests', 'input', 'read', 'write', 'output', 'usd', 'jev'])
      close(sum(turns, field), arm[field]);
    assert.equal(sum(turns, 'ms'), arm.activeMs);
    assert.ok(arm.wallMs >= arm.activeMs);
    const served = {};
    for (const [index, t] of turns.entries()) {
      assert.equal(t.k, index + 1);
      assert.equal(t.served.length, t.requests);
      assert.equal(data.served[t.served[0]], t.pair.split('@')[0]);
      for (const id of t.served) {
        const model = data.served[id];
        assert.ok(model);
        served[model] = (served[model] ?? 0) + 1;
      }
      // The sanitized rows price one model at a time; refuse a mixed turn.
      assert.equal(new Set(t.served).size, 1);
      assert.ok(t.input >= t.read + t.write && t.write >= t.write5m);
      assert.ok(
        t.firstInput <= t.input &&
          t.firstRead <= t.read &&
          t.firstWrite <= t.write &&
          t.firstRead + t.firstWrite <= t.firstInput,
      );
      const rate = t.served[0] === 'S' ? 2 : 4;
      const fresh = t.input - t.read - t.write;
      close(
        (rate * (fresh + 0.05 * t.read + 1.25 * t.write5m + 2 * (t.write - t.write5m) + 5 * t.output)) / 1e6,
        t.usd,
      );
      if (['native', 'effort-only'].includes(arm.arm)) assert.equal(t.served[0], 'S');
      if (arm.arm === 'native') {
        assert.equal(t.jev, 0);
        assert.equal(t.advice, null);
      } else assert.ok(t.jev >= 1 && t.jev <= 2);
      if (t.k === 15) {
        assert.equal(t.grade[1], 7);
        assert.equal(t.grade[2], t.grade[0] === t.grade[1]);
        assert.equal(t.grade[3], true);
      } else assert.equal(t.grade, null);
    }
    assert.deepEqual(arm.models, served);
  }
  for (const key of ['usd', 'requests', 'input', 'output', 'jev', 'activeMs']) close(sum(rows, key), total[key]);
  assert.ok(total.elapsedMs >= sum(rows, 'wallMs'));
});

test('the Stage 7 screen separates the startup difference from the graded escalation', () => {
  const scored = data.rows.filter((r) => !r.probe);
  const [native, episode, table, session] = scored;
  const [d, b, c] = [episode, table, session].map((row) => row.turns.map(decode));
  for (const rows of [b, c, d]) {
    assert.deepEqual(
      rows.map((t) => t.advice),
      c.map((t) => t.advice),
    );
    assert.equal(rows[14].requests, 8);
  }
  assert.deepEqual(
    d.filter((t, i) => t.pair !== c[i].pair).map((t) => t.k),
    [1, 2, 3, 4, 5],
  );
  assert.equal(d[0].discovery, true);
  assert.equal(d[0].pair, `${data.served.S}@low`);
  assert.equal(c[0].pair, `${data.served.S}@xhigh`);
  assert.equal(d[14].pair, `${data.served.O}@xhigh`);
  assert.equal(b[14].pair, `${data.served.S}@xhigh`);
  assert.ok(d.every((t) => t.returnProposed === false));
  for (const r of scored) assert.deepEqual(decode(r.turns[14]).grade, [7, 7, true, true]);
  for (const r of [native, episode, session]) {
    assert.ok(table.usd < r.usd && table.activeMs < r.activeMs && table.wallMs < r.wallMs);
  }
  assert.ok(sum(d.slice(0, 14), 'usd') < sum(b.slice(0, 14), 'usd'));
  assert.ok(d[14].usd > b[14].usd);
});
