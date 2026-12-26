import assert from 'node:assert/strict';
import test from 'node:test';
import { newerInstalled } from '../lib/plugin-version.mjs';
import { eachRow } from './table.mjs';

const ROOT = '/fixture/team/plugins/cache/market/router/2.9.0';
const own = (version) => ({ scope: 'user', version });
const project = (projectPath, version) => ({ scope: 'project', projectPath, version });

test('only a newer version that this session would load is announced', () =>
  eachRow(
    [
      ['a newer copy, compared as numbers', { copies: [own('2.10.0')] }, '2.10.0'],
      ['the same version', { copies: [own('2.9.0')] }, null],
      ['an older copy', { copies: [own('2.8.9')] }, null],
      ['a copy of another project', { copies: [own('2.9.0'), project('/work/other', '3.0.0')] }, null],
      ['the project’s own copy before the person’s', { copies: [own('3.0.0'), project('/work/app', '2.9.0')] }, null],
      ['a folder inside the project', { copies: [project('/work/app', '3.0.0')], cwd: '/work/app/lib' }, '3.0.0'],
      ['a sibling folder with a longer name', { copies: [project('/work/app', '3.0.0')], cwd: '/work/app-2' }, null],
      ['a plugin loaded from a checkout', { copies: [own('3.0.0')], root: '/work/router' }, null],
      ['a version that is not a release', { copies: [own('unknown')] }, null],
      ['an unreadable running version', { copies: [own('3.0.0')], version: null }, null],
    ],
    ([name]) => name,
    ([, { copies, root = ROOT, version = '2.9.0', cwd = '/work/app' }, expected]) =>
      assert.equal(newerInstalled({ plugins: { 'router@market': copies } }, { root, version, cwd }), expected),
  ));

test('a missing or damaged list of installed plugins announces nothing', () => {
  for (const installed of [null, {}, { plugins: { 'router@market': {} } }])
    assert.equal(newerInstalled(installed, { root: ROOT, version: '2.9.0', cwd: '/work' }), null);
});
