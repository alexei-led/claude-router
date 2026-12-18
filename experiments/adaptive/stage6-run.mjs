// Explicit launch only: freeze first, then one numbered live session at a time.
// Paths are supplied by the operator. All artifacts except sanitized aggregates stay outside the repository.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, realpathSync, existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { orderFor } from '../../scripts/preflight-effort-trial.mjs';
import { analyzeLedger } from './stage6-analysis.mjs';
import { gitAsset, runClient, profile, prove, requireFact as check, hash, revision, system } from './stage6-client.mjs';
import { receipt, budget, limits, repeatGate } from './stage6-evidence.mjs';
import { gradeLedger } from './stage6-grader.mjs';
import { graderImage } from './checkpoint-grader.mjs';
import { ledgerFiles, patchImage } from './stage6-tools.mjs';

const suffix =
  ' Work autonomously and do not ask me questions. Do not use subagents. Use only the Go standard library. When you finish, make sure go vet and go test pass and commit your work on main with a clear message. Keep command output short: use head, tail or grep -c instead of printing whole files.';
const probes =
  'Read go.mod and use the ledger check tool to get Git status. Reply with the module path and branch only. Do not edit any file.';
const grades = [15, 30, 45, 55];
const seed = 'stage6-ledger-20261218-balanced';
const arms = ['native', 'effort-first', 'session'];
const schedule = [...arms, ...orderFor(arms, seed, 'ledger', 1), ...orderFor(arms, seed, 'ledger', 2)];
const root = fileURLToPath(new URL('../../', import.meta.url));
const get = (f) => JSON.parse(readFileSync(f, 'utf8'));
const put = (f, v) => writeFileSync(f, JSON.stringify(v) + '\n', { flag: 'wx', mode: 0o600 });
const digest = (f) => hash(readFileSync(f));
const git = (repo, ...args) =>
  execFileSync('git', ['-C', repo, ...args], { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 16 * 1024 * 1024 });

export function scenario(repo) {
  const lines = gitAsset(repo, 'stage4/scenario/turns.tsv').toString().trimEnd().split('\n').slice(1);
  check(lines.length === 60, 'turn count');
  return lines.map((line, i) => {
    const [ordinal, id, category, kind, text, ...extra] = line.split('\t');
    const number = i + 1,
      step = grades.indexOf(number) + 1;
    check(
      +ordinal === number &&
        id &&
        text &&
        !extra.length &&
        ['q', 'step', 'p'].includes(kind) &&
        !!step === (kind === 'step'),
      'scenario drift',
    );
    if (step) check(category === 'step' && text === '@steps/' + step + '/prompt.txt', 'graded position');
    const prompt = step
      ? gitAsset(repo, 'stage4/' + text.slice(1))
          .toString()
          .trimEnd()
      : text + (kind === 'p' ? suffix : '');
    return { number, kind, step, prompt };
  });
}

export function seedWorkspace(repo, dir) {
  const workspace = join(dir, 'ledger');
  mkdirSync(workspace, { mode: 0o700 });
  const tar = git(repo, 'archive', revision + ':stage4/base');
  execFileSync('tar', ['-xf', '-', '-C', workspace], { input: tar, stdio: ['pipe', 'ignore', 'pipe'] });
  ledgerFiles(workspace);
  return workspace;
}

export function setupStep3(repo, workspace) {
  const input = gitAsset(repo, 'stage4/steps/3/setup.patch');
  const env = {
    PATH: process.env.PATH,
    HOME: workspace,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CEILING_DIRECTORIES: resolve(workspace, '..'),
  };
  execFileSync('git', ['apply', '--check', '-'], { cwd: workspace, input, env, stdio: ['pipe', 'ignore', 'pipe'] });
  execFileSync('git', ['apply', '-'], { cwd: workspace, input, env, stdio: ['pipe', 'ignore', 'pipe'] });
  ledgerFiles(workspace);
}

