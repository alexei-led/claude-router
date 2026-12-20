import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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

test('proves exact clean tracked source and returns deterministic release metadata', (t) => {
  const { root, commit } = fixture();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const result = checkoutProof(root, commit);
  assert.equal(result.checkoutCommit, commit);
  assert.equal(result.releaseVersion, '2.0.0');
  assert.match(result.pluginSha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(checkoutProof(root, commit), result);
});

test('rejects a different or malformed expected commit', (t) => {
  const { root } = fixture();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.throws(() => checkoutProof(root, 'a'.repeat(40)), /HEAD does not equal/);
  assert.throws(() => checkoutProof(root, 'short'), /full 40-character/);
});

for (const kind of ['edited', 'missing', 'extra', 'ignored', 'untracked', 'staged', 'symlink']) {
  test(`rejects ${kind} source tree entries`, (t) => {
    const { root, commit } = fixture();
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const path = join(root, 'lib/policy.mjs');
    if (kind === 'edited') writeFileSync(path, 'changed');
    if (kind === 'missing') rmSync(path);
    if (kind === 'extra' || kind === 'ignored' || kind === 'untracked' || kind === 'staged') {
      const name = join(root, 'hooks/extra.mjs');
      writeFileSync(name, 'extra');
      if (kind === 'ignored') writeFileSync(join(root, '.gitignore'), 'hooks/extra.mjs\n');
      if (kind === 'staged') execFileSync('git', ['-C', root, 'add', '-f', 'hooks/extra.mjs'], { stdio: 'ignore' });
    }
    if (kind === 'symlink') {
      rmSync(path);
      symlinkSync(join(root, 'hooks/router.mjs'), path);
    }
    assert.throws(() => checkoutProof(root, commit), /differs|symlink|bytes/);
  });
}

test('rejects a symlink in the parent of the runtime manifest', (t) => {
  const { root, commit } = fixture();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  renameSync(join(root, '.claude-plugin'), join(root, 'away'));
  symlinkSync('away', join(root, '.claude-plugin'));
  assert.throws(() => checkoutProof(root, commit), /symlink/);
});

test('rejects changes to the manifest-declared types', (t) => {
  const { root, commit } = fixture();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'types/index.d.ts'), 'changed');
  assert.throws(() => checkoutProof(root, commit), /bytes/);
});

test('accepts a committed extra path only at the matching revision', (t) => {
  const { root } = fixture();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'lib/extra.mjs'), 'extra');
  execFileSync('git', ['-C', root, 'add', 'lib/extra.mjs'], { stdio: 'ignore' });
  execFileSync('git', [
    '-C',
    root,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.invalid',
    'commit',
    '-qm',
    'extra',
  ]);
  const commit = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  assert.equal(checkoutProof(root, commit).checkoutCommit, commit);
});

test('rejects missing required source roots', (t) => {
  const { root, commit } = fixture();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  rmSync(join(root, 'hooks'), { recursive: true });
  assert.throws(() => checkoutProof(root, commit), /required path missing/);
});
