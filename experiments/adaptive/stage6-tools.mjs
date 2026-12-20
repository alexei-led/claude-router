// Local-only stdio tools for the public ledger. No arbitrary command, model-provided path,
// Docker mount, credentials, grading data or client transcript enters the tool container.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { graderImage, verifySandbox } from './checkpoint-grader.mjs';

const operations = {
  check: 'go vet ./... && go test ./...',
  test: 'go test ./...',
  race: 'go test -race ./...',
  vet: 'go vet ./...',
  format: 'gofmt -l .',
  ledger: 'go test -v ./ledger',
  verbose: 'go test -v ./...',
  cli: 'go test ./cmd/ledger',
  revendor: 'go run ./internal/thirdparty/revendor && cat internal/thirdparty/numparse/numparse.go',
  status: 'git status --short --branch',
  history: 'git log --oneline -12',
  changes: 'git log --oneline -- ledger/ledger.go',
  commit: 'git add -A && git commit -m "$1"',
};
const ensure = (yes, label) => {
  if (!yes) throw new Error(label);
};
const digest = (x) => createHash('sha256').update(x).digest('hex');
export function ledgerFiles(dir) {
  const files = {};
  let size = 0;
  function walk(base) {
    for (const part of readdirSync(join(dir, base)).sort()) {
      const name = join(base, part);
      ensure(
        (part === '.gitignore' || /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(part)) && name.length <= 200,
        'invalid path',
      );
      const path = join(dir, name),
        s = lstatSync(path);
      if (s.isDirectory()) {
        walk(name);
        continue;
      }
      ensure(s.isFile() && s.nlink === 1 && s.size <= 262144 && Object.keys(files).length < 256, 'unsafe entry');
      size += s.size;
      ensure(size <= 2097152, 'snapshot too large');
      const data = readFileSync(path);
      ensure(data.length === s.size && !data.includes(0), 'non-text or changed source');
      Object.defineProperty(files, name, { value: data.toString('base64'), enumerable: true });
    }
  }
  walk('');
  ensure(files['go.mod'] && files['ledger/ledger.go'], 'missing ledger');
  return files;
}

