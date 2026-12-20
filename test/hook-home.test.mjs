import assert from 'node:assert/strict';
import test from 'node:test';
import { band, harness, press, projectPatch, start } from './harness.mjs';

test('USERPROFILE supplies the profile and a pane save when HOME is empty', async () => {
  const h = harness();
  h.env.delete('CLAUDE_CONFIG_DIR');
  h.env.set('HOME', '');
  h.env.set('USERPROFILE', '/fixture/user');
  h.files.set('/fixture/user/.claude/router.json', '{"classifier":"ollama"}');
  const stat = h.$.fs.stat;
  h.$.fs.stat = async (path) => (path === '/fixture/user' ? { kind: 'dir', realPath: path } : stat(path));
  const reads = [];
  const read = h.$.fs.read;
  h.$.fs.read = async (path) => {
    reads.push(path);
    return read(path);
  };
  await start(h);
  assert.ok(reads.includes('/fixture/user/.claude/router.json'));
  await h.event('command.run', { command: 'router', args: '' });
  await press(h, 'tab-policy');
  await press(h, 'routing-mode', 'quality');
  assert.equal(projectPatch(h).mode, 'quality');
});

test('Windows profile paths load and save without naming the default profile', async () => {
  const h = harness();
  h.env.delete('CLAUDE_CONFIG_DIR');
  h.env.delete('HOME');
  const home = String.raw`C:\Users\name`;
  const profile = home + String.raw`\.claude`;
  const root = String.raw`C:\work\project`;
  h.env.set('USERPROFILE', home);
  h.$.session.root = async () => root;
  h.files.set(profile + String.raw`\router.json`, '{"mode":"quality"}');
  h.$.fs.stat = async (path) => {
    if ([home, profile, root].includes(path)) return { kind: 'dir', realPath: path };
    throw new Error('not found');
  };
  h.$.fs.list = async () => [];
  await start(h);
  assert.equal(h.view().routingMode.mode, 'quality');
  assert.doesNotMatch((await band(h)).line, /claude ·/);
  await press(h, 'tab-classifier');
  await press(h, 'classifier-ollama');
  assert.deepEqual(projectPatch(h), { classifier: 'ollama' });
});

test('HOME wins over USERPROFILE', async () => {
  const h = harness();
  h.env.delete('CLAUDE_CONFIG_DIR');
  h.env.set('USERPROFILE', '/other');
  h.files.set('/fixture/.claude/router.json', '{"mode":"quality"}');
  await start(h);
  assert.equal(h.view().routingMode.mode, 'quality');
});

test('without a home the profile is not probed and saving is refused', async () => {
  const h = harness();
  h.env.delete('CLAUDE_CONFIG_DIR');
  h.env.delete('HOME');
  const paths = [];
  const exists = h.$.fs.exists;
  h.$.fs.exists = async (path) => {
    paths.push(path);
    return exists(path);
  };
  await start(h);
  assert.ok(paths.every((path) => !path.includes('undefined') && !path.includes('null')));
  const result = await h.event('command.run', { command: 'router', args: 'engine auto' });
  assert.match(result.text, /no verified project routing scope/);
});
