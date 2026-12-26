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

test('an incomplete or duplicated run blocks every comparison without discarding spend', () => {
  for (const [name, input] of [
    ['empty run', []],
    ['absent arm', rows.filter((row) => row.arm !== 'fixed')],
    ['absent repeat', rows.slice(0, 5)],
    ['duplicate', [...rows, rows[0]]],
    ['unexpected task', [...rows, { ...rows[0], task: 'other' }]],
    ['interrupted run', [{ ...rows[0], passed: null }, ...rows.slice(1)]],
  ]) {
    const result = summarizeTrial(plan, input);
    assert.equal(result.complete, false, name);
    assert.equal(result.arms.table.equivalent.known, input.filter((row) => row.arm === 'table').length * 1.75, name);
    assert.ok(
      Object.values(result.arms).every((arm) => arm.equivalent.perSuccess === null),
      name,
    );
  }
});
