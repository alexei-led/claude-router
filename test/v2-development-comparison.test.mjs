import assert from 'node:assert/strict';
import test from 'node:test';
import { compareDevelopmentWork } from '../experiments/adaptive/development-comparison.mjs';

const report = compareDevelopmentWork();
const byId = Object.fromEntries(report.rows.map((row) => [row.id, row]));

test('the projected goal can rule out a cheaper model before any price comparison', () => {
  const read = byId['isolated-read'];
  const design = byId['first-read-hard-goal'];
  assert.deepEqual(read.demandOnly, design.demandOnly);
  assert.equal(read.noReturn.choice, 'switch');
  assert.equal(design.noReturn.choice, 'stay');
  assert.equal(design.noReturn.alternative, 'blocked');
});

test('a favorable no-return comparison stops being decisive when an expired return is possible', () => {
  const row = byId['lock-description'];
  assert.equal(row.noReturn.alternative, 'favorable');
  assert.equal(row.withReturn.alternative, 'not-favorable');
  assert.equal(row.withReturn.choice, 'stay');
});

test('independent labels expose the error without guiding the projected decision', () => {
  const wrong = byId['wrong-design-label'];
  assert.equal(wrong.falseEscalation, true);
  assert.deepEqual(wrong.noReturn, byId['lock-design'].noReturn);
  assert.equal(byId['missing-design-label'].candidateMiss, true);
  assert.equal(byId['missing-design-label'].noReturn.status, 'unknown');
  assert.equal(byId['unknown-horizon'].withReturn.status, 'unknown');
  assert.equal(byId['hard-short-remaining'].withReturn.reason, 'incomplete-reentry-path');
  assert.deepEqual(compareDevelopmentWork(), report);
});
