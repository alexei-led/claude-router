// Offline only. Produces a frozen five-arm plan; it does not prove runtime isolation or authorize execution.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const ARMS = ['table', 'classic', 'effort-first', 'fixed', 'effort-only'];
const MODES = ['balanced', 'cost', 'quality'];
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
  const offset = (repeat - 1) % base.length;
  return [...base.slice(offset), ...base.slice(0, offset)];
};
const ceilCent = (n) => Math.ceil((n - Number.EPSILON) * 100) / 100;

function validate(input) {
  const reasons = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) return ['input must be an object'];
  const { manifest, provenance, orderSeed, budget, isolation, holdout, arms } = input;
  if (!Array.isArray(arms) || stable(arms) !== stable(ARMS))
    reasons.push('all five required arms must be supplied in canonical order');
  if (manifest?.split !== 'dev' || !Array.isArray(manifest?.tasks) || !manifest.tasks.length)
    reasons.push('manifest must contain development tasks only');
  if (
    manifest?.tasks?.some(
      (task) =>
        !task ||
        typeof task !== 'object' ||
        task.split !== 'dev' ||
        typeof task.id !== 'string' ||
        !task.id ||
        !isHash(task.fixtureSha256) ||
        !isHash(task.oracleSha256),
    )
  )
    reasons.push('every task needs a dev label, id, fixture hash and independent oracle hash');
  if (
    manifest?.tasks &&
    new Set(manifest.tasks.filter((task) => task && typeof task === 'object').map((task) => task.id)).size !==
      manifest.tasks.length
  )
    reasons.push('task ids must be unique');
  if (
    manifest &&
    (Object.hasOwn(manifest, 'heldout') || Object.hasOwn(manifest, 'hidden') || Object.hasOwn(manifest, 'oracle'))
  )
    reasons.push('manifest must not include holdout material');
  if (
    !provenance ||
    !/^\d+\.\d+\.\d+$/.test(provenance.releaseVersion ?? '') ||
    !isHash(provenance.checkoutCommit) ||
    !isHash(provenance.pluginSha256)
  )
    reasons.push('exact release version, checkout commit and plugin digest are required');
  if (!isHash(manifest?.sha256)) reasons.push('manifest digest is required');
  else if (manifest.tasks && canonicalManifestDigest(manifest) !== manifest.sha256)
    reasons.push('manifest digest mismatch');
  if (typeof orderSeed !== 'string' || orderSeed.length < 8)
    reasons.push('trial order seed must contain at least 8 characters');
  if (
    !budget ||
    !positive(budget.repeats) ||
    budget.repeats < 2 ||
    !positive(budget.maxAttempts) ||
    !positive(budget.maxMinutesPerAttempt) ||
    !positive(budget.maxArmRuns) ||
    !nonnegative(budget.maxUsd)
  )
    reasons.push(
      'positive repeats (at least two), attempts, minutes, arm-run cap and non-negative spend cap are required',
    );
  if (!budget?.rates || !['input', 'output', 'cacheWrite'].every((key) => nonnegative(budget.rates[key])))
    reasons.push('finite non-negative upper rates for input, output and cache writes are required');
  if (!budget?.tokens || !['input', 'output', 'cacheWrite'].every((key) => positive(budget.tokens[key])))
    reasons.push('positive per-attempt token bounds are required');
  if (!provenance?.expectedReleaseVersion || provenance.releaseVersion !== provenance.expectedReleaseVersion)
    reasons.push('release provenance does not match the exact expected release');
  if (!provenance?.expectedCheckoutCommit || provenance.checkoutCommit !== provenance.expectedCheckoutCommit)
    reasons.push('checkout provenance does not match the exact expected commit');
  if (
    holdout?.split !== 'external' ||
    !isHash(holdout.digest) ||
    !holdout.custodian ||
    holdout.custodian === provenance?.tuner
  )
    reasons.push('holdout must have a disjoint external digest and independent custodian');
  if (isolation?.safe === true || isolation?.sandboxed === true)
    reasons.push('self-declared isolation flags are not proof');
  // A preflight cannot inspect the executor, machine policy, credentials or network namespace.
  reasons.push('runtime isolation must be independently verified before any execution');
  return reasons;
}

export function preflightEffortTrial(input) {
  const blockers = validate(input);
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
  if (input?.mode && !MODES.includes(input.mode)) blockers.push('mode must be cost, balanced or quality');
  if (runs > (input?.budget?.maxArmRuns ?? 0)) blockers.push('computed arm runs exceed the operator run cap');
  if (Number.isFinite(reservationUsd) && Number.isFinite(input?.budget?.maxUsd) && reservationUsd > input.budget.maxUsd)
    blockers.push('computed reservation exceeds the operator spend cap');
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
