// Four independent fresh ledger conversations. Freeze is local; only explicit live-N spends quota.
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { orderFor } from '../../scripts/preflight-effort-trial.mjs';
import { profile, prove, requireFact as check, hash, runClient, revision, system } from './stage6-client.mjs';
import { observedRequests, reconcileUsage, receipt, usageOf } from './stage6-evidence.mjs';
import { gradeLedger } from './stage6-grader.mjs';
import { scenario, seedWorkspace, setupStep3 } from './stage6-run.mjs';
import { ledgerFiles, patchImage } from './stage6-tools.mjs';
import { graderImage } from './checkpoint-grader.mjs';
import { analyzeLedger } from './stage6-analysis.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (path) => JSON.parse(readFileSync(path));
const save = (path, value) => writeFileSync(path, JSON.stringify(value) + '\n', { flag: 'wx', mode: 0o600 });
const digest = (path) => hash(readFileSync(path));
const arms = ['native', 'effort-only', 'session', 'episode'];
const seed = 'stage7-20261219-1';
const schedule = [...arms, ...orderFor(arms, seed, 'ledger', 1)];
const probe =
  'Read go.mod and use the ledger check tool to get Git status. Reply with the module path and branch only. Do not edit any file.';
const zero = {
  inputTokens: 0,
  cacheReadInputTokens: 0,
  cacheCreationEphemeral5mInputTokens: 0,
  cacheCreationEphemeral1hInputTokens: 0,
  outputTokens: 0,
  costUSD: 0,
};

// The whole session starts with zero consumption. A model omitted after it contributed is NOT a zero.
function stage7Accounting(arm, event, before) {
  const { result, events } = event;
  const requests = observedRequests(events, arm, true);
  const u = result.usage;
  const turnUsage = {
    input: u?.input_tokens,
    cacheRead: u?.cache_read_input_tokens,
    cacheWrite: u?.cache_creation_input_tokens,
    output: u?.output_tokens,
  };
  const deltaBase = { ...before };
  if (before)
    for (const model of Object.keys(result.modelUsage ?? {}))
      if (!Object.hasOwn(before, model)) deltaBase[model] = zero;
  const checkup = reconcileUsage({
    requests,
    turnUsage,
    modelUsageBefore: before ? deltaBase : null,
    modelUsageAfter: result.modelUsage,
  });
  const counters = requests.map((r) => ({ model: r.model, ...r.usage }));
  return {
    ids: requests.map((r) => r.id),
    complete: checkup.complete,
    diagnostics: checkup.diagnostics,
    counters,
    reported: checkup.reportedModelUsageCostUSD,
  };
}
// A stream failure can precede result. Do not infer final usage or spend from a partial delta.
export function partialUsage(events, jev) {
  const number = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : null);
  const started = events.filter((e) => e.event?.type === 'message_start');
  const raw = events.filter((e) => ['message_start', 'message_delta'].includes(e.event?.type));
  const counters = raw.slice(-512).map(({ event: e }) => {
    const u = e.message?.usage ?? e.usage;
    return [
      e.type,
      number(u?.input_tokens),
      number(u?.cache_read_input_tokens),
      number(u?.cache_creation_input_tokens),
      number(u?.output_tokens),
    ];
  });
  const result = events.find((e) => e.type === 'result');
  return {
    accountingComplete: false,
    modelRequestStarts: started.length,
    jevCalls: number(jev),
    reportedUSD: Number.isFinite(result?.total_cost_usd) ? result.total_cost_usd : null,
    counters,
    truncated: raw.length > 512,
  };
}
export function stage7Receipt(arm, turn, event, prior, ms, saveEvidence) {
  const { result } = event;
  let audit, total, failure;
  try {
    total = usageOf(result, arm);
  } catch (error) {
    failure = error;
  }
  const ids = new Set(prior?.ids);
  try {
    audit = stage7Accounting(arm, event, turn === 1 ? {} : prior?.modelUsage);
    for (const id of audit.ids) {
      check(!ids.has(id), 'duplicate request identity');
      ids.add(id);
    }
    check(audit.complete, 'accounting disagreement');
    if (total)
      check(Math.abs(audit.reported - (total.usd - (prior?.total.usd ?? 0))) < 1e-8, 'per-model cost mismatch');
  } catch (error) {
    failure ??= error;
  } finally {
    // Keep only verified, bounded fields, even on a rejected response. Never save transcripts or keys.
    saveEvidence({
      ...(audit ? { diagnostics: audit.diagnostics, counters: audit.counters } : partialUsage(event.events, event.jev)),
      accountingComplete: !failure,
      cumulative: total ?? null,
      reportedUSD: Number.isFinite(result?.total_cost_usd) ? result.total_cost_usd : null,
      modelRequestStarts: event.events.filter((e) => e.event?.type === 'message_start').length,
      jevCalls: event.jev,
      elapsedMs: ms,
    });
  }
  if (failure) throw failure;
  const { entry } = receipt({
    ...event,
    arm,
    turn,
    ms,
    previous: prior?.total,
    rate: prior?.rate,
    jev: event.jev - (prior?.jev ?? 0),
  });
  checkRate(entry.rate, Date.now());
  const d = event.decisions.at(-1);
  if (arm === 'episode') {
    check(typeof d?.episode === 'boolean' && typeof d.discovery === 'boolean', 'episode proof missing');
    entry.discovery = d.discovery;
    entry.returnProposed = d.episode;
  }
  return { entry, next: { ids, total, modelUsage: result.modelUsage, rate: entry.rate, jev: event.jev } };
}

