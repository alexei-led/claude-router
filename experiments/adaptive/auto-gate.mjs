#!/usr/bin/env node
// Judges which route Auto picks, from a checkout's own hook and a simulated population, against limits frozen from the
// base. It does not judge answers. See docs/evaluation.md.
//
//   node experiments/adaptive/auto-gate.mjs --root <checkout> [--targets a,b]
//   node experiments/adaptive/auto-gate.mjs --root <base checkout> --freeze
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { CASES, runCases } from './auto-gate-cases.mjs';
import {
  armSetup,
  digest,
  load,
  measure,
  packRoutes,
  play,
  priceTrip,
  rating,
  routeKey,
  sequence,
  unpackRoutes,
  WORLDS,
} from './auto-gate-sim.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const SEQUENCES = 120;
const GATED_WORLDS = ['lookback', 'kept', 'lost'];

const arm = (name, spec) => ({ name, spec });
export const ARMS = [
  ...['classic', 'effort-first', 'session', 'episode'].flatMap((policy) =>
    ['one', 'two'].map((pool) => arm(`${policy} ${pool}`, { policy, pool })),
  ),
  ...['one', 'two'].map((pool) => arm(`classic quality ${pool}`, { policy: 'classic', mode: 'quality', pool })),
  ...['one', 'two'].map((pool) => arm(`table ${pool}`, { engine: 'table', pool })),
];
// Table and classic keep the base's routes. Effort policies are compared with themselves without the tool-step hold.
const frozenRoutes = ({ spec }) => spec.engine === 'table' || spec.policy === 'classic';

export async function runArm(kit, { name, spec }, count, { steady = false } = {}) {
  const setup = armSetup(spec);
  const totals = { calls: 0, ...Object.fromEntries(WORLDS.map((w) => [w, 0])) };
  const violations = [];
  const routes = [];
  let engine = 0;
  for (let k = 0; k < count; k += 1) {
    const { turns, context } = sequence(k, { steady });
    const played = await play(kit, setup, turns, context);
    violations.push(...played.violations.map((v) => `${name} sequence ${k}: ${v}`));
    if (played.auto === (spec.engine !== 'table')) engine += 1;
    routes.push(packRoutes(played.rows));
    totals.calls += played.classifier;
    for (const [key, value] of Object.entries(measure(setup.pool, turns, played.rows)))
      totals[key] = (totals[key] ?? 0) + value;
    for (const world of WORLDS) totals[world] += priceTrip(played.rows, world);
  }
  for (const world of WORLDS) totals[world] = Number(totals[world].toFixed(2));
  const idle = spec.engine === 'table' && totals.effortChanges + totals.switches === 0;
  const ran = engine === count && totals.calls > 0 && !idle;
  return { totals, violations, routes, ran };
}

async function job(root, task) {
  const kit = await load(root);
  if (task.cases) return runCases(kit);
  return runArm(kit, task.arm, task.count, { steady: task.steady });
}

function inWorker(root, task) {
  return new Promise((done, fail) => {
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { root, task } });
    worker.once('message', done);
    worker.once('error', fail);
    worker.once('exit', (code) => code && fail(new Error(`worker exited ${code}`)));
  });
}

