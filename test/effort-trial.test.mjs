import assert from 'node:assert/strict';
import { test } from 'node:test';
import { summarizeTrial } from '../experiments/adaptive/effort-trial.mjs';

const plan = [
  { task: 'first', mode: 'balanced', repeat: 1 },
  { task: 'first', mode: 'balanced', repeat: 2 },
];
const arms = ['table', 'classic', 'effort-first', 'fixed', 'effort-only'];
const cost = { main: 1, classifier: 0.25, tools: 0.5, subagents: 0 };
const rows = plan.flatMap((cell) =>
  arms.map((arm) => ({
    ...cell,
    arm,
    passed: true,
    charges: [{ equivalent: arm === 'fixed' ? { ...cost, classifier: 0 } : cost, cash: { ...cost, main: 0 } }],
  })),
);

test('cost per success includes a failed grade, a retry and every component once', () => {
  const input = structuredClone(rows);
  input[0].passed = false;
  input[5].charges.push(input[5].charges[0]);
  const result = summarizeTrial(plan, input);
  assert.equal(result.complete, true);
  assert.equal(result.arms.table.passed, 1);
  assert.deepEqual(result.arms.table.equivalent, { known: 5.25, perSuccess: 5.25 });
  assert.deepEqual(result.arms.table.cash, { known: 2.25, perSuccess: 2.25 });
  assert.equal(result.arms.fixed.equivalent.perSuccess, 1.5);
});

test('unknown classifier spend blocks only the affected cost measure, not an independent grade', () => {
  const input = structuredClone(rows);
  input[0].charges[0].cash.classifier = null;
  const result = summarizeTrial(plan, input);
  assert.equal(result.arms.table.passed, 2);
  assert.deepEqual(result.arms.table.cash, { known: 1.25, perSuccess: null });
  assert.equal(result.arms.table.equivalent.perSuccess, 1.75);
});

test('no grade passes: known spend remains but the ratio is undefined', () => {
  const result = summarizeTrial(
    plan,
    rows.map((row) => ({ ...row, passed: false })),
  );
  assert.equal(result.complete, true);
  assert.deepEqual(result.arms.classic.equivalent, { known: 3.5, perSuccess: null });
});

for (const [name, input] of [
  ['empty run', []],
  ['absent arm', rows.filter((row) => row.arm !== 'fixed')],
  ['absent repeat', rows.slice(0, 5)],
  ['duplicate', [...rows, rows[0]]],
  ['unexpected task', [...rows, { ...rows[0], task: 'other' }]],
  ['interrupted run', [{ ...rows[0], passed: null }, ...rows.slice(1)]],
]) {
  test(`${name} blocks every comparison without discarding spend`, () => {
    const result = summarizeTrial(plan, input);
    assert.equal(result.complete, false);
    assert.equal(result.arms.table.equivalent.known, input.filter((row) => row.arm === 'table').length * 1.75);
    assert.ok(Object.values(result.arms).every((arm) => arm.equivalent.perSuccess === null));
  });
}

test('a missing or malformed charge cannot produce a price', () => {
  for (const charges of [[], undefined, [{}], [{ equivalent: { ...cost, main: -1 } }]]) {
    const result = summarizeTrial(plan, [{ ...rows[0], charges }, ...rows.slice(1)]);
    assert.equal(result.arms.table.equivalent.perSuccess, null);
  }
});

test('an empty or duplicate plan cannot define the denominator', () => {
  assert.throws(() => summarizeTrial([], []), /plan/);
  assert.throws(() => summarizeTrial([...plan, plan[0]], rows), /plan/);
});

test('equal totals cannot hide opposite outcomes by family or repeat', () => {
  const cases = [...plan, ...plan.map((cell) => ({ ...cell, task: 'second' }))];
  const input = [...rows, ...rows.map((row) => ({ ...row, task: 'second' }))].map((row) => ({
    ...row,
    passed: row.arm === 'effort-first' ? row.task === 'second' : row.task === 'first',
  }));
  const result = summarizeTrial(cases, input.reverse());
  assert.equal(result.arms.table.passed, result.arms['effort-first'].passed);
  assert.deepEqual(
    result.discordances.filter((row) => row.control === 'table'),
    cases.map((cell) => ({
      ...cell,
      control: 'table',
      candidatePassed: cell.task === 'second',
    })),
  );
  assert.equal(result.discordances.length, 16);
});

test('incomplete data cannot masquerade as zero discordances', () => {
  assert.equal(summarizeTrial(plan, rows.slice(1)).discordances, null);
});

test('multiple routing modes cannot be pooled into one trial', () => {
  for (const first of ['cost', 'balanced', 'quality']) {
    for (const other of ['cost', 'balanced', 'quality'].filter((mode) => mode !== first)) {
      const mixed = [...plan.map((cell) => ({ ...cell, mode: first })), { ...plan[0], mode: other }];
      const mixedRows = [
        ...rows.map((row) => ({ ...row, mode: first })),
        ...rows.slice(0, arms.length).map((row) => ({ ...row, mode: other })),
      ];
      assert.throws(() => summarizeTrial(mixed, mixedRows), /mode/i);
    }
  }
  for (const mode of ['cost', 'balanced', 'quality']) {
    const one = plan.map((cell) => ({ ...cell, mode }));
    const oneRows = rows.map((row) => ({ ...row, mode }));
    assert.equal(summarizeTrial(one, oneRows).complete, true);
  }
});
