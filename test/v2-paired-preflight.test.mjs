import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { summarizeTrial } from '../experiments/adaptive/effort-trial.mjs';
import { ARMS, canonicalManifestDigest, preflightEffortTrial } from '../scripts/preflight-effort-trial.mjs';

const hash = (text) => createHash('sha256').update(text).digest('hex');
function fixture(overrides = {}) {
  const task = { id: 'dev-a', split: 'dev', fixtureSha256: hash('fixture'), oracleSha256: hash('oracle') };
  const manifest = { split: 'dev', tasks: [task] };
  manifest.sha256 = canonicalManifestDigest(manifest);
  return {
    manifest,
    arms: [...ARMS],
    provenance: {
      releaseVersion: '2.0.0',
      expectedReleaseVersion: '2.0.0',
      checkoutCommit: hash('commit').slice(0, 40),
      expectedCheckoutCommit: hash('commit').slice(0, 40),
      pluginSha256: hash('plugin'),
      expectedPluginSha256: hash('plugin'),
      tuner: 'tuner-a',
    },
    orderSeed: 'frozen-seed-2026',
    mode: 'balanced',
    budget: {
      repeats: 5,
      maxAttempts: 2,
      maxMinutesPerAttempt: 30,
      maxArmRuns: 100,
      maxUsd: 100,
      tokens: { input: 1000, output: 500, cacheWrite: 1000 },
      rates: { input: 1, output: 2, cacheWrite: 3 },
    },
    holdout: { split: 'external', digest: hash('held-out-digest'), custodian: 'evaluator-b' },
    isolation: { safe: true },
    ...overrides,
  };
}

test('preflight deterministically emits counterbalanced cells compatible with trial accounting', () => {
  const input = fixture();
  const result = preflightEffortTrial(input);
  assert.equal(result.ready, false, 'preflight cannot verify the executor isolation');
  assert.deepEqual(result.cells, preflightEffortTrial(input).cells);
  assert.equal(result.plan.length, 5);
  assert.equal(result.cells.length, 25);
  for (let i = 0; i < ARMS.length; i++)
    assert.equal(result.cells[ARMS.length + i].arm, result.cells[ARMS.length - i - 1].arm);
  assert.equal(result.reservation.attempts, 50);
  assert.equal(result.reservation.perAttemptUsd, 0.005);
  assert.equal(result.reservation.usd, 0.3);
  assert.ok(result.blockers.includes('self-declared isolation flags are not proof'));
  assert.ok(result.blockers.includes('runtime isolation must be independently verified before any execution'));
  for (const arm of ARMS) assert.equal(result.cells.filter((cell) => cell.arm === arm).length, 5);
  for (const arm of ARMS) {
    const first = result.cells.find((cell) => cell.arm === arm && cell.repeat === 1);
    const second = result.cells.find((cell) => cell.arm === arm && cell.repeat === 2);
    assert.equal(first.position + second.position, ARMS.length + 1);
  }
  const accountingRows = result.cells.map((cell) => ({ ...cell, passed: true, charges: [] }));
  assert.equal(summarizeTrial(result.plan, accountingRows).complete, true);
});

test('goal-first requires six fresh arms, including the released effort-first control', () => {
  const input = fixture({ candidate: 'goal-first', arms: [...ARMS, 'goal-first'] });
  input.budget.repeats = 2;
  const result = preflightEffortTrial(input);
  assert.equal(result.ready, false);
  assert.equal(result.cells.length, 12);
  assert.equal(result.reservation.attempts, 24);
  assert.deepEqual(
    result.cells.slice(0, 6).map((c) => c.arm),
    result.cells
      .slice(6)
      .reverse()
      .map((c) => c.arm),
  );
  const rows = result.cells.map((c) => ({ ...c, passed: c.arm !== 'effort-first', charges: [] }));
  const trial = summarizeTrial(result.plan, rows);
  assert.equal(trial.complete, true);
  assert.equal(trial.arms['goal-first'].passed, 2);
  assert.equal(trial.arms['goal-first'].cash.perSuccess, null);
  assert.deepEqual(
    trial.discordances.map((f) => [f.control, f.candidatePassed]),
    [
      ['effort-first', true],
      ['effort-first', true],
    ],
  );
  assert.equal(
    summarizeTrial(
      result.plan,
      rows.filter((c) => c.arm !== 'goal-first'),
    ).complete,
    false,
  );
  assert.throws(
    () =>
      summarizeTrial(
        result.plan.map((c, i) => (i ? c : { ...c, candidate: 'effort-first' })),
        rows,
      ),
    /candidate/,
  );
  assert.equal(preflightEffortTrial({ ...input, arms: ARMS }).cells.length, 0);
  assert.equal(preflightEffortTrial({ ...input, candidate: 'unrecognized' }).cells.length, 0);
  input.budget.maxArmRuns = 20;
  assert.equal(preflightEffortTrial(input).cells.length, 0);
});

