import assert from 'node:assert/strict';
import test from 'node:test';
import {
  answering,
  byKey,
  CONFIG,
  drain,
  harness,
  JEV_KEY,
  press,
  projectPatch,
  projectRecord,
  step,
} from './harness.mjs';
import { jevResponse, user } from './helpers.mjs';
import { eachRow } from './table.mjs';

const command = async (h, args) => (await h.event('command.run', { command: 'router', args })).text;
async function open(file = {}, previous, local) {
  const h = harness(JEV_KEY, previous?.preferences);
  h.files.set(CONFIG, JSON.stringify(file));
  if (local) h.files.set('/fixture/project/.claude/router.local.json', JSON.stringify(local));
  h.model('claude-sonnet-5-6');
  answering(h, jevResponse('low', { low: 0.55, micro: 0.4, medium: 0.05 }, 0, { code: 1 }, 'produce'));
  await h.event('session.start', { cwd: '/fixture' });
  return h;
}
async function send(h) {
  h.messages(async () => [user('One edit.')]);
  await h.event('turn.start', { turnId: 't1', text: 'One edit.' });
  await drain(h.step({ ...step, model: 'claude-sonnet-5-6', effort: 'xhigh' }));
  return h.loop().decision.auto?.policy ?? 'classic';
}
test('selecting Auto uses the same adaptive route immediately and after reload', () =>
  eachRow(
    ['command', 'pane'],
    (ui) => `selecting Auto by ${ui} uses the same adaptive route immediately and after reload`,
    async (ui) => {
      const h = await open();
      if (ui === 'pane') await press(h, 'engine-auto');
      else assert.match(await command(h, 'engine auto'), /^Saved:/);
      assert.equal(await command(h, 'engine auto'), 'Engine is already auto.');
      assert.equal(await send(h), 'episode');
      assert.equal(h.requests[0].effort, 'low');
      assert.equal(h.files.get(CONFIG), '{}');
      await command(h, 'activities off');
      const resumed = await open({}, h);
      assert.equal(await send(resumed), 'episode');
      assert.equal(projectPatch(resumed).activityRouting, 'off');
    },
  ));
test('an explicit profile policy stays authoritative when Auto is selected', () =>
  eachRow(
    ['classic', 'effort-first', 'session', 'goal-first', 'episode'],
    (autoPolicy) => `explicit profile policy ${autoPolicy} stays authoritative when Auto is selected`,
    async (autoPolicy) => {
      const h = await open({ autoPolicy });
      await command(h, 'engine auto');
      assert.equal(await send(h), autoPolicy);
    },
  ));
test('a legacy Auto preference changes only on deliberate selection and Undo restores it', async () => {
  const first = await open();
  await command(first, 'engine shadow');
  const [, record] = projectRecord(first);
  record.patch.routingEngine = 'auto';
  const legacy = await open({}, first);
  assert.equal(await send(legacy), 'classic');
  const next = await open({}, first);
  assert.match(await command(next, 'engine auto'), /^Saved:/);
  assert.equal(await send(await open({}, next)), 'episode');
  await press(next, 'undo');
  assert.equal(await send(await open({}, next)), 'classic');
});
test('project files cannot request a stored-only Auto upgrade, and bare profile Auto stays compatible', async () => {
  const h = await open({ routingEngine: 'auto' });
  assert.equal(await send(h), 'classic');
  const hostile = await open({}, null, { routingEngine: 'auto-v2' });
  assert.ok(hostile.view().projectError);
  assert.match(await command(hostile, 'engine table'), /already table/);
});
test('a later explicit user policy wins over a previous Auto selection', async () => {
  const h = await open();
  await command(h, 'engine auto');
  assert.equal(await send(await open({ autoPolicy: 'effort-first' }, h)), 'effort-first');
});

test('switching to Table before rollback keeps the unrelated stored overrides readable by 1.43', async () => {
  const h = await open();
  await command(h, 'engine auto');
  await command(h, 'activities off');
  await command(h, 'engine table');
  assert.deepEqual(projectPatch(h), { routingEngine: 'table', activityRouting: 'off' });
  const restored = await open({}, h);
  assert.match(await command(restored, 'engine table'), /already table/);
  assert.equal(restored.view().projectPreferenceError, null);
});

test('the narrow docked pane keeps both engine choices even without a classifier key', async () => {
  const h = harness();
  await h.event('session.start', { cwd: '/fixture' });
  const tree = await h.render({ bodyColumns: 62 });
  assert.ok(byKey(tree, 'engine-table'));
  const auto = byKey(tree, 'engine-auto');
  assert.ok(auto);
  await auto.props.onPress();
  assert.match(h.view().notice, /Saved: routing engine table → auto/);
});
