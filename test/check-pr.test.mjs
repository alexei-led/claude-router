import assert from 'node:assert/strict';
import { test } from 'node:test';
import { problems, unreleased } from '../scripts/check-pr.mjs';
import { eachRow } from './table.mjs';

const RELEASED = '## 1.0.0 (2026-01-01)\n\n- Old line.\n';
const log = (...lines) => `# Changelog\n\n## Unreleased\n\n${lines.map((l) => `- ${l}\n`).join('')}\n${RELEASED}`;
const VERSIONS = ['1.0.0', '1.0.0'];

const pr = ({
  files = ['lib/route.mjs'],
  branch = 'fix/x',
  fromFork = false,
  labels = [],
  base = {},
  head = {},
} = {}) => ({
  files,
  branch,
  fromFork,
  labels,
  base: { changelog: log(), versions: VERSIONS, ...base },
  head: { changelog: log('Fixed a route.'), versions: VERSIONS, ...head },
});

test('a lib change with a new line under Unreleased passes', () => {
  assert.deepEqual(problems(pr()), []);
});

test('a hooks change with no new CHANGELOG line fails and names the skip label', () => {
  const found = problems(pr({ files: ['hooks/native-router.mjs'], head: { changelog: log() } }));
  assert.equal(found.length, 1);
  assert.match(found[0], /Unreleased/);
  assert.match(found[0], /skip-changelog/);
});

test('a line already under Unreleased on the base does not count as new', () => {
  const same = log('Fixed a route.');
  assert.equal(problems(pr({ base: { changelog: same }, head: { changelog: same } })).length, 1);
});

test('a changelog without an Unreleased section counts as no new line', () => {
  assert.equal(problems(pr({ head: { changelog: `# Changelog\n\n${RELEASED}` } })).length, 1);
});

test('a change outside lib and hooks needs no CHANGELOG line', () => {
  assert.deepEqual(
    problems(pr({ files: ['docs/user-guide.md', 'test/route.test.mjs'], head: { changelog: log() } })),
    [],
  );
});

test('the skip-changelog label skips the CHANGELOG rule', () => {
  assert.deepEqual(problems(pr({ labels: ['skip-changelog'], head: { changelog: log() } })), []);
});

test('a version change off a release branch fails and names the file', () => {
  const found = problems(pr({ head: { versions: ['1.0.0', '1.1.0'] } }));
  assert.deepEqual(found, ['.claude-plugin/plugin.json changes the version; only a release/* branch sets it.']);
});

test('a release branch may set the version and empty Unreleased', () => {
  const release = pr({
    branch: 'release/1.1.0',
    base: { changelog: log('Fixed a route.') },
    head: {
      changelog: `# Changelog\n\n## 1.1.0 (2026-02-01)\n\n- Fixed a route.\n\n${RELEASED}`,
      versions: ['1.1.0', '1.1.0'],
    },
  });
  assert.deepEqual(problems(release), []);
});

test('the price bot branch passes without a CHANGELOG line, so its weekly PR is not blocked', () => {
  assert.deepEqual(problems(pr({ branch: 'bot/prices', files: ['lib/prices.mjs'], head: { changelog: log() } })), []);
});

test('a fork branch named like a trusted one gets the rules of any other branch', async () =>
  eachRow(
    ['release/1.1.0', 'bot/prices'],
    (branch) => `a fork branch named ${branch} gets the rules of any other branch`,
    async (branch) => {
      const found = problems(pr({ branch, fromFork: true, head: { changelog: log(), versions: ['1.1.0', '1.1.0'] } }));
      assert.equal(found.length, 3);
    },
  ));

test('unreleased stops at the next section and drops blank lines', () => {
  assert.deepEqual(unreleased(log('One.', 'Two.')), ['- One.', '- Two.']);
});
