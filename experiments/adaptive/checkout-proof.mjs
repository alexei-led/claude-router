// Read-only checkout provenance check for the trial preflight. It never installs files or contacts a remote.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

const ROOTS = ['.claude-plugin/plugin.json', 'hooks', 'lib', 'types'];
const GIT_SHA = /^[a-f0-9]{40}$/;
const run = (root, ...args) =>
  execFileSync('git', ['-C', root, ...args], { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });
const fail = (message) => {
  throw new Error(`Checkout proof failed: ${message}`);
};

function diskFiles(root) {
  const result = new Map();
  function visit(path) {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) fail('symlink found in proven source tree');
    if (stat.isDirectory()) {
      for (const name of readdirSync(path).sort()) visit(join(path, name));
      return;
    }
    if (!stat.isFile()) fail('non-regular entry found in proven source tree');
    const name = relative(root, path).split(sep).join('/');
    result.set(name, { bytes: readFileSync(path), executable: Boolean(stat.mode & 0o111) });
  }
  if (lstatSync(join(root, '.claude-plugin')).isSymbolicLink()) fail('symlink in manifest path');
  for (const name of ROOTS) {
    const path = join(root, name);
    try {
      visit(path);
    } catch (error) {
      if (error?.code === 'ENOENT') fail(`required path missing: ${name}`);
      throw error;
    }
  }
  return result;
}

export function checkoutProof(root, expectedCommit) {
  if (typeof root !== 'string' || !root || !GIT_SHA.test(expectedCommit ?? ''))
    fail('absolute root and full 40-character expected commit required');
  const checkout = realpathSync(resolve(root));
  const top = realpathSync(run(checkout, 'rev-parse', '--show-toplevel').toString('utf8').trim());
  if (top !== checkout) fail('root must be the repository top level');
  const head = run(checkout, 'rev-parse', '--verify', 'HEAD').toString('ascii').trim();
  if (!GIT_SHA.test(head) || head !== expectedCommit) fail('HEAD does not equal the expected commit');

  const listing = run(checkout, 'ls-tree', '-r', '-z', '--full-tree', 'HEAD', '--', ...ROOTS).toString('utf8');
  const tracked = new Map();
  for (const record of listing.split('\0').filter(Boolean)) {
    const match = /^(\d{6}) blob ([a-f0-9]{40})\t(.+)$/.exec(record);
    if (!match) fail('source tree contains a non-blob entry');
    const [, mode, blob, path] = match;
    if (mode !== '100644' && mode !== '100755') fail('source tree contains a symlink or unsupported mode');
    tracked.set(path, { mode, blob });
  }
  const indexListing = run(checkout, 'ls-files', '-s', '-z', '--', ...ROOTS).toString('utf8');
  const indexed = new Map();
  for (const record of indexListing.split('\0').filter(Boolean)) {
    const match = /^(\d{6}) ([a-f0-9]{40}) 0\t(.+)$/.exec(record);
    if (!match) fail('index contains an unmerged or unsupported source entry');
    const [, mode, blob, path] = match;
    indexed.set(path, { mode, blob });
  }
  if (
    indexed.size !== tracked.size ||
    [...tracked].some(([path, entry]) => {
      const staged = indexed.get(path);
      return !staged || staged.mode !== entry.mode || staged.blob !== entry.blob;
    })
  )
    fail('staged index differs from expected HEAD source tree');
  const disk = diskFiles(checkout);
  if (disk.size !== tracked.size || [...disk.keys()].some((path) => !tracked.has(path)))
    fail('tracked source tree differs from the on-disk tree (missing, extra, ignored or untracked path)');
  for (const [path, file] of disk) {
    const expected = tracked.get(path);
    if (file.executable !== (expected.mode === '100755')) fail(`file mode mismatch: ${path}`);
    const committed = run(checkout, 'cat-file', 'blob', expected.blob);
    if (!file.bytes.equals(committed)) fail(`working bytes differ from HEAD: ${path}`);
  }
  let releaseVersion;
  try {
    releaseVersion = JSON.parse(disk.get('.claude-plugin/plugin.json').bytes.toString('utf8')).version;
  } catch {
    fail('plugin manifest is not valid JSON');
  }
  if (!/^\d+\.\d+\.\d+$/.test(releaseVersion ?? '')) fail('plugin release version is invalid');
  const hash = createHash('sha256');
  hash.update('router-checkout-source-v1\0');
  // git ls-tree gives a stable byte order independent of the machine's locale.
  for (const [path, entry] of tracked) {
    hash.update(`${entry.mode}\0${path}\0${entry.blob}\0`);
    hash.update(disk.get(path).bytes);
  }
  return { checkoutCommit: head, releaseVersion, pluginSha256: hash.digest('hex') };
}
