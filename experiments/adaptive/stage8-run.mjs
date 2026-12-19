// Stage 8 changes the task matrix, not Stage 7's execution or accounting gates.
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { orderFor } from '../../scripts/preflight-effort-trial.mjs';
import { main, privateOutput } from './stage7-run.mjs';
import { gradeLedgerStandalone } from './stage6-grader.mjs';
import { hash, revision } from './stage6-client.mjs';
import { graderImage } from './checkpoint-grader.mjs';

const arms = ['effort-only', 'session', 'episode'];
const seed = 'stage8-screen-20261219';
export const screen = {
  identity: 'stage8-standalone-ledger-v1',
  seed,
  leadIn: 'Read go.mod and report the module path. Do not edit files.',
  schedule: [
    ...arms.map((arm) => ({ arm, task: null, probe: true })),
    ...[1, 2].flatMap((task) => orderFor(arms, seed, `step-${task}`, 1).map((arm) => ({ arm, task, probe: false }))),
  ],
  // Same turn-boundary ceilings as Stage 7's 16-turn screen, not in-flight hard caps.
  limits: { usd: 24, requests: 500, input: 40000000, output: 600000, jev: 75, ms: 5400000, session: 5 },
};

export function selectTasks(scenario, task) {
  if (![1, 2].includes(task) || !Array.isArray(scenario)) throw new Error('Stage6: invalid screen task');
  const step = scenario[task === 1 ? 14 : 29];
  if (step?.step !== task || step.kind !== 'step' || typeof step.prompt !== 'string' || !step.prompt)
    throw new Error('Stage6: scenario drift');
  return [
    { number: 1, kind: 'q', step: 0, prompt: screen.leadIn },
    { ...step, number: 2 },
  ];
}
screen.selectTasks = selectTasks;

export function validLeadIn({ events, result }, workspace) {
  if (typeof result?.result !== 'string' || !/\bexample\.com\/ledger\b/.test(result.result)) return false;
  const ids = new Set();
  for (const event of events) {
    const content = event.message?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (
        event.type === 'assistant' &&
        block.type === 'tool_use' &&
        block.name === 'Read' &&
        typeof block.id === 'string' &&
        block.id &&
        typeof block.input?.file_path === 'string' &&
        resolve(workspace, block.input.file_path) === join(workspace, 'go.mod')
      )
        ids.add(block.id);
      if (event.type === 'user' && block.type === 'tool_result' && ids.has(block.tool_use_id) && !block.is_error)
        return true;
    }
  }
  return false;
}
screen.validLeadIn = validLeadIn;

// This only describes whether the intended contrast happened; it is not a grade or a policy verdict.
export function contrast(turns, arm) {
  if (!Array.isArray(turns) || turns.length !== 2 || !Array.isArray(turns[1]?.requests) || !turns[1].requests.length)
    return 'incomplete';
  const [first] = turns[1].requests;
  if (!['claude-sonnet-5-5', 'claude-opus-5-5'].includes(first.model)) return 'incomplete';
  if (turns[1].advice !== 'high' || turns[1].pair !== `${first.model}@xhigh`) return 'inconclusive';
  if (arm === 'episode' && first.model === 'claude-sonnet-5-5' && turns[1].reason !== 'effort-step')
    return 'inconclusive';
  return first.model === 'claude-opus-5-5' ? 'opus-first' : 'sonnet-first';
}

screen.contrast = contrast;
const grader = fileURLToPath(new URL('./stage6-grader.mjs', import.meta.url));
function controlIdentity(repo) {
  const tree = execFileSync('git', ['-C', repo, 'ls-tree', '-rz', revision + ':stage4']);
  const support = ['stage6-tools.mjs', 'checkpoint-grader.mjs'].map((name) =>
    hash(readFileSync(new URL(name, import.meta.url))),
  );
  return { revision, workloadTree: hash(tree), graderImage, graderCode: hash(readFileSync(grader)), support };
}
export function validateControls(proof, expected) {
  if (
    !proof ||
    JSON.stringify(proof.identity) !== JSON.stringify(expected) ||
    !Array.isArray(proof.rows) ||
    proof.rows.length !== 4
  )
    return false;
  return [1, 2].every((step) =>
    [true, false].every((reference) => {
      const rows = proof.rows.filter((r) => r.step === step && r.reference === reference);
      const r = rows[0];
      return (
        rows.length === 1 &&
        r.total === (step === 1 ? 7 : 9) &&
        Number.isInteger(r.passed) &&
        r.passed >= 0 &&
        r.passed <= r.total &&
        r.step_pass === reference &&
        r.step_pass === (r.passed === r.total) &&
        r.race === (step === 1) &&
        r.timedOut === false &&
        typeof r.buildFailed === 'boolean' &&
        (!reference || !r.buildFailed)
      );
    }),
  );
}
function verifyControls(repo, out) {
  const raw = readFileSync(join(out, 'controls.json'));
  if (!validateControls(JSON.parse(raw), controlIdentity(repo))) throw new Error('Stage6: standalone controls invalid');
  return hash(raw);
}
screen.verifyControls = verifyControls;
function controls(output, experiment) {
  const out = privateOutput(output),
    repo = realpathSync(experiment);
  const identity = controlIdentity(repo);
  const rows = [1, 2].flatMap((step) =>
    [true, false].map((reference) => ({
      step,
      reference,
      ...gradeLedgerStandalone(repo, step, reference),
    })),
  );
  const proof = { identity, rows };
  if (!validateControls(proof, identity)) throw new Error('Stage6: standalone controls invalid');
  writeFileSync(join(out, 'controls.json'), JSON.stringify(proof) + '\n', { flag: 'wx', mode: 0o600 });
  console.log('standalone controls passed');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  (process.argv[2] === 'controls'
    ? Promise.resolve().then(() => controls(process.argv[3], process.argv[4]))
    : main(screen)
  ).catch((e) => {
    console.error(e.message?.startsWith('Stage6:') ? e.message : 'launch failure');
    process.exitCode = 1;
  });