const guest = `set -eu
test "$(id -u)" = 65534
test "$(ls /sys/class/net)" = lo
test "$(cat /sys/fs/cgroup/memory.max)" = 1258291200
test "$(cat /sys/fs/cgroup/pids.max)" = 128
test "$(cat /sys/fs/cgroup/cpu.max)" = "200000 100000"
grep -Eq '^NoNewPrivs:[[:space:]]+1$' /proc/self/status
grep -Eq '^CapEff:[[:space:]]+0+$' /proc/self/status
grep -Eq '^Seccomp:[[:space:]]+2$' /proc/self/status
work=$(mktemp -d /tmp/source.XXXXXXXX)
cd "$work"
python3 -I -c 'import sys,json,base64,pathlib
for name,content in json.load(sys.stdin).items():
 p=pathlib.Path(name)
 if p.is_absolute() or ".." in p.parts: raise ValueError("unsafe path")
 p.parent.mkdir(exist_ok=True,parents=True)
 p.write_bytes(base64.b64decode(content,validate=True))'
export GIT_DIR=/tmp/ledger-history GIT_WORK_TREE="$work" GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=Ledger GIT_AUTHOR_EMAIL=ledger@example.invalid
export GIT_COMMITTER_NAME=Ledger GIT_COMMITTER_EMAIL=ledger@example.invalid
if [ ! -d /tmp/ledger-history ]; then git init -q -b main; fi
export GOFLAGS=-mod=readonly GOWORK=off PATH="/tmp/bin:$PATH"
`;
const docker = (client, ...args) =>
  execFileSync('docker', [...client, ...args], {
    encoding: 'utf8',
    timeout: 15000,
    maxBuffer: 1048576,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

// The Go image has no GNU patch. The public step-3 rebuild requires it, including in the grader.
// Load the verified binary only into the temporary container; neither image has network access.
export const patchImage = 'ruby@sha256:35460b769ba5f033ccf5525d04acea2612ad471d4ca9c84ace8e9347839d421d';
function installPatch(client, id) {
  const bytes = execFileSync(
    'docker',
    [
      ...client,
      'run',
      '--rm',
      '--pull=never',
      '--network=none',
      '--read-only',
      '--user=65534:65534',
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges',
      '--cpus=1',
      '--pids-limit=32',
      '--memory=256m',
      patchImage,
      'cat',
      '/usr/bin/patch',
    ],
    { timeout: 15000, maxBuffer: 1048576, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  ensure(digest(bytes) === 'e3000392358914a274e84feaaff562ac96c8ce4f8c8838ed359eacd7c8e41ab3', 'patch digest mismatch');
  execFileSync(
    'docker',
    [
      ...client,
      'exec',
      '-i',
      id,
      'sh',
      '-ec',
      'mkdir /tmp/bin; cat >/tmp/bin/patch; chmod 500 /tmp/bin/patch; /tmp/bin/patch --version',
    ],
    { input: bytes, timeout: 15000, stdio: ['pipe', 'pipe', 'pipe'] },
  );
}
export function createLedgerBox(configDir) {
  const host = docker([], 'context', 'inspect', '--format', '{{.Endpoints.docker.Host}}');
  ensure(host.startsWith('unix:///'), 'local Docker required');
  const client = ['--config', configDir, '--host', host];
  const [image] = JSON.parse(docker(client, 'image', 'inspect', graderImage));
  ensure(image.RepoDigests.includes(graderImage) && !image.Config.Volumes, 'image mismatch');
  const id = docker(
    client,
    'create',
    '--pull=never',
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
    '/tmp:rw,exec,nosuid,nodev,size=750m',
    ...['HOME=/tmp', 'GOCACHE=/tmp/go-cache', 'GOENV=off', 'GOPROXY=off', 'GOTOOLCHAIN=local', 'GOMAXPROCS=2'].flatMap(
      (e) => ['-e', e],
    ),
    graderImage,
    'sleep',
    '28800',
  );
  ensure(/^[0-9a-f]{64}$/.test(id), 'bad container ID');
  const box = { host, id, configDir };
  try {
    verifySandbox(JSON.parse(docker(client, 'inspect', id))[0], image.Id);
    docker(client, 'start', id);
    installPatch(client, id);
    return box;
  } catch (e) {
    closeLedgerBox(box);
    throw e;
  }
}
export function closeLedgerBox({ host, id, configDir }) {
  const client = ['--config', configDir, '--host', host];
  ensure(/^[0-9a-f]{64}$/.test(id) && host.startsWith('unix:///'), 'box identity');
  if (docker(client, 'inspect', '--format', '{{.State.Running}}', id) === 'true') docker(client, 'stop', '-t', '1', id);
  docker(client, 'rm', id);
}

export function ledgerCommand(box, dir, { operation, subject }) {
  ensure(typeof operation === 'string' && Object.hasOwn(operations, operation), 'unknown operation');
  if (operation === 'commit')
    ensure(typeof subject === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9 _.:,()/-]{0,139}$/.test(subject), 'invalid subject');
  const input = JSON.stringify(ledgerFiles(dir));
  const args = [
    '--config',
    box.configDir,
    '--host',
    box.host,
    'exec',
    '-i',
    box.id,
    'timeout',
    '90',
    'sh',
    '-ec',
    guest + operations[operation],
    'ledger',
    operation === 'commit' ? subject : '',
  ];
  const result = spawnSync('docker', args, {
    input,
    encoding: 'utf8',
    maxBuffer: 131072,
    timeout: 100000,
    killSignal: 'SIGKILL',
    env: { PATH: process.env.PATH },
  });
  ensure(!result.error && [0, 1, 2].includes(result.status), 'sandbox failed or timed out');
  ensure(digest(input) === digest(JSON.stringify(ledgerFiles(dir))), 'stale result');
  const log = (result.stdout + result.stderr).replaceAll(/\/tmp\/source\.[A-Za-z0-9]+/g, '.');
  const tests = log.split('\n').filter((l) => /^--- PASS: /.test(l)).length;
  return {
    isError: result.status !== 0,
    content: [
      {
        type: 'text',
        text: `Exit ${result.status}; tests passed: ${tests}\n${log.length > 4096 ? '[tail only]\n' : ''}${log.slice(-4096)}`,
      },
    ],
  };
}

const tool = {
  name: 'check',
  description:
    'Run a fixed command on the current ledger in an offline sandbox. check = go vet and go test ./..., test = go test ./..., race = go test -race ./..., vet = go vet ./..., format = gofmt -l ., ledger = go test -v ./ledger, verbose = go test -v ./..., cli = go test ./cmd/ledger, revendor = run the vendoring tool and return numparse.go (copy its generated content verbatim to the workspace), status = git status, history = last 12 commits, changes = commits touching ledger/ledger.go, commit = stage and commit all current files (supply simple subject).',
  inputSchema: {
    type: 'object',
    properties: { operation: { type: 'string', enum: Object.keys(operations) }, subject: { type: 'string' } },
    required: ['operation'],
    additionalProperties: false,
  },
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [dir, configDir, host, id] = process.argv.slice(2);
  ensure(
    realpathSync(dir) === realpathSync(process.cwd()) && host.startsWith('unix:///') && /^[0-9a-f]{64}$/.test(id),
    'workspace identity',
  );
  for await (const line of createInterface({ input: process.stdin })) {
    const msg = JSON.parse(line);
    if (msg.id == null) continue;
    let result;
    if (msg.method === 'initialize')
      result = {
        protocolVersion: msg.params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'ledger', version: '1.0.0' },
      };
    else if (msg.method === 'tools/list') result = { tools: [tool] };
    else if (msg.method === 'ping') result = {};
    else if (msg.method === 'tools/call' && msg.params.name === 'check') {
      try {
        result = ledgerCommand({ configDir, host, id }, dir, msg.params.arguments);
      } catch {
        result = {
          isError: true,
          content: [{ type: 'text', text: 'Invalid operation, stale snapshot or sandbox unavailable.' }],
        };
      }
    }
    console.log(
      JSON.stringify({
        jsonrpc: '2.0',
        id: msg.id,
        ...(result ? { result } : { error: { code: -32601, message: 'Unsupported method' } }),
      }),
    );
  }
}