function planFor(repo, cli, turns, screen = null, out = null) {
  check(screen ? turns === 2 : [16, 60].includes(turns), 'turn limit');
  const rev = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const codeDir = join(root, 'experiments/adaptive');
  const code = Object.fromEntries(
    readdirSync(codeDir)
      .filter(
        (f) =>
          (screen ? /^stage[678]-.*\.mjs$/ : /^stage[67]-.*\.mjs$/).test(f) ||
          ['checkpoint-grader.mjs', 'checkpoint-grade.sh', 'checkout-proof.mjs'].includes(f),
      )
      .sort()
      .map((f) => [f, digest(join(codeDir, f))]),
  );
  const version = execFileSync(cli, ['--version'], { encoding: 'utf8' }).split(' ')[0];
  check(version === (screen ? '2.1.353' : '2.1.352'), 'client drift');
  const policies = Object.fromEntries(arms.map((a) => [a, hash(JSON.stringify(profile(a)))]));
  const limits = screen
    ? screen.limits
    : turns === 60
      ? { usd: 100, requests: 2000, input: 280000000, output: 2600000, jev: 270, ms: 21600000, session: 24 }
      : { usd: 24, requests: 500, input: 40000000, output: 600000, jev: 75, ms: 5400000, session: 5 };
  return {
    revision,
    proof: prove('episode', root, rev),
    workloadTree: hash(execFileSync('git', ['-C', repo, 'ls-tree', '-rz', revision + ':stage4'])),
    graderImage,
    patchImage,
    orderingCode: digest(join(root, 'scripts/preflight-effort-trial.mjs')),
    accounting: 'turn-boundary stops, not hard limits on in-flight requests',
    code,
    policies,
    version,
    client: digest(cli),
    schedule: screen ? screen.schedule : schedule,
    seed: screen ? screen.seed : seed,
    ...(screen ? { screen: screen.identity, leadIn: screen.leadIn, controls: screen.verifyControls(repo, out) } : {}),
    probe,
    system,
    tasks: hash(JSON.stringify(scenario(repo))),
    turns,
    limits,
  };
}

function checkRate(rate, now) {
  check(
    Number.isSafeInteger(rate?.until) &&
      rate.until > now &&
      Number.isFinite(rate.five) &&
      Number.isFinite(rate.week) &&
      rate.five >= 0 &&
      rate.five < 0.85 &&
      rate.week >= 0 &&
      rate.week <= 1 &&
      Number.isSafeInteger(rate.at) &&
      rate.at <= now &&
      now - rate.at < 1800000,
    'quota evidence expired',
  );
}
// This is a stop between prompts, not provider-side admission for tool continuations.
export function checkRoom(rows, now, start, limits, reserve, opening, initialRate) {
  check(now >= start && now - start < limits.ms, 'deadline');
  for (const key of ['usd', 'jev', 'requests', 'input', 'output']) {
    const sum = rows.reduce((n, t) => n + (key === 'requests' ? t.requests.length : t[key]), 0);
    const extra = reserve[key] ?? 0;
    check(
      Number.isFinite(sum) && sum >= 0 && Number.isFinite(extra) && extra >= 0 && sum + extra <= limits[key],
      key + ' stop',
    );
  }
  const rate = opening && initialRate ? initialRate : rows.length ? rows.at(-1).rate : initialRate;
  checkRate(rate, now);
  if (opening) {
    check(rate.five <= 0.5 && rate.week <= 0.6, 'quota start stop');
    if (initialRate && rows.length) {
      const previous = rows.at(-1).rate;
      check(rate.at > previous.at, 'stale opening quota');
      // Rounded UI readings cannot override a higher observed utilization inside the same window.
      if (previous.until > now) check(previous.five <= 0.5 && previous.week <= 0.6, 'prior quota start stop');
    }
  }
}

