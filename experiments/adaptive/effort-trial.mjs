// Offline analysis only. The evaluator supplies a frozen list of task/mode/repeat
// cells, independent grades and disjoint charges for each request (including retries).
const ARMS = ['table', 'classic', 'effort-first', 'fixed', 'effort-only'];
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
function flips(plan, grades) {
  const differences = [];
  for (const { task, mode, repeat } of plan) {
    const cell = { task, mode, repeat };
    const candidatePassed = grades.get(key(cell, 'effort-first'));
    for (const control of ARMS)
      if (candidatePassed !== grades.get(key(cell, control)))
        differences.push({ ...cell, control, candidatePassed });
  }
  return differences;
}

export function summarizeTrial(plan, rows) {
  const pending = new Set();
  for (const cell of plan) {
    if (typeof cell.task !== 'string' || !cell.task || !['balanced', 'cost', 'quality'].includes(cell.mode) ||
      !Number.isSafeInteger(cell.repeat) || cell.repeat < 1)
      throw new Error('Invalid trial plan cell');
    for (const arm of ARMS) pending.add(key(cell, arm));
  }
  if (!pending.size || pending.size !== plan.length * ARMS.length) throw new Error('Empty or duplicate trial plan');
  if (new Set(plan.map((cell) => cell.mode)).size !== 1) throw new Error('Trial plan must use one routing mode');

  const grades = new Map();
  let complete = true;
  for (const row of rows) {
    if (!ARMS.includes(row.arm)) throw new Error('Unknown trial arm');
    const id = key(row, row.arm);
    if (!pending.delete(id) || typeof row.passed !== 'boolean') complete = false;
    else grades.set(id, row.passed);
  }
  complete &&= pending.size === 0;
  const arms = {};
  for (const arm of ARMS) {
    const attempts = rows.filter((row) => row.arm === arm);
    const passed = complete ? attempts.filter((row) => row.passed).length : null;
    arms[arm] = {
      passed,
      equivalent: measure(attempts, 'equivalent', passed),
      cash: measure(attempts, 'cash', passed),
    };
  }
  return { complete, arms, discordances: complete ? flips(plan, grades) : null };
}
