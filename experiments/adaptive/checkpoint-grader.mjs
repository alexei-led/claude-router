// Self-test for the public development oracles, not a runner for submitted or private code.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkpointCases } from './checkpoint-cases.mjs';
import { sessionPilotCases } from './session-pilot-cases.mjs';

export const graderImage = 'golang@sha256:4fa7c968ba93f1635670522dbb01a2c78150443e1385746924566079f36570ea';
const command = readFileSync(new URL('./checkpoint-grade.sh', import.meta.url), 'utf8');
const tmpfs = 'rw,exec,nosuid,nodev,size=750m';
const settings = [
  'HOME=/tmp',
  'GOCACHE=/tmp/go-cache',
  'GOENV=off',
  'GOPROXY=off',
  'GOTOOLCHAIN=local',
  'GOMAXPROCS=2',
];
const allowed = new Set(['GOLANG_VERSION', 'GOPATH', 'PATH', ...settings.map((s) => s.split('=')[0])]);
const ensure = (ok, what) => {
  if (!ok) throw new Error(`Grader rejected ${what}`);
};

export function verifySandbox({ HostConfig: h, Config: c, Mounts: mounts, Image }, imageId) {
  ensure(
    Image === imageId &&
      c.Image === graderImage &&
      c.User === '65534:65534' &&
      h.Privileged === false &&
      h.NetworkMode === 'none' &&
      h.ReadonlyRootfs &&
      !h.Binds?.length &&
      !h.Devices?.length &&
      !mounts.length &&
      !h.CapAdd?.length &&
      h.CapDrop?.includes('ALL') &&
      h.SecurityOpt?.length === 1 &&
      h.SecurityOpt[0] === 'no-new-privileges' &&
      h.PidsLimit === 128 &&
      h.Memory === 1258291200 &&
      h.MemorySwap === h.Memory &&
      h.NanoCpus === 2e9 &&
      h.Tmpfs?.['/tmp'] === tmpfs &&
      Object.keys(h.Tmpfs).length === 1 &&
      !h.PidMode &&
      h.IpcMode === 'private' &&
      /^sha256:[0-9a-f]{64}$/.test(imageId),
    'isolation',
  );
  ensure(
    c.Env.every((pair) => allowed.has(pair.split('=')[0])) && settings.every((pair) => c.Env.includes(pair)),
    'environment',
  );
}

// Build errors, timeouts and missing test events are not evidence of a failing starter.
export function checkpointVerdict({ status, stdout }, checks) {
  ensure(status === 0 || status === 1, 'process');
  const events = stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  const expected = [...checks.matchAll(/^func (Test\w+)\(/gm)].map((m) => m[1]);
  const action = status === 0 ? 'pass' : 'fail';
  ensure(expected.length && events.at(-1)?.Action === action && !events.at(-1)?.Test, 'terminal event');
  const outcomes = expected.map(
    (test) => events.find((e) => e.Test === test && ['pass', 'fail', 'skip'].includes(e.Action))?.Action,
  );
  ensure(
    outcomes.every((a) => a === 'pass' || a === 'fail') && outcomes.includes('fail') === (status === 1),
    'test evidence',
  );
  return status === 0;
}

function docker(args, options = {}) {
  const r = spawnSync('docker', args, {
    encoding: 'utf8',
    maxBuffer: 1024 * 1024,
    timeout: 15000,
    killSignal: 'SIGKILL',
    ...options,
  });
  ensure(
    !r.error && (r.status === 0 || (args.includes('start') && r.status === 1)),
    args.includes('start') ? 'run' : 'container',
  );
  return r;
}

function grade(client, imageId, source, checks) {
  const input = [source, checks]
    .map((text) => {
      ensure(typeof text === 'string' && Buffer.byteLength(text) <= 8192, 'fixture size');
      return Buffer.from(text).toString('base64') + '\n';
    })
    .join('');
  const id = docker([
    ...client,
    'create',
    '--pull=never',
    '-i',
    '--network=none',
    '--read-only',
    '--user=65534:65534',
    '--pids-limit=128',
    '--memory=1200m',
    '--memory-swap=1200m',
    '--cpus=2',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    '--ipc=private',
    '--tmpfs',
    `/tmp:${tmpfs}`,
    ...settings.flatMap((s) => ['-e', s]),
    graderImage,
    'sh',
    '-ec',
    command,
  ]).stdout.trim();
  ensure(/^[0-9a-f]{64}$/.test(id), 'container id');
  try {
    const [container] = JSON.parse(docker([...client, 'inspect', id]).stdout);
    verifySandbox(container, imageId);
    const r = docker([...client, 'start', '-ai', id], { input, timeout: 90000 });
    const [ended] = JSON.parse(docker([...client, 'inspect', id]).stdout);
    ensure(ended.State.Status === 'exited' && ended.State.ExitCode === r.status && !ended.State.OOMKilled, 'exit');
    return checkpointVerdict(r, checks);
  } finally {
    const state = docker([...client, 'inspect', '--format', '{{.State.Running}}', id]).stdout.trim();
    if (state === 'true') docker([...client, 'stop', '-t', '1', id]);
    docker([...client, 'rm', id]);
  }
}

export function verifyCheckpoints() {
  return verifyControls(checkpointCases);
}

// The second negative control must compile against the cumulative tests. Keep the
// passing first implementation and append a deliberately wrong follow-up.
export function verifySessionCheckpoints() {
  const broken = {
    'totals-report': 'func Report(values []int) string { return "" }',
    'span-union': 'func Covered(spans []Span) (int, error) { return 0, nil }',
    'ledger-recovery': 'func (l *Ledger) Transfer(from, to string, amount int) bool { return false }',
  };
  return verifyControls(
    sessionPilotCases.flatMap(({ id, starter, turns }) => [
      { ...turns[1], id: `${id}-2`, starter },
      { ...turns[3], id: `${id}-4`, starter: `${turns[1].reference}\n${broken[id]}\n` },
    ]),
  );
}

function verifyControls(cases) {
  const host = docker(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']).stdout.trim();
  ensure(/^unix:\/\/\//.test(host), 'local socket');
  const dir = mkdtempSync(join(tmpdir(), 'router-grade-'));
  try {
    const client = ['--config', dir, '--host', host];
    const [image] = JSON.parse(docker([...client, 'image', 'inspect', graderImage]).stdout);
    ensure(image.RepoDigests.includes(graderImage) && !image.Config.Volumes, 'local image');
    const rows = [];
    for (const task of cases) {
      const reference = grade(client, image.Id, task.reference, task.checks);
      ensure(reference, 'reference');
      const starter = grade(client, image.Id, task.starter, task.checks);
      ensure(!starter, 'starter');
      rows.push({ id: task.id, reference, starter });
    }
    return { image: graderImage, rows };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