async function pool(tasks, run) {
  const results = new Array(tasks.length);
  let next = 0;
  const lane = async () => {
    while (next < tasks.length) {
      const i = next++;
      results[i] = await run(tasks[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(tasks.length, availableParallelism()) }, lane));
  return results;
}

const judgeHash = () =>
  digest(['auto-gate.mjs', 'auto-gate-sim.mjs', 'auto-gate-cases.mjs'].map((f) => readFileSync(join(HERE, f), 'utf8')).join(''));
const harnessHash = (root) =>
  digest(['test/harness.mjs', 'test/helpers.mjs'].map((f) => readFileSync(join(root, f), 'utf8')).join(''));

// Plays every arm, the steady population for the frozen arms, the cases and, to freeze, the effort arms without the hold.
export async function play120(root, { freeze = false, count = SEQUENCES } = {}) {
  const tasks = [
    { cases: true },
    ...ARMS.map((a) => ({ arm: a, count })),
    ...ARMS.filter(frozenRoutes).map((a) => ({ arm: a, count, steady: true })),
    ...(freeze ? ARMS.filter((a) => !frozenRoutes(a)) : []).map((a) => ({
      arm: { name: a.name, spec: { ...a.spec, version: '2.1.332' } },
      count,
      noHold: true,
    })),
  ];
  const results = await pool(tasks, (task) => inWorker(root, task));
  const run = { cases: results[0].results, violations: results[0].violations, arms: {}, steady: {}, noHold: {} };
  tasks.slice(1).forEach((task, i) => {
    const result = results[i + 1];
    run.violations.push(...result.violations);
    if (task.steady) run.steady[task.arm.name] = result.routes.map(digest);
    else if (task.noHold) run.noHold[task.arm.name] = result.totals;
    else run.arms[task.arm.name] = result;
  });
  return run;
}

// Extra work is paid for only by turns that now meet their need: for each one fewer below need, two more moves (there
// and back) and their price, one cache write of 200K tokens on each model (Sonnet $0.80, Opus $1.60).
const PER_TURN_MET = { moves: 2, usd: 2.4 };
const PAID = { switches: 'moves', effortChanges: 'moves', ...Object.fromEntries(GATED_WORLDS.map((w) => [w, 'usd'])) };

// The rules that turn the base's numbers into limits.
export function limitsFor(base, noHold) {
  const margin = {
    hardBelow: base.hardBelow + 2,
    changedBelow: base.changedBelow + 2,
    lateHigh: base.lateHigh + 2,
    noisySwitches: base.noisySwitches,
    failedDrops: base.failedDrops,
    switches: Math.ceil(base.switches * 1.1),
    effortChanges: Math.max(noHold?.effortChanges ?? 0, Math.ceil(base.effortChanges * 1.05)),
    calls: base.calls,
    ...Object.fromEntries(GATED_WORLDS.map((w) => [w, Number((base[w] * 1.02).toFixed(2))])),
  };
  // The population target of the effort repairs: half the way to the same policy without the hold.
  const gap = noHold ? base.lateHigh - noHold.lateHigh : 0;
  if (gap > 0) margin.stickyTarget = base.lateHigh - Math.ceil(gap / 2);
  return margin;
}

function freeze(root, run, file) {
  let commit = 'unknown';
  try {
    commit = execFileSync('git', ['-C', root, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {}
  const arms = {};
  for (const a of ARMS) {
    const { totals, routes, ran } = run.arms[a.name];
    if (!ran) throw new Error(`${a.name}: its engine did not run, nothing to freeze`);
    arms[a.name] = {
      base: totals,
      ...(run.noHold[a.name] ? { noHold: run.noHold[a.name] } : {}),
      limits: limitsFor(totals, run.noHold[a.name]),
      ...(frozenRoutes(a) ? { routes, steady: run.steady[a.name] } : {}),
    };
  }
  if (run.violations.length) throw new Error(`violations on the base:\n${run.violations.slice(0, 10).join('\n')}`);
  const head = {
    commit,
    judge: judgeHash(),
    harness: harnessHash(root),
    sequences: SEQUENCES,
    perTurnMet: PER_TURN_MET,
    cases: run.cases,
  };
  writeFileSync(file, `${JSON.stringify({ ...head, arms }, null, 1)}\n`);
}

// Classic may leave the base's route only where the kind of work changed and the running route is rated below the need,
// and only for a route rated no lower. Each sequence is checked at its first difference.
export function firstDifference(spec, baseText, routes, turns, rows) {
  const before = unpackRoutes(baseText);
  const after = unpackRoutes(routes);
  const at = before.findIndex((key, i) => key !== after[i]);
  if (at < 0) return before.length === after.length ? null : { allowed: false, turn: -1 };
  const n = rows[at].n;
  const turn = turns[n];
  const need = Math.max(turn.need, turn.level ?? 0, turns[n - 1]?.level ?? 0);
  const rated = (key) => {
    const alias = key[0] === 'o' ? 'opus' : 'sonnet';
    return rating(spec.pool, alias, ['low', 'medium', 'high', 'xhigh', 'max'][key[1]], turn.activity);
  };
  const allowed =
    spec.engine !== 'table' && turn.moved && at > 0 && rated(before[at - 1]) < need && rated(after[at]) >= rated(before[at]);
  return { allowed, turn: n, from: before[at], to: after[at] };
}

// The rows' turn numbers depend only on the sequence's steps, so they are rebuilt without playing it.
const turnRows = (turns) => turns.flatMap((turn, n) => Array.from({ length: turn.steps.length + 1 }, () => ({ n })));

export function judge(baseline, run, { root, targets = [] }) {
  const report = { validity: [], guards: [], quality: [], targets: [], cost: [], notes: [] };
  if (baseline.judge !== judgeHash()) report.validity.push('the judge changed since the freeze: freeze the base again');
  if (baseline.harness !== harnessHash(root))
    report.notes.push('test/harness.mjs or test/helpers.mjs differs from the base: review that diff');
  report.validity.push(...run.violations.slice(0, 20));
  const unmet = new Map();
  const target = (name, detail) => unmet.set(name, [...(unmet.get(name) ?? []), detail]);
  const known = new Set(['sticky', ...CASES.filter((c) => c.target).map((c) => c.name)]);
  for (const name of targets) if (!known.has(name)) report.validity.push(`unknown target ${name}`);

  for (const item of CASES)
    for (const [policy, base] of Object.entries(baseline.cases[item.name] ?? {})) {
      const now = run.cases[item.name]?.[policy];
      if (base && !now) report.guards.push(`case ${item.name}, ${policy}: the base passes, this checkout fails`);
      if (!base && !now && item.target?.includes(policy)) target(item.name, policy);
    }

  for (const a of ARMS) {
    const frozen = baseline.arms[a.name];
    const { totals, routes, ran } = run.arms[a.name];
    if (!ran) report.validity.push(`${a.name}: its engine did not run`);
    const met = Math.max(0, frozen.base.below - totals.below);
    const over = (key, list) => {
      const paid = PAID[key] ? met * baseline.perTurnMet[PAID[key]] : 0;
      const limit = Number((frozen.limits[key] + paid).toFixed(2));
      // For information: what the same policy does where no tool step holds its effort. It is not a limit.
      const free = frozen.noHold ? `, without the hold ${frozen.noHold[key]}` : '';
      if (totals[key] > limit)
        list.push(`${a.name}: ${key} ${totals[key]}, limit ${limit}, base ${frozen.base[key]}${free}`);
    };
    over('calls', report.validity);
    for (const key of ['hardBelow', 'changedBelow', 'lateHigh', 'noisySwitches', 'failedDrops', 'switches', 'effortChanges'])
      over(key, report.quality);
    for (const world of GATED_WORLDS) over(world, report.cost);
    if (frozen.limits.stickyTarget !== undefined && totals.lateHigh > frozen.limits.stickyTarget)
      target('sticky', `${a.name} ${totals.lateHigh} > ${frozen.limits.stickyTarget}`);
    if (!frozen.routes) continue;
    const steady = run.steady[a.name].filter((hash, k) => hash !== frozen.steady[k]).length;
    if (steady) report.guards.push(`${a.name}: ${steady} sequences with one kind of work differ from the base`);
    let allowed = 0;
    const refused = [];
    routes.forEach((text, k) => {
      const { turns } = sequence(k);
      const found = firstDifference(a.spec, frozen.routes[k], text, turns, turnRows(turns));
      if (found?.allowed) allowed += 1;
      else if (found) refused.push(`sequence ${k} turn ${found.turn + 1} ${found.from} -> ${found.to}`);
    });
    if (allowed) report.notes.push(`${a.name}: ${allowed} sequences use the declared exception`);
    if (refused.length)
      report.guards.push(`${a.name}: ${refused.length} sequences differ outside the exception, first ${refused[0]}`);
  }
  for (const [name, where] of unmet)
    report.targets.push({ name, required: targets.includes(name), where: where.join('; ') });
  const failed =
    report.validity.length + report.guards.length + report.quality.length + report.targets.filter((t) => t.required).length;
  // A lower or higher cost is read only once the work is shown not to fall below its need.
  report.pass = failed === 0 && report.cost.length === 0;
  report.costRead = failed === 0;
  return report;
}

const SHOWN = ['hardBelow', 'hard', 'changedBelow', 'changed', 'lateHigh', 'late', 'below', 'effortChanges', 'switches', 'noisySwitches', 'failedDrops'];

function print(baseline, run, report) {
  console.log(`base ${baseline.commit}, ${baseline.sequences} sequences, simulation\n`);
  console.log(['arm'.padEnd(20), ...SHOWN, ...WORLDS.map((w) => `$${w}`)].join(' | '));
  for (const { name } of ARMS) {
    const { totals } = run.arms[name];
    const base = baseline.arms[name].base;
    const cell = (key) => (totals[key] === base[key] ? `${totals[key]}` : `${totals[key]} (${base[key]})`);
    const money = (world) => `${totals[world]} (${(totals[world] / base[world]).toFixed(3)}x)`;
    console.log([name.padEnd(20), ...SHOWN.map(cell), ...WORLDS.map(money)].join(' | '));
  }
  console.log('\nA number in brackets is the base. $split is reported only.');
  console.log('Fewer turns below need raise the limits for switches, effort changes and cost.');
  const sections = [
    ['1 validity', report.validity],
    ['2 guards', report.guards],
    ['3 quality', report.quality],
  ];
  for (const [title, list] of sections) {
    console.log(`\n${title}: ${list.length ? `FAIL (${list.length})` : 'pass'}`);
    for (const line of list) console.log(`  ${line}`);
  }
  console.log('\n4 targets:');
  for (const t of report.targets) console.log(`  ${t.required ? 'FAIL' : 'open'} ${t.name}: ${t.where}`);
  if (!report.targets.length) console.log('  all met');
  const cost = report.costRead ? (report.cost.length ? `FAIL (${report.cost.length})` : 'pass') : 'not read';
  console.log(`\n5 cost: ${cost}`);
  if (report.costRead) for (const line of report.cost) console.log(`  ${line}`);
  for (const note of report.notes) console.log(`\nnote: ${note}`);
  console.log(`\n${report.pass ? 'PASS' : 'FAIL'}`);
}

async function main(argv) {
  const arg = (name) => {
    const i = argv.indexOf(`--${name}`);
    return i < 0 ? null : argv[i + 1];
  };
  const root = resolve(arg('root') ?? join(HERE, '../..'));
  const file = resolve(arg('baseline') ?? join(HERE, 'auto-gate-baseline.json'));
  if (argv.includes('--freeze')) {
    freeze(root, await play120(root, { freeze: true }), file);
    console.log(`froze ${file}`);
    return;
  }
  const baseline = JSON.parse(readFileSync(file, 'utf8'));
  const run = await play120(root);
  const report = judge(baseline, run, { root, targets: arg('targets')?.split(',') ?? [] });
  print(baseline, run, report);
  process.exitCode = report.pass ? 0 : 1;
}

if (!isMainThread && workerData?.task) parentPort.postMessage(await job(workerData.root, workerData.task));
else if (isMainThread && process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await main(process.argv.slice(2));
