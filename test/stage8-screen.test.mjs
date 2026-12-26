import assert from 'node:assert/strict';
import test from 'node:test';
import { profile } from '../experiments/adaptive/stage6-client.mjs';
import { screen } from '../experiments/adaptive/stage8-run.mjs';

test('screen has one probe per arm and one fresh cell per task and arm', () => {
  const arms = ['effort-only', 'episode', 'session'];
  assert.deepEqual(
    screen.schedule
      .slice(0, 3)
      .map((x) => x.arm)
      .sort(),
    arms,
  );
  assert.ok(screen.schedule.slice(0, 3).every((x) => x.probe && x.task === null));
  for (const task of [1, 2])
    assert.deepEqual(
      screen.schedule
        .filter((x) => x.task === task && !x.probe)
        .map((x) => x.arm)
        .sort(),
      arms,
    );
  assert.equal(screen.schedule.length, 9);
  assert.match(screen.leadIn, /Read go\.mod/);
  assert.match(screen.leadIn, /Do not edit/);
  assert.equal(profile('effort-only').routingEngine, 'table');
  assert.equal(profile('session').autoPolicy, 'session');
  assert.equal(profile('episode').autoPolicy, 'episode');
});