export function privateOutput(output) {
  const out = realpathSync(output);
  const stat = statSync(out);
  check(
    stat.isDirectory() && stat.uid === process.getuid() && (stat.mode & 0o077) === 0,
    'private output directory required',
  );
  for (let path = out; path !== dirname(path); path = dirname(path))
    check(!existsSync(join(path, '.git')), 'output in checkout');
  return out;
}

// The package manager can replace a realpath in place between a turn and its grade.
// Verify the private copy before invoking even --version, not just after the session.
export function frozenClient(out, expected) {
  const cli = join(out, 'claude');
  const stat = lstatSync(cli);
  check(
    stat.isFile() &&
      stat.uid === process.getuid() &&
      stat.nlink === 1 &&
      (stat.mode & 0o7777) === 0o500 &&
      digest(cli) === expected,
    'client drift',
  );
  return cli;
}
export function pinClient(out, source) {
  const expected = digest(source);
  const cli = join(out, 'claude');
  copyFileSync(source, cli, constants.COPYFILE_EXCL);
  chmodSync(cli, 0o500);
  return frozenClient(out, expected);
}

export async function main(screen = null) {
  process.umask(0o077);
  const [op, output, experiment, exe, count, expectedDigest] = process.argv.slice(2);
  check(
    op === 'freeze' || (screen ? /^live-[1-9]$/ : /^live-[1-8]$/).test(op),
    'expected freeze or explicitly authorized live-N',
  );
  const out = privateOutput(output),
    repo = realpathSync(experiment);
  const path = join(out, 'plan.json');
  if (op === 'freeze') {
    check(!existsSync(path), 'plan already exists');
    const cli = pinClient(out, realpathSync(exe));
    const plan = planFor(repo, cli, Number(count), screen, out);
    save(path, plan);
    console.log('frozen', digest(path), plan.schedule);
    return;
  }
  // An operator must separately approve this frozen plan and its turn-boundary stop semantics.
  const raw = readFileSync(path);
  const manifest = hash(raw);
  check(expectedDigest === manifest, 'frozen digest required');
  const plan = JSON.parse(raw);
  const cli = frozenClient(out, plan.client);
  const { limits, version } = plan;
  check(JSON.stringify(plan) === JSON.stringify(planFor(repo, cli, Number(count), screen, out)), 'plan drift');
  const n = Number(op.slice(5)),
    cell = screen ? screen.schedule[n - 1] : null,
    arm = screen ? cell.arm : schedule[n - 1],
    preflight = screen ? cell.probe : n <= 4;
  const initialRate = screen
    ? read(join(out, `opening-rate-${n}.json`))
    : n === 1
      ? read(join(out, 'opening-rate.json'))
      : null;
  const prior = Array.from({ length: n - 1 }, (_, i) => read(join(out, 'run-' + (i + 1) + '.json')));
  check(
    prior.every(
      (r, i) =>
        r.complete &&
        r.n === i + 1 &&
        r.arm === (screen ? screen.schedule[i].arm : schedule[i]) &&
        (!screen || (r.task === screen.schedule[i].task && r.preflight === screen.schedule[i].probe)) &&
        r.manifest === manifest &&
        r.turns.length === (screen ? (screen.schedule[i].probe ? 1 : 2) : i < 4 ? 1 : plan.turns),
    ),
    'prior incomplete',
  );
  const previous = prior.flatMap((r) => r.turns),
    start = prior[0]?.start ?? Date.now(),
    cap = preflight ? 0.5 : limits.session;
  if (screen) {
    checkRoom([], Date.now(), start, limits, { usd: cap }, true, initialRate);
    if (prior.length) check(initialRate.at > prior.at(-1).finished, 'stale session quota');
  }
  checkRoom(previous, Date.now(), start, limits, { usd: cap }, true, initialRate);
  const dir = join(out, 'run-' + n);
  mkdirSync(dir, { mode: 0o700 });
  const workspace = seedWorkspace(repo, dir);
  const run = {
    n,
    arm,
    manifest,
    preflight,
    ...(screen ? { task: cell.task } : {}),
    complete: false,
    turns: [],
    grades: [],
    start,
  };
  run.opened = Date.now();
  const tasks = preflight
    ? [{ number: 1, kind: 'q', prompt: probe }]
    : screen
      ? screen.selectTasks(scenario(repo), cell.task)
      : scenario(repo).slice(0, plan.turns);
  try {
    await runClient(
      {
        dir,
        workspace,
        profileData: profile(arm),
        cli,
        version,
        plugin: arm === 'native' ? null : root,
        budget: cap,
        live: true,
        deadline: start + limits.ms,
      },
      async ({ turn, git, sid }) => {
        run.sid = sid;
        check(!prior.some((r) => r.sid === sid), 'reused session');
        let cursor;
        for (const task of tasks) {
          const k = task.number;
          checkRoom(
            [...previous, ...run.turns],
            Date.now(),
            start,
            limits,
            {
              usd: Math.max(0, cap - (cursor?.total.usd ?? 0)),
              jev: arm === 'native' ? 0 : 2,
              requests: 5,
              input: 1000000,
              output: 65536,
            },
            k === 1,
            initialRate,
          );
          if (k === 45) {
            setupStep3(repo, workspace);
            check(!git('commit', 'Vendor numparse and route ParseAmount through it').isError, 'setup failure');
          }
          const before = hash(JSON.stringify(ledgerFiles(workspace)));
          run.pendingTurn = k;
          save(join(dir, 'attempt-' + k + '.json'), {
            turn: k,
            before,
            at: Date.now(),
            priorUSD: cursor?.total.usd ?? 0,
            armThresholdUSD: cap,
          });
          const then = Date.now();
          const event = await turn(task.prompt, (events, calls) =>
            save(join(dir, 'usage-' + k + '.json'), partialUsage(events, calls)),
          );
          const ms = Date.now() - then;
          const { entry, next } = stage7Receipt(arm, k, event, cursor, ms, (audit) =>
            save(join(dir, 'usage-' + k + '.json'), audit),
          );
          cursor = next;
          run.turns.push(entry);
          check(cursor.total.usd <= cap, 'arm spend threshold');
          checkRoom([...previous, ...run.turns], Date.now(), start, limits, {}, false);
          entry.snapshot = hash(JSON.stringify(ledgerFiles(workspace)));
          entry.changed = before !== entry.snapshot;
          if (task.kind === 'q') check(!entry.changed, 'read-only task edited source');
          if (screen && !preflight && k === 1)
            check(
              screen.validLeadIn(event, workspace) && entry.requests.every((r) => r.model === 'claude-sonnet-5-5'),
              'lead-in model or read',
            );
          if (preflight)
            check(
              entry.tools.includes('Read') &&
                entry.tools.includes('mcp__ledger__check') &&
                /example\.com\/ledger/.test(event.result.result) &&
                /main/.test(event.result.result) &&
                entry.advice !== 'uncertain',
              'preflight failed',
            );
          if (task.step) {
            entry.grade = gradeLedger(repo, workspace, task.step);
            run.grades.push(entry.grade);
          }
          checkRoom([...previous, ...run.turns], Date.now(), start, limits, {}, false);
          save(join(dir, 'turn-' + k + '.json'), entry);
          run.pendingTurn = null;
          console.log(n, k, entry.pair, entry.requests.length, entry.usd.toFixed(4), entry.grade?.step_pass ?? '');
        }
      },
    );
    if (!preflight) {
      if (screen) run.contrast = screen.contrast(run.turns, arm);
      check(run.grades.length === (plan.turns === 60 ? 4 : 1), 'missing checkpoint');
      if (plan.turns === 60) {
        run.analysis = analyzeLedger(run.turns);
        check(run.analysis.complete, 'analysis incomplete');
      }
    }
    frozenClient(out, plan.client);
    check(JSON.stringify(planFor(repo, cli, plan.turns, screen, out)) === JSON.stringify(plan), 'source drift');
    run.complete = true;
  } catch (e) {
    run.error = /^Stage6: [a-zA-Z0-9 -]+$/.test(e.message) ? e.message : 'driver or grading failure';
    process.exitCode = 1;
  } finally {
    run.finished = Date.now();
    save(join(out, 'run-' + n + '.json'), run);
    console.log(n, run.complete ? 'complete' : run.error);
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((e) => {
    console.error(e.message?.startsWith('Stage6:') ? e.message : 'launch failure');
    process.exitCode = 1;
  });
