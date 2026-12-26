import assert from 'node:assert/strict';
import test from 'node:test';
import { installRecord, newerInstalled } from '../lib/plugin-version.mjs';
import { eachRow } from './table.mjs';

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
      ['a parent folder’s copy, which hides nothing', { copies: [project('/work', '3.0.0'), own('2.9.1')] }, '2.9.1'],
      ['a version that is not a release', { copies: [own('unknown')] }, null],
      ['an unreadable running version', { copies: [own('3.0.0')], version: null }, null],
    ],
    ([name]) => name,
    ([, { copies, version = '2.9.0' }, expected]) => {
      const running = { id: 'router@market', version, project: '/work/app' };
      assert.equal(newerInstalled({ plugins: { 'router@market': copies } }, running), expected);
    },
  ));

test('a missing or damaged list of installed plugins announces nothing', () => {
  for (const installed of [null, {}, { plugins: { 'router@market': {} } }, { plugins: { 'router@market': [null] } }])
    assert.equal(newerInstalled(installed, { id: 'router@market', version: '2.9.0', project: '/work' }), null);
});

test('an installed copy names its list and id, and a checkout has none', () => {
  assert.deepEqual(installRecord('/home/plugins/cache/market/router/2.9.0'), {
    list: '/home/plugins/installed_plugins.json',
    id: 'router@market',
  });
  assert.deepEqual(installRecord('C:\\p\\cache\\market\\router\\2.9.0'), {
    list: 'C:\\p/installed_plugins.json',
    id: 'router@market',
  });
  assert.equal(installRecord('/work/router'), null);
});
