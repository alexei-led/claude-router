import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { sessionPilotCases } from '../experiments/adaptive/session-pilot-cases.mjs';

const report = JSON.parse(
  readFileSync(new URL('../experiments/mod-router/results/router-2-session-pilot.json', import.meta.url), 'utf8'),
);
const cells = report.sessions.map((s) => ({
  ...s,
  turns: s.turns.map((t) => Object.fromEntries(report.fields.map((f, i) => [f, t[i]]))),
}));
const scored = cells.filter((c) => c.repeat);
const sum = (rows, key) => rows.reduce((n, row) => n + row[key], 0);
const byArm = (arm) => scored.filter((r) => r.arm === arm);
function totals(sessions, expected) {
  const turns = sessions.flatMap((r) => r.turns);
  for (const key of ['requests', 'input', 'read', 'write', 'output', 'jev', 'ms'])
    assert.equal(sum(turns, key), expected[key], key);
  assert.equal(Math.round(1e7 * sum(turns, 'usd')), Math.round(1e7 * expected.usd));
}

test('the public pilot record holds its cases, matched blocks and cache-aware prices', () => {
  assert.equal(createHash('sha256').update(JSON.stringify(sessionPilotCases)).digest('hex'), report.cases);
  assert.equal(cells.length, 21);
  assert.equal(scored.length, 18);
  for (const { id } of sessionPilotCases) {
    const order = (repeat) => scored.filter((c) => c.id === id && c.repeat === repeat).map((c) => c.arm);
    assert.deepEqual(order(1), order(2).reverse());
    assert.deepEqual(order(1).sort(), ['effort-first', 'native', 'session']);
  }
  for (const cell of scored) {
    assert.deepEqual(
      cell.turns.map((t) => t.k),
      [1, 2, 3, 4],
    );
    assert.deepEqual(
      cell.turns.map((t) => t.grade),
      [null, true, null, true],
    );
    assert.ok(cell.turns.every((t) => t.jev === (cell.arm === 'native' ? 0 : 1)));
  }
  for (const t of cells.flatMap((c) => c.turns)) {
    const fresh = t.input - t.read - t.write;
    assert.ok(fresh >= 0);
    assert.equal(Math.round(t.usd * 1e7), fresh * 20 + t.read + t.write * 40 + t.output * 100);
  }
  totals(cells, report.all);
  totals(
    cells.filter((c) => !c.repeat),
    report.probes,
  );
  totals(scored, report.comparison);
  for (const [arm, summary] of Object.entries(report.summary)) {
    const rows = byArm(arm);
    totals(rows, summary);
    assert.equal(sum(rows, 'wallMs'), summary.wallMs);
    assert.equal(
      sum(
        rows.flatMap((r) => r.turns.slice(0, 2)),
        'ms',
      ),
      summary.checkpoint1Ms,
    );
    assert.equal(rows.flatMap((r) => r.turns).filter((t) => t.grade).length, summary.grades);
    for (const [effort, n] of Object.entries(summary.efforts))
      assert.equal(rows.flatMap((r) => r.turns).filter((t) => t.pair === `${report.model}@${effort}`).length, n);
  }
});
