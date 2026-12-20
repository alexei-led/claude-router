import assert from 'node:assert/strict';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { hash, profile, sonnet } from '../experiments/adaptive/stage6-client.mjs';
import { checkRoom, frozenClient, pinClient, privateOutput } from '../experiments/adaptive/stage7-run.mjs';
import { contrast, screen, selectTasks, validateControls, validLeadIn } from '../experiments/adaptive/stage8-run.mjs';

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

test('an independent opening observation cannot overrule a newer or higher same-window reading', () => {
  const now = 3000000;
  const recent = { at: now - 2000, until: now + 1800000, five: 0.12, week: 0.34 };
  const admit = (last, rate) =>
    checkRoom(
      [{ requests: [], input: 0, output: 0, usd: 0, jev: 0, rate: last }],
      now,
      now,
      screen.limits,
      {},
      true,
      rate,
    );
  assert.throws(() => admit(recent, { ...recent, at: now - 4000 }), /quota/);
  assert.throws(() => admit({ ...recent, five: 0.8 }, { ...recent, at: now }), /quota/);
  assert.throws(() => admit({ ...recent, week: 0.7 }, { ...recent, at: now }), /quota/);
  admit({ ...recent, five: 0.8, until: now - 1000 }, { ...recent, at: now });
});
test('a high Sonnet reply alone does not prove the candidate tried an effort step', () => {
  const turns = [{}, { advice: 'high', reason: 'same-route', pair: `${sonnet}@xhigh`, requests: [{ model: sonnet }] }];
  assert.equal(contrast(turns, 'episode'), 'inconclusive');
  turns[1].reason = 'effort-step';
  assert.equal(contrast(turns, 'episode'), 'sonnet-first');
});

test('lead-in needs both the module answer and its matching successful read', () => {
  const read = {
    type: 'assistant',
    message: { content: [{ type: 'tool_use', name: 'Read', id: 'req', input: { file_path: 'go.mod' } }] },
  };
  const reply = { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'req' }] } };
  const lead = (answer = 'example.com/ledger') =>
    validLeadIn({ events: [read, reply], result: { result: answer } }, '/fixture');
  assert.ok(lead());
  assert.ok(!lead('unknown'));
  reply.message.content[0].is_error = true;
  assert.ok(!lead());
  reply.message.content[0].is_error = false;
  read.message.content[0].input.file_path = '/another/go.mod';
  assert.ok(!lead());
  read.message.content[0].input.file_path = '/fixture/go.mod';
  reply.message.content[0].tool_use_id = 'other';
  assert.ok(!lead());
});
test('screen output must stay private and outside project checkouts', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'stage8-private-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.ok(privateOutput(dir));
  chmodSync(dir, 0o755);
  assert.throws(() => privateOutput(dir), /private/);
  chmodSync(dir, 0o700);
  mkdirSync(join(dir, '.git'));
  assert.throws(() => privateOutput(dir), /checkout/);
});

test('a package manager update during grading cannot replace the client used by a frozen screen', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'stage8-pin-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, 'installed');
  writeFileSync(source, 'original', { mode: 0o755 });
  const pinned = pinClient(dir, source);
  writeFileSync(source, 'updated');
  assert.equal(readFileSync(pinned, 'utf8'), 'original');
  assert.equal(statSync(pinned).mode & 0o777, 0o500);
  const digest = hash('original');
  assert.equal(frozenClient(dir, digest), pinned);
  assert.throws(() => pinClient(dir, source), /EEXIST/);
  assert.throws(() => frozenClient(dir, hash('updated')), /drift/);
  unlinkSync(pinned);
  symlinkSync(source, pinned);
  assert.throws(() => frozenClient(dir, hash('updated')), /drift/);
});