for (const [name, mutate, expected] of [
  [
    'manifest hash mismatch',
    (x) => {
      x.manifest.sha256 = hash('wrong');
    },
    'manifest digest mismatch',
  ],
  [
    'nested manifest tamper',
    (x) => {
      x.manifest.tasks[0].notes = ['tampered'];
    },
    'manifest digest mismatch',
  ],
  [
    'malformed task row',
    (x) => {
      x.manifest.tasks[0] = null;
    },
    'every task needs',
  ],
  [
    'non-array task collection',
    (x) => {
      x.manifest.tasks = {};
    },
    'manifest must contain development tasks',
  ],
  [
    'nonfinite repeats',
    (x) => {
      x.budget.repeats = Infinity;
    },
    'finite bounded repeats',
  ],
  [
    'oversized repeats',
    (x) => {
      x.budget.repeats = Number.MAX_SAFE_INTEGER;
    },
    'preflight limit',
  ],
  [
    'nonfinite computed cost',
    (x) => {
      x.budget.rates.input = Number.MAX_VALUE;
    },
    'computed reservation is non-finite',
  ],
  [
    'run cap',
    (x) => {
      x.budget.maxArmRuns = 49;
    },
    'computed arm runs exceed',
  ],
  [
    'incomplete arms',
    (x) => {
      x.arms = ARMS.slice(1);
    },
    'all five required arms',
  ],
  [
    'heldout task',
    (x) => {
      x.manifest.tasks[0].split = 'heldout';
      x.manifest.sha256 = canonicalManifestDigest(x.manifest);
    },
    'every task needs a safe dev id',
  ],
  [
    'release mismatch',
    (x) => {
      x.provenance.releaseVersion = '1.43.0';
    },
    'release provenance does not match',
  ],
  [
    'checkout mismatch',
    (x) => {
      x.provenance.checkoutCommit = hash('other');
    },
    'checkout provenance does not match',
  ],
  [
    'tuner is the holdout custodian',
    (x) => {
      x.holdout.custodian = 'tuner-a';
    },
    'holdout needs',
  ],
  [
    'missing tuner identity',
    (x) => {
      delete x.provenance.tuner;
    },
    'holdout needs',
  ],
  [
    'whitespace-case duplicate custodian',
    (x) => {
      x.holdout.custodian = ' TUNER-A ';
    },
    'holdout needs',
  ],
  [
    'cap too low',
    (x) => {
      x.budget.maxUsd = 0.1;
    },
    'computed reservation exceeds',
  ],
  [
    'unknown mode',
    (x) => {
      x.mode = 'automatic';
    },
    'mode must be',
  ],
]) {
  test(`preflight blocks ${name}`, () => {
    const input = fixture();
    mutate(input);
    const result = preflightEffortTrial(input);
    assert.equal(result.ready, false);
    if (
      [
        'run cap',
        'cap too low',
        'non-array task collection',
        'nonfinite repeats',
        'oversized repeats',
        'nonfinite computed cost',
        'unknown mode',
      ].includes(name)
    ) {
      assert.deepEqual(result.plan, []);
      assert.deepEqual(result.cells, []);
      assert.equal(result.reservation, null);
    }
    assert.ok(
      result.blockers.some((reason) => reason.includes(expected)),
      result.blockers.join('; '),
    );
  });
}
