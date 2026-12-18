// Offline only. Produces a frozen five-arm plan; it does not prove runtime isolation or authorize execution.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const ARMS = ['table', 'classic', 'effort-first', 'fixed', 'effort-only'];
const MODES = ['balanced', 'cost', 'quality'];
const MAX_CELLS = 5000;
const GIT_SHA = /^[a-f0-9]{40}$/;
const sha = (value) => createHash('sha256').update(value).digest('hex');
const isHash = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const positive = (n) => Number.isSafeInteger(n) && n > 0;
const nonnegative = (n) => Number.isFinite(n) && n >= 0;
const stable = (value) => {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stable(value[key])}`)
      .join(',')}}`;
  return JSON.stringify(value);
};
export const canonicalManifestDigest = (manifest) => sha(stable({ split: manifest.split, tasks: manifest.tasks }));
const orderFor = (seed, task, repeat) => {
  const base = [...ARMS].sort((a, b) => sha(`${seed}:${task}:${a}`).localeCompare(sha(`${seed}:${task}:${b}`)));
  return repeat % 2 === 0 ? base.reverse() : base;
};
const ceilCent = (n) => Math.ceil((n - Number.EPSILON) * 100) / 100;

function hasForbiddenContent(value) {
  if (Array.isArray(value)) return value.some(hasForbiddenContent);
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(
    ([key, item]) =>
      ['hidden', 'heldout', 'referenceanswer', 'oracle'].includes(key.toLowerCase()) || hasForbiddenContent(item),
  );
}

function validate(input) {
  const reasons = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) return ['input must be an object'];
  const { manifest, provenance, orderSeed, budget, holdout, arms } = input;
  if (input.mode !== undefined && !MODES.includes(input.mode)) reasons.push('mode must be cost, balanced or quality');
  if (!Array.isArray(arms) || stable(arms) !== stable(ARMS))
    reasons.push('all five required arms must be supplied in canonical order');
  if (manifest?.split !== 'dev' || !Array.isArray(manifest?.tasks) || manifest.tasks.length === 0) {
    reasons.push('manifest must contain development tasks only');
  } else {
    if (
      manifest.tasks.some(
        (task) =>
          !task ||
          typeof task !== 'object' ||
          task.split !== 'dev' ||
          typeof task.id !== 'string' ||
          !/^[A-Za-z0-9._-]{1,80}$/.test(task.id) ||
          !isHash(task.fixtureSha256) ||
          !isHash(task.oracleSha256) ||
          task.fixtureSha256 === task.oracleSha256,
      )
    )
      reasons.push('every task needs a safe dev id and distinct fixture and oracle hashes');
    const ids = manifest.tasks.filter((task) => task && typeof task === 'object').map((task) => task.id);
    if (new Set(ids).size !== manifest.tasks.length) reasons.push('task ids must be unique');
    if (hasForbiddenContent(manifest)) reasons.push('manifest contains forbidden hidden or oracle content');
    if (!isHash(manifest.sha256)) reasons.push('manifest digest is required');
    else if (canonicalManifestDigest(manifest) !== manifest.sha256) reasons.push('manifest digest mismatch');
  }
  if (
    !provenance ||
    !/^\d+\.\d+\.\d+$/.test(provenance.releaseVersion ?? '') ||
    !GIT_SHA.test(provenance.checkoutCommit ?? '') ||
    !isHash(provenance.pluginSha256)
  )
    reasons.push('exact release version, 40-character checkout commit and plugin digest are required');
  if (!provenance?.expectedReleaseVersion || provenance.releaseVersion !== provenance.expectedReleaseVersion)
    reasons.push('release provenance does not match the exact expected release');
  if (!provenance?.expectedCheckoutCommit || provenance.checkoutCommit !== provenance.expectedCheckoutCommit)
    reasons.push('checkout provenance does not match the exact expected commit');
  if (!provenance?.expectedPluginSha256 || provenance.pluginSha256 !== provenance.expectedPluginSha256)
    reasons.push('plugin provenance does not match the exact expected digest');
  if (typeof orderSeed !== 'string' || orderSeed.length < 8)
    reasons.push('trial order seed must contain at least 8 characters');
  const validBudget =
    budget &&
    positive(budget.repeats) &&
    budget.repeats >= 2 &&
    positive(budget.maxAttempts) &&
    positive(budget.maxMinutesPerAttempt) &&
    positive(budget.maxArmRuns) &&
    nonnegative(budget.maxUsd);
  if (!validBudget)
    reasons.push('finite bounded repeats (at least two), attempts, minutes, arm-run cap and spend cap are required');
  if (budget && (!budget.rates || !['input', 'output', 'cacheWrite'].every((key) => nonnegative(budget.rates[key]))))
    reasons.push('finite non-negative upper rates for input, output and cache writes are required');
  if (budget && (!budget.tokens || !['input', 'output', 'cacheWrite'].every((key) => positive(budget.tokens[key]))))
    reasons.push('positive per-attempt token bounds are required');
  if (
    holdout?.split !== 'external' ||
    !isHash(holdout.digest) ||
    typeof holdout.custodian !== 'string' ||
    holdout.custodian.trim().length < 3 ||
    ['unknown', 'none', 'tbd', 'evaluator'].includes(holdout.custodian.trim().toLowerCase()) ||
    typeof provenance?.tuner !== 'string' ||
    provenance.tuner.trim().length < 3 ||
    ['unknown', 'none', 'tbd', 'evaluator'].includes(provenance.tuner.trim().toLowerCase()) ||
    holdout.custodian.trim().toLowerCase() === provenance?.tuner?.trim().toLowerCase() ||
    (Array.isArray(manifest?.tasks) &&
      manifest.tasks.some((task) => task && [task.fixtureSha256, task.oracleSha256].includes(holdout.digest)))
  )
    reasons.push('holdout needs a distinct external digest and named independent custodian');
  if (input.isolation?.safe === true || input.isolation?.sandboxed === true)
    reasons.push('self-declared isolation flags are not proof');
  // The preflight cannot inspect the executor, machine policy, credentials or network namespace.
  reasons.push('runtime isolation must be independently verified before any execution');
  if (validBudget && Array.isArray(manifest?.tasks)) {
    const cells = manifest.tasks.length * budget.repeats * ARMS.length;
    const attempts = cells * budget.maxAttempts;
    if (!Number.isSafeInteger(cells) || cells > MAX_CELLS)
      reasons.push(`trial exceeds the ${MAX_CELLS}-cell preflight limit`);
    if (!Number.isSafeInteger(attempts) || attempts > budget.maxArmRuns)
      reasons.push('computed arm runs exceed the operator run cap');
    if (
      budget.rates &&
      budget.tokens &&
      ['input', 'output', 'cacheWrite'].every((key) => nonnegative(budget.rates[key]) && positive(budget.tokens[key]))
    ) {
      const estimate =
        (budget.tokens.input * budget.rates.input +
          budget.tokens.output * budget.rates.output +
          budget.tokens.cacheWrite * budget.rates.cacheWrite) /
        1_000_000;
      const reservation = ceilCent(estimate * attempts * 1.2);
      if (!Number.isFinite(estimate) || !Number.isFinite(reservation))
        reasons.push('computed reservation is non-finite');
      else if (reservation > budget.maxUsd) reasons.push('computed reservation exceeds the operator spend cap');
    }
  }
  return reasons;
}

