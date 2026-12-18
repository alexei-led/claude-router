import assert from 'node:assert/strict';
import test from 'node:test';
import { checkpointVerdict, graderImage, verifySandbox } from '../experiments/adaptive/checkpoint-grader.mjs';

const image = `sha256:${'a'.repeat(64)}`;
function sandbox() {
  return {
    Image: image,
    Mounts: [],
    Config: {
      Image: graderImage,
      User: '65534:65534',
      Env: ['HOME=/tmp', 'GOCACHE=/tmp/go-cache', 'GOENV=off', 'GOPROXY=off', 'GOTOOLCHAIN=local', 'GOMAXPROCS=2'],
    },
    HostConfig: {
      Privileged: false,
      NetworkMode: 'none',
      ReadonlyRootfs: true,
      CapDrop: ['ALL'],
      SecurityOpt: ['no-new-privileges'],
      PidsLimit: 128,
      Memory: 1258291200,
      MemorySwap: 1258291200,
      NanoCpus: 2e9,
      Tmpfs: { '/tmp': 'rw,exec,nosuid,nodev,size=750m' },
      PidMode: '',
      IpcMode: 'private',
    },
  };
}
test('the isolated grader accepts the pinned image and constrained job', () => verifySandbox(sandbox(), image));
for (const [name, patch] of Object.entries({
  root: (s) => {
    s.Config.User = '0';
  },
  image: (s) => {
    s.Image = `sha256:${'b'.repeat(64)}`;
  },
  credential: (s) => {
    s.Config.Env.push('SYNTHETIC_KEY=not-real');
  },
  capability: (s) => {
    s.HostConfig.CapAdd = ['SYS_ADMIN'];
  },
  network: (s) => {
    s.HostConfig.NetworkMode = 'bridge';
  },
  mount: (s) => {
    s.Mounts.push({});
  },
  writable: (s) => {
    s.HostConfig.ReadonlyRootfs = false;
  },
  unsafe: (s) => {
    s.HostConfig.SecurityOpt.push('seccomp=unconfined');
  },
  unlimited: (s) => {
    s.HostConfig.Memory = 0;
  },
  pids: (s) => {
    s.HostConfig.PidsLimit = 0;
  },
  cpu: (s) => {
    s.HostConfig.NanoCpus = 0;
  },
}))
  test(`the grader refuses a container with ${name} drift`, () => {
    const s = sandbox();
    patch(s);
    assert.throws(() => verifySandbox(s, image), /Grader rejected/);
  });
const checks = 'func TestCase(t *testing.T) {}';
const verdict = (status, events) =>
  checkpointVerdict({ status, stdout: events.map((e) => JSON.stringify(e)).join('\n') }, checks);
test('a grade needs both a matching package exit and a named test result', () => {
  for (const [status, Action] of [
    [0, 'pass'],
    [1, 'fail'],
  ]) {
    const events = [{ Test: 'TestCase', Action }, { Action }];
    assert.equal(verdict(status, events), status === 0);
    assert.throws(() => verdict(1 - status, events));
    assert.throws(() => verdict(status, events.slice(1)));
    assert.throws(() => verdict(status, events.slice(0, 1)));
  }
});
test('an inconsistent or skipped test cannot count as a successful control', () => {
  for (const Action of ['fail', 'skip'])
    assert.throws(() =>
      verdict(0, [{ Test: 'TestCase', Action }, { Test: 'TestOther', Action: 'pass' }, { Action: 'pass' }]),
    );
});
