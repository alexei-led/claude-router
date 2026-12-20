import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const data = JSON.parse(
  readFileSync(new URL('../experiments/mod-router/results/stage6-ledger.json', import.meta.url), 'utf8'),
);
const { controls, prefixes, full, comparisons } = data;
const decode = (rows, fields) => rows.map((row) => Object.fromEntries(fields.map((key, i) => [key, row[i]])));
const sum = (rows, key) => rows.reduce((n, t) => n + t[key], 0);
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, `${a} differs from ${b}`);
const price = (r, rate) => (rate * (r.input - r.read - r.write + 0.05 * r.read + 2 * r.write + 5 * r.output)) / 1e6;
function verify(rows, summary) {
  assert.equal(rows.length, summary.turns);
  for (const k of ['requests', 'input', 'read', 'write', 'output', 'ms', 'usd']) close(sum(rows, k), summary[k]);
  for (const [i, r] of rows.entries()) {
    assert.equal(r.turn, i + 1);
    assert.ok(r.input >= r.read + r.write);
    close(price(r, r.requestedPair?.includes('opus') ? 4 : 2), r.usd);
  }
}
test('native contributes only the verified 54 turns; no partial grade is transferred', () => {
  assert.equal(controls.interrupted.length, 3);
  assert.deepEqual(
    controls.interrupted.map((r) => r.stopTurn),
    [15, 29, 55],
  );
  assert.equal(controls.postStop.countsTowardRun, false);
  assert.deepEqual(prefixes.native.grades, [
    [15, 6, 7],
    [30, 9, 9],
    [45, 10, 10],
  ]);
  verify(decode(controls.verifiedPrefix, controls.fields), prefixes.native);
});
for (const { arm, turns } of data.arms) {
  const rows = decode(turns, data.fields);
  test(`${arm} totals and checkpoint scores reconcile without a mixed-model turn`, () => {
    const summary = full[arm];
    verify(rows, summary);
    verify(rows.slice(0, 54), prefixes[arm]);
    assert.equal(sum(rows, 'jev'), summary.jev);
    assert.equal(summary.mixed, 0);
    assert.equal(summary.transitions.length, 1);
    assert.equal(summary.transitions[0].turn, 15);
    assert.equal(summary.returns.length, 0);
    const grades = rows.filter((r) => r.grade).map((r) => [r.turn, ...r.grade]);
    assert.deepEqual(grades, summary.grades);
    assert.deepEqual(grades, [
      [15, 7, 7],
      [30, 9, 9],
      [45, 10, 10],
      [55, 9, 9],
    ]);
    for (const [model, count] of Object.entries(summary.models))
      assert.equal(
        sum(
          rows.filter((t) => t.requestedPair.startsWith(`${model}@`)),
          'requests',
        ),
        count,
      );
  });
  test(`${arm} cold re-entry reverses the modeled benefit of returning at turn 16`, () => {
    const [entry, back] = [16, 30].map((n) =>
      data.returnInputs.find((x) => x.arm === arm).first.find((r) => r.turn === n),
    );
    const middle = rows.slice(15, 29);
    const stay = sum(middle, 'usd');
    const switchCost = middle.reduce((n, r) => n + price(r, 2), 0) + (entry.read * (4 - 0.1)) / 1e6;
    const withReentry = switchCost + (back.read * (8 - 0.2)) / 1e6;
    assert.ok(rows[14].requests > 6 && sum(middle, 'requests') > 6);
    assert.ok(switchCost < stay && withReentry > stay);
    close(withReentry - stay, arm === 'session' ? 0.2143048 : 0.2865747);
  });
}
test('headline changes use like-for-like horizons and all incurred spend stays in the ledger', () => {
  for (const [a, b, delta] of [
    [prefixes.native, prefixes['effort-first'], comparisons['effort-firstVsNative54']],
    [prefixes.native, prefixes.session, comparisons.sessionVsNative54],
    [full['effort-first'], full.session, comparisons.sessionVsRelease60],
  ]) {
    assert.equal(a.turns, b.turns);
    for (const [k, v] of Object.entries(delta)) assert.equal(+(100 * (b[k] / a[k] - 1)).toFixed(2), v);
  }
  const [b, c] = data.arms.map((a) => decode(a.turns, data.fields));
  assert.equal(b.filter((t, i) => t.requestedPair !== c[i].requestedPair).length, comparisons.matched.startDifference);
  assert.equal(b.filter((t, i) => t.advice !== c[i].advice).length, comparisons.matched.differentAdvice);
  for (const [k, v] of Object.entries(data.totals)) {
    const prior = [...controls.probes, ...controls.interrupted.map((r) => r.reported)];
    close(sum(prior, k), controls.observedTotals[k]);
    close(sum(prior, k) + sum(Object.values(full), k), v);
  }
});