export function preflightEffortTrial(input) {
  const blockers = validate(input);
  const structureBlockers = blockers.filter(
    (reason) =>
      reason !== 'runtime isolation must be independently verified before any execution' &&
      reason !== 'self-declared isolation flags are not proof',
  );
  if (structureBlockers.length)
    return { ready: false, blockers, plan: [], cells: [], arms: [...ARMS], reservation: null };
  const tasks = input?.manifest?.tasks ?? [];
  const repeats = input?.budget?.repeats ?? 0;
  const plan = [];
  for (const task of tasks)
    for (let repeat = 1; repeat <= repeats; repeat++)
      plan.push({ task: task?.id, mode: input.mode ?? 'balanced', repeat });
  const cells = plan.flatMap((cell) =>
    orderFor(input?.orderSeed ?? '', cell.task, cell.repeat).map((arm, position) => ({
      ...cell,
      arm,
      position: position + 1,
    })),
  );
  const attempt =
    input?.budget?.tokens && input?.budget?.rates
      ? (input.budget.tokens.input * input.budget.rates.input +
          input.budget.tokens.output * input.budget.rates.output +
          input.budget.tokens.cacheWrite * input.budget.rates.cacheWrite) /
        1_000_000
      : null;
  const runs = cells.length * (input?.budget?.maxAttempts ?? 0);
  const reservationUsd = Number.isFinite(attempt) ? ceilCent(attempt * runs * 1.2) : null;
  return {
    ready: blockers.length === 0,
    blockers,
    plan,
    cells,
    arms: [...ARMS],
    reservation: {
      attempts: runs,
      perAttemptUsd: attempt,
      usd: reservationUsd,
      capUsd: input?.budget?.maxUsd ?? null,
      contingency: 0.2,
    },
  };
}

if (process.argv[1]?.endsWith('/preflight-effort-trial.mjs')) {
  try {
    const input = JSON.parse(readFileSync(0, 'utf8'));
    process.stdout.write(`${JSON.stringify(preflightEffortTrial(input), null, 2)}\n`);
  } catch {
    process.stdout.write(
      `${JSON.stringify({ ready: false, blockers: ['input must be valid JSON'], plan: [], cells: [], reservation: null })}\n`,
    );
    process.exitCode = 1;
  }
}
