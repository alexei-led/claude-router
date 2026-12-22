import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  assertComparisonControls,
  countRouteReversals,
  loadPolicy,
  runSequence,
} from '../experiments/adaptive/comparison-runner.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

const frozenArms = (baselineRoute = 'claude-opus-5-6', candidateRoute = 'claude-sonnet-5-6') => {
  const requests = (model, effort = 'high') => Array.from({ length: 4 }, () => ({ model, effort }));
  return {
    Table: { requests: requests('claude-opus-5-6', 'xhigh') },
    'Auto baseline': { requests: requests(baselineRoute) },
    'D3 only': { requests: requests(candidateRoute) },
    'step only': {
      requests: requests(baselineRoute).map((request, index) => ({
        ...request,
        effort: index === 2 ? 'medium' : 'high',
      })),
    },
  };
};

test('policy loader refuses an implicit checkout', async () => {
  await assert.rejects(loadPolicy(), /Explicit checkout root required/);
});

test('same-checkout comparison smoke returns five arms for three catalogs', async () => {
  const policy = await loadPolicy(root);
  for (const catalog of ['mixed', 'weak-plan-control', 'shared-step']) {
    const result = runSequence(policy, policy, catalog);
    assert.equal(result.baselineFidelity, false);
    assert.deepEqual(Object.keys(result.arms), ['Table', 'Auto baseline', 'D3 only', 'step only', 'D3 + step']);
    for (const arm of Object.values(result.arms)) {
      assert.equal(arm.requestCount, 4);
      assert.equal(arm.observedRequests, 4);
      assert.equal(arm.payment.plan + arm.payment.credits + arm.payment.unknown, 4);
      assert.equal(arm.unpricedRequests, 0);
      assert.equal(arm.cache.reads + arm.cache.writes + arm.cache.uncachedInput, 4000);
      assert.equal(arm.taskAcceptance, 'unknown');
      assert.equal(arm.requests[0].taskCheck, 'not-observed');
      assert.equal(arm.observedCheckStatus, 'passed');
      assert.ok(arm.estimatedUsd.lowerUsd <= arm.estimatedUsd.upperUsd);
      assert.ok(Number.isInteger(arm.modelSwitches));
      assert.ok(Number.isInteger(arm.effortSwitches));
      assert.ok(Number.isInteger(arm.abAReversals));
      assert.ok(Number.isInteger(arm.capability.regressions));
      assert.ok(Number.isInteger(arm.capability.missedUpgrades));
      assert.ok(Number.isInteger(arm.capability.missingRatings));
    }
    assert.deepEqual(
      result.arms.Table.requests.map(({ model, effort }) => `${model}@${effort}`),
      Array(4).fill('claude-opus-5-6@xhigh'),
    );
    if (catalog === 'mixed') assert.equal(result.arms['D3 only'].requests[0].model, 'claude-sonnet-5-6');
    if (catalog === 'weak-plan-control') assert.equal(result.arms['D3 only'].requests[0].model, 'claude-opus-5-6');
    if (catalog === 'shared-step') {
      assert.equal(result.arms['step only'].capability.regressions, 2);
      assert.equal(result.arms['step only'].abAReversals, 1);
      assert.equal(result.arms['step only'].effortSwitches, 2);
      assert.equal(result.arms['Auto baseline'].capability.regressions, 0);
      assert.equal(result.arms['Auto baseline'].abAReversals, 0);
      assert.equal(result.arms['Auto baseline'].effortSwitches, 0);
      assert.equal(result.arms['step only'].requests[2].effort, 'medium');
      assert.equal(result.arms['step only'].requests[3].effort, 'high');
    }
  }
});

test('comparison controls accept frozen expected sequences', () => {
  assert.equal(assertComparisonControls('mixed', frozenArms()), true);
  assert.equal(assertComparisonControls('weak-plan-control', frozenArms('claude-opus-5-6', 'claude-opus-5-6')), true);
  assert.equal(assertComparisonControls('shared-step', frozenArms()), true);
});

test('comparison controls reject a negative baseline and a weak-plan control flip', () => {
  const badTable = frozenArms();
  badTable.Table.requests[0].effort = 'medium';
  assert.throws(() => assertComparisonControls('mixed', badTable), /Table sequence fidelity/);
  const badBaseline = frozenArms();
  badBaseline['Auto baseline'].requests[1].model = 'claude-sonnet-5-6';
  assert.throws(() => assertComparisonControls('mixed', badBaseline), /Baseline sequence fidelity/);
  assert.throws(
    () => assertComparisonControls('weak-plan-control', frozenArms('claude-opus-5-6', 'claude-sonnet-5-6')),
    /Weak-plan negative control/,
  );
});

test('CLI fails closed when both roots are the current checkout', () => {
  assert.throws(
    () =>
      execFileSync(
        process.execPath,
        ['experiments/adaptive/comparison-runner.mjs', '--baseline', root, '--candidate', root],
        { encoding: 'utf8' },
      ),
    (error) => error.status !== 0 && /Baseline sequence fidelity assertion failed/.test(error.stderr),
  );
});

test('reversal metric compresses repeated routes and counts A-B-B-A once', () => {
  assert.equal(countRouteReversals(['A', 'B', 'B', 'A']), 1);
  assert.equal(countRouteReversals(['A', 'B', 'A', 'B']), 2);
});
