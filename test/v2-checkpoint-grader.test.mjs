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
const drifts = {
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
};
test('the grader accepts only the pinned, constrained container', () => {
  verifySandbox(sandbox(), image);
  const accepted = Object.entries(drifts).filter(([, patch]) => {
    const s = sandbox();
    patch(s);
    try {
      verifySandbox(s, image);
      return true;
    } catch (error) {
      assert.match(error.message, /Grader rejected/);
      return false;
    }
  });
  assert.deepEqual(
    accepted.map(([name]) => name),
    [],
  );
});
const checks = 'func TestCase(t *testing.T) {}';
const verdict = (status, events) =>
  checkpointVerdict({ status, stdout: events.map((e) => JSON.stringify(e)).join('\n') }, checks);
test('a grade needs a matching package exit, a named result and no failed or skipped test', () => {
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
  for (const Action of ['fail', 'skip'])
    assert.throws(() =>
      verdict(0, [{ Test: 'TestCase', Action }, { Test: 'TestOther', Action: 'pass' }, { Action: 'pass' }]),
    );
});