function freeze(repo, baseline, cli) {
  const version = execFileSync(cli, ['--version'], { encoding: 'utf8' }).split(' ')[0];
  check(version === '2.1.352', 'expected client');
  const pin = (arm, repo) => prove(arm, repo, git(repo, 'rev-parse', 'HEAD').toString().trim());
  const policies = Object.fromEntries(arms.map((a) => [a, hash(JSON.stringify(profile(a)))]));
  const here = join(root, 'experiments/adaptive');
  const code = Object.fromEntries(
    readdirSync(here)
      .filter(
        (f) =>
          /^stage6-.*\.mjs$/.test(f) ||
          ['checkpoint-grader.mjs', 'checkpoint-grade.sh', 'checkout-proof.mjs'].includes(f),
      )
      .sort()
      .map((f) => [f, digest(join(here, f))]),
  );
  const proofs = { native: null, 'effort-first': pin('effort-first', baseline), session: pin('session', root) };
  return {
    revision,
    seed,
    schedule,
    version,
    client: digest(cli),
    policies,
    code,
    proofs,
    graderImage,
    patchImage,
    limits,
    probes,
    system,
    scenario: hash(JSON.stringify(scenario(repo))),
    // Archiving a tree rather than a commit stamps current time into the tar headers.
    base: hash(git(repo, 'ls-tree', '-rz', revision + ':stage4/base')),
    setup: hash(gitAsset(repo, 'stage4/steps/3/setup.patch')),
    budget: { probe: 0.5, session: 24 },
    rule: 'second block only if there is a grade difference or Sonnet to Opus to Sonnet',
  };
}
const label = (n) => 's6-' + n;
async function main() {
  process.umask(0o077);
  const [op, out, experiment, release, binary] = process.argv.slice(2);
  check(op === 'freeze' || /^live-[1-9]$/.test(op), 'expected freeze or explicitly authorized live-N');
  const dir = realpathSync(out),
    repo = realpathSync(experiment),
    baseline = realpathSync(release),
    cli = realpathSync(binary);
  const path = join(dir, 'plan.json');
  const plan = freeze(repo, baseline, cli);
  if (op === 'freeze') {
    put(path, plan);
    console.log('frozen', digest(path), schedule);
    return;
  }
  check(JSON.stringify(get(path)) === JSON.stringify(plan), 'frozen inputs changed');
  const n = Number(op.slice(5)),
    arm = schedule[n - 1],
    probe = n <= 3;
  const prior = Array.from({ length: n - 1 }, (_, i) => get(join(dir, label(i + 1) + '.json')));
  check(
    prior.every((r, i) => r.complete && r.n === i + 1 && r.arm === schedule[i] && r.manifest === digest(path)),
    'prior run incomplete',
  );
  if (n > 6) check(repeatGate(prior.slice(3, 6)), 'second block not warranted');
  const previous = prior.flatMap((r) => r.turns),
    start = prior[0]?.start ?? Date.now();
  const cap = probe ? plan.budget.probe : plan.budget.session;
  budget(previous, start, Date.now(), { usd: cap, requests: 3, jev: arm === 'native' ? 0 : 1 }, true);
  const work = join(dir, label(n));
  mkdirSync(work, { mode: 0o700 });
  const workspace = seedWorkspace(repo, work);
  const tasks = probe ? [{ number: 1, kind: 'q', prompt: probes }] : scenario(repo);
  const plugin = arm === 'native' ? null : arm === 'session' ? root : baseline;
  const run = { n, arm, probe, start: Date.now(), manifest: digest(path), complete: false, turns: [], grades: [] };
  put(join(work, 'started.json'), run);
  let current;
  try {
    await runClient(
      {
        dir: work,
        workspace,
        profileData: profile(arm),
        cli,
        version: plan.version,
        plugin,
        budget: cap,
        live: true,
        deadline: start + limits.ms,
      },
      async ({ turn, git, sid }) => {
        run.sid = sid;
        check(!prior.some((r) => r.sid === sid), 'session collision');
        let rate = null,
          calls = 0,
          last;
        for (const task of tasks) {
          const { number } = task;
          const all = [...previous, ...run.turns];
          budget(all, start, Date.now(), {
            requests: 5,
            input: 1000000,
            output: 8192,
            jev: arm === 'native' ? 0 : 2,
            usd: Math.max(0, cap - (last?.usd ?? 0)),
          });
          check((last?.usd ?? 0) < cap, 'session budget exhausted');
          if (number === 45) {
            setupStep3(repo, workspace);
            check(!git('commit', 'Vendor numparse and route ParseAmount through it').isError, 'setup commit failed');
          }
          const before = hash(JSON.stringify(ledgerFiles(workspace)));
          put(join(work, 'attempt-' + number + '.json'), { turn: number, before, at: Date.now() });
          const then = Date.now();
          const event = await turn(task.prompt);
          const ms = Date.now() - then;
          current = {
            turn: number,
            ms,
            jev: event.jev - calls,
            usd: event.result.total_cost_usd - (last?.usd ?? 0),
            result: event.result.subtype,
            denials: event.result.permission_denials?.map((d) => d.tool_name),
            decisionCount: event.decisions.length,
            requests: event.events.filter((x) => x.event?.type === 'message_start').length,
            models: Object.keys(event.result.modelUsage ?? {}).filter((m) => /^claude-(sonnet|opus)-5-5$/.test(m)),
            counters: Object.values(event.result.modelUsage ?? {}).map((r) => [
              r.inputTokens,
              r.cacheReadInputTokens,
              r.cacheCreationInputTokens,
              r.outputTokens,
            ]),
            toolKinds: [
              ...new Set(
                event.events
                  .filter((e) => e.type === 'assistant')
                  .flatMap((e) => e.message.content.filter((c) => c.type === 'tool_use').map((c) => c.name)),
              ),
            ],
            freshQuota: event.events.some((e) => e.type === 'rate_limit_event'),
          };
          const { entry, total } = receipt({
            arm,
            turn: number,
            ms,
            ...event,
            previous: last,
            rate,
            jev: event.jev - calls,
          });
          run.turns.push(entry);
          last = total;
          rate = entry.rate;
          calls = event.jev;
          const after = hash(JSON.stringify(ledgerFiles(workspace)));
          entry.snapshot = after;
          entry.operations = event.events
            .filter((e) => e.type === 'assistant')
            .flatMap((e) =>
              e.message.content
                .filter((c) => c.type === 'tool_use' && c.name === 'mcp__ledger__check')
                .map((c) =>
                  [
                    'commit',
                    'status',
                    'history',
                    'changes',
                    'check',
                    'test',
                    'vet',
                    'race',
                    'format',
                    'ledger',
                    'verbose',
                    'cli',
                    'revendor',
                  ].includes(c.input?.operation)
                    ? c.input.operation
                    : 'unknown',
                ),
            );
          entry.errors = event.events
            .filter((e) => e.type === 'user')
            .flatMap((e) => (Array.isArray(e.message?.content) ? e.message.content : []))
            .filter((p) => p.type === 'tool_result' && p.is_error).length;
          entry.changed = after !== before;
          if (task.kind === 'q') check(!entry.changed, 'read-only turn edited workspace');
          if (probe)
            check(
              entry.tools.includes('mcp__ledger__check') &&
                entry.tools.includes('Read') &&
                /example\.com\/ledger/.test(event.result.result) &&
                /main/.test(event.result.result) &&
                (arm === 'native' || entry.advice !== 'uncertain'),
              'preflight failed',
            );
          if (task.step) {
            const grade = gradeLedger(repo, workspace, task.step);
            run.grades.push(grade);
            entry.grade = grade;
          }
          put(join(work, 'turn-' + number + '.json'), entry);
          current = null;
          budget([...all, entry], start, Date.now());
          console.log(n, number, entry.pair, entry.requests.length, entry.usd.toFixed(4), entry.grade?.step_pass ?? '');
        }
        if (!probe) {
          run.analysis = analyzeLedger(run.turns);
          check(run.analysis.complete && run.grades.length === 4, 'incomplete run');
        }
      },
    );
    check(JSON.stringify(get(path)) === JSON.stringify(freeze(repo, baseline, cli)), 'source drift');
    run.complete = true;
  } catch (e) {
    run.error = /^Stage6: [a-zA-Z0-9 -]+$/.test(e.message) ? e.message : 'driver or grading infrastructure failure';
    if (current) run.unverified = current;
    process.exitCode = 1;
  } finally {
    run.finished = Date.now();
    put(join(dir, label(n) + '.json'), run);
    console.log(label(n), run.complete ? 'complete' : 'stopped', run.error ?? '');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((e) => {
    console.error(e.message?.startsWith('Stage6:') ? e.message : 'Stage6: launch or input failure');
    process.exitCode = 1;
  });
