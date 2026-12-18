import assert from 'node:assert/strict';
import test from 'node:test';
import { rehearsalCase, rehearsalCells, rehearsalGuard } from '../experiments/adaptive/route-rehearsal.mjs';
import { DEFAULTS } from '../lib/config.mjs';

test('the public rehearsal uses six distinct arms in reverse order for each repeated task', () => {
  const cells = rehearsalCells();
  assert.equal(cells.length, 48);
  assert.equal(new Set(cells.map((c) => JSON.stringify(c))).size, 48);
  for (const id of ['counter', 'parse-limit', 'retry', 'report']) {
    const arms = (repeat) => cells.filter((c) => c.id === id && c.repeat === repeat).map((c) => c.arm);
    assert.deepEqual(arms(1), arms(2).reverse());
    assert.deepEqual(arms(1).sort(), ['classic', 'effort-first', 'effort-only', 'fixed', 'goal-first', 'table']);
  }
});

test('the two policies receive the same stimuli and differ only at a qualifying startup', () => {
  for (const id of ['counter', 'parse-limit', 'retry', 'report']) {
    const left = rehearsalCase({ arm: 'effort-first', id });
    const right = rehearsalCase({ arm: 'goal-first', id });
    assert.deepEqual(left.answer, right.answer);
    assert.deepEqual({ ...left.profile, autoPolicy: 'goal-first' }, right.profile);
    assert.equal(left.model, right.model);
    assert.equal(left.expected !== right.expected, id === 'counter');
  }
});

test('the mock endpoint rejects a missing or duplicate classification, an extra step and late requests', () => {
  const classifier = DEFAULTS.classifiers.jev.model;
  const model = DEFAULTS.models.opus.id;
  const admit = rehearsalGuard(0, false);
  assert.throws(() => admit('main', model, 1));
  admit('classifier', classifier, 2);
  assert.throws(() => admit('classifier', classifier, 2));
  assert.throws(() => admit('main', 'unexpected', 3));
  admit('main', model, 4);
  admit('main', model, 5);
  assert.throws(() => admit('main', model, 6));
  const fixed = rehearsalGuard(0, true);
  assert.throws(() => fixed('classifier', classifier, 1));
  assert.throws(() => fixed('main', model, 30001));
});
