// Offline analysis only. The evaluator supplies a frozen list of task/mode/repeat
// cells, independent grades and disjoint charges for each request (including retries).
// Choose the protocol from the frozen plan, never from which attempts happened to finish.
export function trialArms(candidate = 'effort-first') {
  const arms = ['table', 'classic', 'effort-first', 'fixed', 'effort-only'];
  if (candidate === 'effort-first') return arms;
  return candidate === 'goal-first' ? [...arms, candidate] : null;
}
const key = ({ task, mode, repeat }, arm) => JSON.stringify([task, mode, repeat, arm]);

function measure(rows, field, successes) {
  let known = 0;
  let priced = true;
  for (const { charges } of rows) {
    if (!Array.isArray(charges) || !charges.length) {
      priced = false;
      continue;
    }
    for (const charge of charges) {
      for (const part of ['main', 'classifier', 'tools', 'subagents']) {
        const value = charge?.[field]?.[part];
        if (Number.isFinite(value) && value >= 0) known += value;
        else priced = false;
      }
    }
  }
  return { known, perSuccess: priced && successes && Number.isFinite(known) ? known / successes : null };
}

// Keep the frozen task and repeat order, not the (randomized) execution order.
function flips(plan, grades, candidate, controls) {
  const differences = [];
  for (const { task, mode, repeat } of plan) {
    const cell = { task, mode, repeat };
    const candidatePassed = grades.get(key(cell, candidate));
    for (const control of controls)
      if (candidatePassed !== grades.get(key(cell, control)))
        differences.push({ ...cell, control, candidatePassed });
  }
  return differences;
}

export function summarizeTrial(plan, rows) {
  const candidate = plan[0]?.candidate ?? 'effort-first';
  const controls = trialArms(candidate);
  if (!controls || plan.some((cell) => (cell.candidate === undefined ? 'effort-first' : cell.candidate) !== candidate))
    throw new Error('Invalid or mixed trial candidate');
  const pending = new Set();
  for (const cell of plan) {
    if (typeof cell.task !== 'string' || !cell.task || !['balanced', 'cost', 'quality'].includes(cell.mode) ||
      !Number.isSafeInteger(cell.repeat) || cell.repeat < 1)
      throw new Error('Invalid trial plan cell');
    for (const arm of controls) pending.add(key(cell, arm));
  }
  if (!pending.size || pending.size !== plan.length * controls.length) throw new Error('Empty or duplicate trial plan');
  if (new Set(plan.map((cell) => cell.mode)).size !== 1) throw new Error('Trial plan must use one routing mode');

  const grades = new Map();
  let complete = true;
  for (const row of rows) {
    if (!controls.includes(row.arm)) throw new Error('Unknown trial arm');
    const id = key(row, row.arm);
    if (!pending.delete(id) || typeof row.passed !== 'boolean' || (row.candidate === undefined ? 'effort-first' : row.candidate) !== candidate)
      complete = false;
    else grades.set(id, row.passed);
  }
  complete &&= pending.size === 0;
  const arms = {};
  for (const arm of controls) {
    const attempts = rows.filter((row) => row.arm === arm);
    const passed = complete ? attempts.filter((row) => row.passed).length : null;
    arms[arm] = {
      passed,
      equivalent: measure(attempts, 'equivalent', passed),
      cash: measure(attempts, 'cash', passed),
    };
  }
  return { complete, arms, discordances: complete ? flips(plan, grades, candidate, controls) : null };
}
