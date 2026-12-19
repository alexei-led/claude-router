import assert from 'node:assert/strict';
import test from 'node:test';
import { profile, sonnet } from '../experiments/adaptive/stage6-client.mjs';
import { checkRoom } from '../experiments/adaptive/stage7-run.mjs';
import { contrast, screen, selectTasks, validateControls } from '../experiments/adaptive/stage8-run.mjs';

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

test('every initial admission requires a recent independently supplied quota reading', () => {
  const now = 2000000;
  const rate = { at: now, until: now + 100000, five: 0.1, week: 0.2 };
  checkRoom([], now, now, screen.limits, { usd: 0.5 }, true, rate);
  const prior = [{ rate: { ...rate, at: 0 }, requests: [], usd: 0, jev: 0, input: 0, output: 0 }];
  checkRoom(prior, now, now, screen.limits, { usd: 0.5 }, true, rate);
  assert.throws(() => checkRoom(prior, now, now, screen.limits, {}, false), /quota/);
  assert.throws(() => checkRoom([], now, now, screen.limits, {}, true, null), /quota/);
  assert.throws(() => checkRoom([], now, now, screen.limits, {}, true, { ...rate, at: 0 }), /quota/);
  assert.throws(() => checkRoom([], now, now, screen.limits, {}, true, { ...rate, five: 0.9 }), /quota/);
});

test('observed first model is separate from the task grade and missing data is incomplete', () => {
  const turns = [{}, { advice: 'high', pair: `${sonnet}@xhigh`, requests: [{ model: sonnet }] }];
  assert.equal(contrast(turns), 'sonnet-first');
  turns[1].requests[0].model = 'claude-opus-5-5';
  turns[1].pair = 'claude-opus-5-5@xhigh';
  assert.equal(contrast(turns), 'opus-first');
  turns[1].advice = 'low';
  assert.equal(contrast(turns), 'inconclusive');
  turns[1].requests[0].model = 'unknown';
  assert.equal(contrast(turns), 'incomplete');
  assert.equal(contrast([]), 'incomplete');
});

test('each clean session gets only a neutral lead and its selected standalone step', () => {
  const scenario = Array.from({ length: 60 }, (_, i) => ({ number: i + 1, kind: 'q', step: 0, prompt: 'ordinary' }));
  scenario[14] = { number: 15, kind: 'step', step: 1, prompt: 'first' };
  scenario[29] = { number: 30, kind: 'step', step: 2, prompt: 'second' };
  for (const id of [1, 2]) {
    const selected = selectTasks(scenario, id);
    assert.deepEqual(
      selected.map((t) => [t.number, t.step]),
      [
        [1, 0],
        [2, id],
      ],
    );
    assert.equal(selected[1].prompt, id === 1 ? 'first' : 'second');
  }
  assert.throws(() => selectTasks(scenario, 3));
  scenario[29].step = 1;
  assert.throws(() => selectTasks(scenario, 2), /drift/);
});

test('standalone controls require matching identity and both reference and broken results', () => {
  const identity = { version: 'synthetic' };
  const rows = [1, 2].flatMap((step) =>
    [true, false].map((reference) => ({
      step,
      reference,
      total: step === 1 ? 7 : 9,
      passed: reference ? (step === 1 ? 7 : 9) : 0,
      step_pass: reference,
      race: step === 1,
      timedOut: false,
      buildFailed: !reference,
    })),
  );
  assert.equal(validateControls({ identity, rows }, identity), true);
  assert.equal(validateControls({ identity, rows: rows.slice(1) }, identity), false);
  assert.equal(validateControls({ identity, rows }, { version: 'other' }), false);
  const invalid = structuredClone(rows);
  invalid[0].timedOut = null;
  assert.equal(validateControls({ identity, rows: invalid }, identity), false);
  invalid[0].timedOut = false;
  invalid[1].step_pass = true;
  assert.equal(validateControls({ identity, rows: invalid }, identity), false);
});
