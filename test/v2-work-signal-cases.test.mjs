import assert from 'node:assert/strict';
import test from 'node:test';
import { developmentCases, evaluateDevelopmentCases } from '../experiments/adaptive/work-signals-cases.mjs';

test('public matched development cases expose both gains and regressions against demand alone', () => {
  const report = evaluateDevelopmentCases();
  assert.equal(report.rows.length, developmentCases.length);
  assert.ok(report.counts.changed > 0);
  assert.ok(report.counts.improved > 0);
  assert.ok(report.counts.regressed > 0);
  assert.ok(report.counts.unknownFloor > 0);
  assert.ok(report.counts.unknownScenario > 0);
  for (const row of report.rows) {
    assert.equal(row.baseline, row.demand);
    assert.ok(row.projected >= row.baseline);
  }
});

test('matched read and subject operations change only the signal under test', () => {
  const byId = Object.fromEntries(evaluateDevelopmentCases().rows.map((row) => [row.id, row]));
  assert.equal(byId['isolated-read'].projected, 1);
  assert.equal(byId['first-read-hard-goal'].projected, 3);
  assert.equal(byId['lock-description'].projected, 1);
  assert.equal(byId['lock-design'].projected, 3);
  assert.equal(byId['wrong-design-label'].regressed, true);
  assert.equal(byId['missing-design-label'].floor, null);
  assert.equal(byId['missing-design-label'].candidateMiss, true);
});

test('risk recovery and duration contrasts report bounded scenarios without inferring probabilities', () => {
  const byId = Object.fromEntries(evaluateDevelopmentCases().rows.map((row) => [row.id, row]));
  assert.equal(byId['data-loss-risk'].projected, 3);
  assert.equal(byId['stale-test'].projected, 3);
  assert.equal(byId['repeated-failure'].projected, 3);
  assert.deepEqual(byId['hard-one'].scenario.difficultRequests, { min: 1, max: 1 });
  assert.deepEqual(byId['hard-bounded'].scenario.difficultRequests, { min: 1, max: 6 });
  assert.equal(byId['hard-short-remaining'].scenario.requests, 2);
  assert.deepEqual(byId['hard-bounded'].scenario.returns, [false, true]);
  assert.equal(byId['unknown-horizon'].scenario, null);
});

test('each case has an explicit expected baseline/projected contrast and unknowns are not zero', () => {
  const report = evaluateDevelopmentCases();
  for (const row of report.rows) {
    const fixture = developmentCases.find((item) => item.id === row.id);
    assert.equal(row.projected, fixture.expectedProjected, row.id);
    assert.equal(row.baseline, fixture.input.demand, row.id);
  }
  assert.equal(report.rows.find((row) => row.id === 'missing-design-label').floor, null);
  assert.equal(report.rows.find((row) => row.id === 'unknown-horizon').scenario, null);
  assert.deepEqual(evaluateDevelopmentCases(), report);
});

test('each declared contrast changes exactly one bounded signal', () => {
  const byId = Object.fromEntries(developmentCases.map((item) => [item.id, item]));
  for (const [left, right, field] of [
    ['isolated-read', 'first-read-hard-goal', 'goal'],
    ['lock-description', 'lock-design', 'operation'],
    ['lock-apply', 'lock-diagnose', 'operation'],
    ['isolated-read', 'data-loss-risk', 'risk'],
    ['isolated-read', 'stale-test', 'verification'],
    ['isolated-read', 'repeated-failure', 'verification'],
    ['hard-one', 'hard-bounded', 'duration'],
    ['hard-bounded', 'hard-short-remaining', 'remaining'],
  ]) {
    const a = byId[left].input;
    const b = byId[right].input;
    assert.deepEqual(
      Object.keys(a).filter((key) => a[key] !== b[key]),
      [field],
      `${left} vs ${right}`,
    );
  }
});

test('the fixed development report exposes its small synthetic sample and missing evidence', () => {
  assert.deepEqual(evaluateDevelopmentCases().counts, {
    changed: 12,
    improved: 11,
    regressed: 1,
    baselineMiss: 12,
    candidateMiss: 1,
    falseEscalation: 1,
    unknownFloor: 1,
    unknownScenario: 1,
    unknownOperation: 1,
  });
});
