// The store calls a turn makes: Claude Code runs one plugin's store calls one at a time, each reading the whole store
// file, so a call a request does not need delays it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { answering, CONFIG, drain, harness, JEV_KEY, step } from './harness.mjs';
import { assistant, jevResponse, user } from './helpers.mjs';

const LOW = { micro: 0, low: 0.95, medium: 0.05, high: 0, uncertain: 0 };

class Recorded extends Map {
  calls = [];
  get(key) {
    this.calls.push(`get ${key}`);
    return super.get(key);
  }
  set(key, value) {
    this.calls.push(`set ${key}`);
    return super.set(key, value);
  }
}

test('a later turn writes no mode it already saved, and its requests read the account hold once', async () => {
  const preferences = new Recorded();
  const h = harness(JEV_KEY, preferences);
  answering(h, jevResponse('low', LOW));
  await h.event('session.start', { cwd: '/fixture' });
  for (const turnId of ['t1', 't2']) {
    preferences.calls.length = 0;
    await h.event('turn.start', { turnId, text: 'Next.' });
    h.messages(async () => [user('Next.'), assistant('working', ['Read'])]);
    for (const index of [0, 1, 2]) await drain(h.step({ ...step, turnId, index, model: 'claude-haiku-5-5' }));
    await h.event('turn.complete', { turnId });
  }
  assert.deepEqual(
    [
      preferences.calls.filter((call) => call === 'set mode:s1').length,
      preferences.calls.filter((call) => call === 'get holds/plan').length,
    ],
    [0, 1],
  );
});

test('a quiet turn while the watch is open adds no store calls with activity routing off', async () => {
  const preferences = new Recorded();
  const model = 'claude-opus-5-6';
  const h = harness(JEV_KEY, preferences);
  h.files.set(CONFIG, JSON.stringify({ activityRouting: 'off' }));
  h.model(model);
  answering(h, jevResponse('low', LOW));
  await h.event('session.start', { cwd: '/fixture' });
  for (const turnId of ['move', 'quiet']) {
    await h.event('turn.start', { turnId, text: 'Next.' });
    h.messages(async () => [user('Next.')]);
    await drain(h.step({ ...step, turnId, model }));
    h.messages(async () => [user('Next.'), assistant('done')]);
    preferences.calls.length = 0;
    await h.event('turn.complete', { turnId });
    if (turnId === 'move') {
      assert.equal(h.loop().decision.reason, 'downgrade');
      assert.ok(preferences.calls.includes('set activity:metrics:v1:s1'));
    }
  }
  assert.deepEqual(preferences.calls, [
    'get route:line',
    'get savings:reset:v1',
    'set usage:v1:s1',
    'get savings:reset:v1',
    'set decisions:v1:s1',
  ]);
  await h.event('classic.PostModelSwitch', { source: 'picker' });
  assert.equal(preferences.get('activity:metrics:v1:s1').afterDown.overridden, 1);
});
