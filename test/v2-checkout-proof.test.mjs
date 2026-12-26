import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkoutProof } from '../experiments/adaptive/checkout-proof.mjs';

// A pre-push hook exports repository-local variables that override git -C. Discard
// them in this test process before either fixture creation or checkout inspection.
for (const name of execFileSync('git', ['rev-parse', '--local-env-vars'], { encoding: 'utf8' }).split('\n'))
  if (name) delete process.env[name];

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'router-checkout-proof-'));
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { stdio: 'ignore' });
  for (const dir of ['.claude-plugin', 'hooks', 'lib', 'types']) mkdirSync(join(root, dir), { recursive: true });
  writeFileSync(join(root, '.claude-plugin/plugin.json'), JSON.stringify({ version: '2.0.0' }));
  writeFileSync(join(root, 'hooks/router.mjs'), 'export const hook = true;\n');
  writeFileSync(join(root, 'lib/policy.mjs'), 'export const policy = true;\n');
  writeFileSync(join(root, 'types/index.d.ts'), 'export {};\n');
  git('init', '-q');
  assert.ok(existsSync(join(root, '.git', 'HEAD')), 'fixture must own its Git directory before staging');
  git('add', '.claude-plugin/plugin.json', 'hooks', 'lib', 'types');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture');
  const commit = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  return { root, commit };
}

// Each drift works on a copy of one committed fixture: a repository per case costs more than the check.
test('proves clean tracked source and rejects any other tree or revision', (t) => {
  const { root, commit } = fixture();
  const copies = mkdtempSync(join(tmpdir(), 'router-checkout-drift-'));
  t.after(() => {
    for (const dir of [root, copies]) rmSync(dir, { recursive: true, force: true });
  });
  const result = checkoutProof(root, commit);
  assert.equal(result.checkoutCommit, commit);
  assert.equal(result.releaseVersion, '2.0.0');
  assert.match(result.pluginSha256, /^[a-f0-9]{64}$/);
  assert.throws(() => checkoutProof(root, 'a'.repeat(40)), /HEAD does not equal/);
  assert.throws(() => checkoutProof(root, 'short'), /full 40-character/);
  const drifts = {
    edited: (dir) => writeFileSync(join(dir, 'lib/policy.mjs'), 'changed'),
    untracked: (dir) => writeFileSync(join(dir, 'hooks/extra.mjs'), 'extra'),
    symlink: (dir) => {
      rmSync(join(dir, 'lib/policy.mjs'));
      symlinkSync(join(dir, 'hooks/router.mjs'), join(dir, 'lib/policy.mjs'));
    },
    'missing source root': (dir) => rmSync(join(dir, 'hooks'), { recursive: true }),
  };
  const accepted = Object.entries(drifts).filter(([name, drift]) => {
    const dir = join(copies, name);
    cpSync(root, dir, { recursive: true });
    drift(dir);
    try {
      checkoutProof(dir, commit);
      return true;
    } catch (error) {
      assert.match(error.message, /differs|symlink|bytes|required path missing/, name);
      return false;
    }
  });
  assert.deepEqual(
    accepted.map(([name]) => name),
    [],
  );
});
