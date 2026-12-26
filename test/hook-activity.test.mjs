import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateReplay, replayAuto, replayTable } from '../lib/replay.mjs';
import { TRACE_PREFIX, usableTrace } from '../lib/replay-trace.mjs';
import {
  answering,
  band,
  harness as baseHarness,
  CONFIG,
  drain,
  JEV_KEY,
  shadowHarness,
  start,
  step,
  texts,
  traceOf,
} from './harness.mjs';
import { assistant, jevResponse, savedCounts, sessionOf, toolResult, user } from './helpers.mjs';
import { eachRow } from './table.mjs';

// The native router hook with activity routing: the classifier asked inside a turn, moves up and down, and the escalation watch.

// These tests follow a route's moves inside a turn, effort included: a session where Claude Code sends each step's
// effort. With the experimental betas on, a 5.x Claude model keeps the turn's first effort (hook-effort.test.mjs).
const harness = (...args) => {
  const h = baseHarness(...args);
  void h.$.env.set('CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS', '1');
  return h;
};

const LOW = { micro: 0, low: 0.95, medium: 0.05, high: 0, uncertain: 0 };

// One whole turn on the session's `model`: its prompt, a routed step, then turn.complete over a transcript where the
// assistant called `tools`.
async function turn(h, turnId, model, tools = [], complete = {}) {
  await h.event('turn.start', { turnId, text: 'Next.' });
  h.messages(async () => [user('Next.')]);
  await drain(h.step({ ...step, turnId, model }));
  h.messages(async () => [user('Next.'), assistant('done', tools)]);
  await h.event('turn.complete', { turnId, ...complete });
}

test('an interrupted Table downgrade counts the move and prints interrupted in the end row', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ activityRouting: 'off' }));
  h.model('claude-opus-5-6');
  answering(h, jevResponse('low', LOW));
  await h.event('session.start', { cwd: '/fixture' });
  await turn(h, 't1', 'claude-opus-5-6', ['Edit'], { isAborted: true });
  assert.equal(h.loop().decision.reason, 'downgrade');
  const { after, observed } = h.preferences.get('decisions:v1:s1').rows.at(-1);
  assert.deepEqual([after, observed], ['interrupted', 'code']);
  assert.deepEqual(h.preferences.get('activity:metrics:v1:s1').afterDown, {
    moves: 1,
    escalated: 0,
    overridden: 0,
    interrupted: 1,
  });
  const { text } = await h.event('command.run', { command: 'router', args: 'decisions' });
  assert.match(text, /end +tools .* {2}interrupted$/m);
});

test('a model switch during the cheaper move turn counts the move and the override', async () => {
  const h = harness(JEV_KEY);
  const model = 'claude-opus-5-6';
  const turnId = 'move';
  h.model(model);
  answering(h, jevResponse('low', LOW));
  await h.event('session.start', { cwd: '/fixture' });
  await h.event('turn.start', { turnId, text: 'Next.' });
  h.messages(async () => [user('Next.')]);
  await drain(h.step({ ...step, turnId, model }));
  assert.equal(h.loop().decision.reason, 'downgrade');
  h.model('claude-sonnet-5-6');
  await h.event('classic.PostModelSwitch', { source: 'picker' });
  // Changing their mind in the same turn is still one override of one move.
  await h.event('classic.PostModelSwitch', { source: 'picker' });
  h.messages(async () => [user('Next.'), assistant('done')]);
  await h.event('turn.complete', { turnId });
  const counts = { moves: 1, escalated: 0, overridden: 1, interrupted: 0 };
  assert.deepEqual(h.preferences.get('activity:metrics:v1:s1').afterDown, counts);
  assert.equal(h.preferences.get('decisions:v1:s1').rows.at(-1).after, 'overridden');
  // The outcome ended the watch: a second switch adds nothing.
  await h.event('classic.PostModelSwitch', { source: 'picker' });
  assert.deepEqual(h.preferences.get('activity:metrics:v1:s1').afterDown, counts);
});

// Runs `fn` once, after the next turn's route is chosen and before its request goes out: the view turns to `routed`
// then, and still says so from the turn before until this one starts to classify.
function beforeRequest(h, fn) {
  const { set } = h.$.state;
  const sent = h.requests.length;
  const ran = { count: 0 };
  let phase = h.view()?.phase;
  h.$.state.set = async (ref, value, options) => {
    const result = await set(ref, value, options);
    const chosen = value?.phase === 'routed' && phase !== 'routed';
    phase = value?.phase ?? phase;
    if (chosen && ran.count === 0) {
      ran.count += 1;
      assert.equal(h.requests.length, sent);
      await fn();
    }
    return result;
  };
  return ran;
}

test('a model switch before the next turn’s request overrides the cheaper move of the turn before', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ activityRouting: 'off' }));
  h.model('claude-opus-5-6');
  answering(h, jevResponse('low', LOW), jevResponse('low', LOW));
  await h.event('session.start', { cwd: '/fixture' });
  await turn(h, 't1', 'claude-opus-5-6');
  const ran = beforeRequest(h, () => h.event('classic.PostModelSwitch', { source: 'picker' }));
  await turn(h, 't2', 'claude-opus-5-6');
  assert.equal(ran.count, 1);
  const { moves, overridden } = h.preferences.get('activity:metrics:v1:s1').afterDown;
  assert.deepEqual([moves, overridden], [1, 1]);
});

test('a model pick before Table dispatch sends the original request and counts no override', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'table', activityRouting: 'off' }));
  const model = 'claude-opus-5-6';
  const picked = 'claude-sonnet-5-6';
  h.model(model);
  answering(h, jevResponse('low', LOW));
  await h.event('session.start', { cwd: '/fixture' });
  const ran = beforeRequest(h, () => {
    assert.equal(h.loop().decision.model, 'claude-haiku-5-5');
    h.model(picked);
    return h.event('classic.PostModelSwitch', { source: 'picker', to_model: picked });
  });
  await turn(h, 'move', model);
  assert.equal(ran.count, 1);
  assert.equal(h.view().mode, 'manual');
  assert.deepEqual(
    h.requests.map((r) => [r.model, r.effort]),
    [[model, step.effort]],
  );
  const counts = h.preferences.get('activity:metrics:v1:s1')?.afterDown ?? { moves: 0, overridden: 0 };
  assert.deepEqual([counts.moves, counts.overridden], [0, 0]);
});

test('a model pick during the Shadow dispatch read sends the original request and marks a trace gap', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'shadow', activityRouting: 'off' }));
  const model = 'claude-opus-5-6';
  const picked = 'claude-sonnet-5-6';
  h.model(model);
  answering(h, jevResponse('low', LOW));
  await h.event('session.start', { cwd: '/fixture' });
  let switched = false;
  const ran = beforeRequest(h, () => {
    const id = h.$.session.id;
    h.$.session.id = async () => {
      h.$.session.id = id;
      assert.equal(h.loop().decision.model, 'claude-haiku-5-5');
      assert.equal(h.requests.length, 0);
      switched = true;
      h.model(picked);
      await h.event('classic.PostModelSwitch', { source: 'picker', to_model: picked });
      return id();
    };
  });
  await turn(h, 'move', model);
  assert.equal(ran.count, 1);
  assert.equal(switched, true);
  assert.equal(h.view().mode, 'manual');
  assert.deepEqual(
    h.requests.map((r) => [r.model, r.effort]),
    [[model, step.effort]],
  );
  assert.ok(traceOf(h)?.incomplete.includes('gap'));
});

test('an observed move up ends the watch only when the turn confirms it', () =>
  eachRow(
    [
      ['finishes', {}],
      ['still runs at the model switch', { early: true }],
    ],
    ([name]) => `an observed move up ends the watch when the turn ${name}`,
    async ([, { early = false }]) => {
      const model = 'claude-sonnet-5-6';
      const h = harness(JEV_KEY);
      h.files.set(CONFIG, JSON.stringify({ activities: { ops: { low: { model: 'haiku', effort: 'medium' } } } }));
      h.model(model);
      const ops = jevResponse('low', LOW, 0, { ops: 0.81, code: 0.19 }, 'execute');
      answering(h, jevResponse('low', LOW, 0, { code: 0.9, ops: 0.1 }), ops, ops);
      await h.event('session.start', { cwd: '/fixture' });
      await turn(h, 't1', model, ['Edit']);
      await turn(h, 't2', model, ['Bash']);
      assert.equal(h.loop().decision.reason, 'activity-down');
      const turnId = 't3';
      await h.event('turn.start', { turnId, text: 'Next.' });
      h.messages(async () => [user('Next.')]);
      await drain(h.step({ ...step, turnId, model }));
      assert.equal(h.requests.at(-1).model, 'claude-haiku-5-5');
      h.messages(async () => [user('Next.'), assistant('changed code', ['Edit']), toolResult('ok')]);
      await drain(h.step({ ...step, turnId, model, index: 1, messageCount: 3 }));
      assert.equal(h.loop().decision.reason, 'activity-up');
      assert.equal(h.requests.at(-1).model, model);
      if (early) await h.event('classic.PostModelSwitch', { source: 'sdk' });
      await h.event('turn.complete', { turnId });
      if (!early) await h.event('classic.PostModelSwitch', { source: 'sdk' });
      assert.deepEqual(h.preferences.get('activity:metrics:v1:s1').afterDown, {
        moves: 1,
        escalated: 0,
        overridden: 0,
        interrupted: 0,
      });
      assert.equal(h.preferences.get('decisions:v1:s1').rows.at(-1).after, undefined);
    },
  ));

const reply = { turns: 1, requests: 1, inputTokens: 1100, outputTokens: 10 };

const MEDIUM = { micro: 0, low: 0.05, medium: 0.95, high: 0, uncertain: 0 };

const tick = () => new Promise((resolve) => setImmediate(resolve));

const bash = (id, command) => ({
  role: 'assistant',
  content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }],
});

const ran = (id, isError = false) => ({
  role: 'user',
  content: [{ type: 'tool_result', tool_use_id: id, is_error: isError }],
});

const reviewed = (h) => h.requests.map((r) => `${r.model}@${r.effort}`);

// Runs steps `from` up to `to` of one turn on `model`, letting background classifier reviews answer between steps.
async function longTurn(h, model, to, from = 0) {
  for (let index = from; index < to; index += 1) {
    await drain(h.step({ ...step, model, index, messageCount: 1 + 2 * index }));
    await tick();
  }
}

test('with no router.json, a fresh session asks the activity and runs its default route', async () => {
  for (const [model, answer, activity, expected] of [
    ['claude-haiku-5-5', jevResponse('low', LOW, 0, { code: 0.9, ops: 0.1 }), 'code', ['claude-sonnet-5-6', 'high']],
    [
      'claude-opus-5-6',
      jevResponse('medium', MEDIUM, 0, { ops: 0.9, code: 0.1 }, 'execute'),
      'ops',
      ['claude-haiku-5-5', 'high'],
    ],
    ['claude-haiku-5-5', jevResponse('low', LOW, 0, { explore: 0.9 }), 'explore', ['claude-haiku-5-5', 'high']],
  ]) {
    const h = harness(JEV_KEY);
    h.model(model);
    const bodies = answering(h, answer);
    await h.event('session.start', { cwd: '/fixture' });
    await turn(h, 't1', model, ['Edit']);
    assert.ok(bodies[0].questions.activity, activity);
    assert.deepEqual([h.requests[0].model, h.requests[0].effort], expected, activity);
    assert.equal(h.loop().decision.activity, activity);
  }
});

test('a turn routed as ops moves up once its own tool calls edit code, and stays up', async () => {
  const model = 'claude-sonnet-5-6';
  const h = harness(JEV_KEY);
  h.model(model);
  answering(h, jevResponse('medium', MEDIUM, 0, { ops: 0.9, code: 0.1 }, 'execute'));
  await start(h);
  await drain(h.step({ ...step, model }));
  h.messages(async () => [user('Run the worker brief.'), assistant('running', ['Bash']), toolResult('ok')]);
  await drain(h.step({ ...step, model, index: 1, messageCount: 3 }));
  h.messages(async () => [
    user('Run the worker brief.'),
    assistant('running', ['Bash']),
    toolResult('ok'),
    assistant('fixing', ['Edit']),
    toolResult('ok'),
  ]);
  await drain(h.step({ ...step, model, index: 2, messageCount: 5 }));
  await drain(h.step({ ...step, model, index: 3, messageCount: 7 }));
  assert.deepEqual(
    h.requests.map((r) => `${r.model}@${r.effort}`),
    ['claude-haiku-5-5@high', 'claude-haiku-5-5@high', 'claude-opus-5-6@medium', 'claude-opus-5-6@medium'],
  );
  assert.deepEqual([h.loop().decision.reason, h.loop().lastActivity], ['activity-up', 'code']);
  assert.equal(h.toasts.length, 1);
  assert.match(h.toasts[0], /^Model changed: Haiku 5\.5 · high → Opus 5\.6 · medium · ↑ code/);
  assert.equal(h.view().lastSwitch.activity, 'code');
  await h.event('turn.complete', { turnId: step.turnId });
  const { text } = await h.event('command.run', { command: 'router', args: 'decisions' });
  const observed = text.split('\n').find((line) => /\bobserved\b/.test(line));
  assert.match(observed, /-> medium code claude-opus-5-6@medium/);
  assert.doesNotMatch(observed, /\basked\b/);
});

test('inside a turn the classifier is asked again in the background and a clear harder answer moves up', async () => {
  const model = 'claude-haiku-5-5';
  const h = harness(JEV_KEY);
  h.model(model);
  const bodies = answering(h, jevResponse('low', LOW), jevResponse('high', { high: 0.97, uncertain: 0.03 }));
  await start(h);
  await longTurn(h, model, 7);
  assert.equal(bodies.length, 2);
  assert.deepEqual(reviewed(h).slice(4), ['claude-haiku-5-5@high', 'claude-opus-5-6@xhigh', 'claude-opus-5-6@xhigh']);
  assert.equal(h.loop().decision.reason, 'jump');
  assert.equal(h.toasts.length, 1);
  assert.equal(h.view().lastSwitch.to.model, 'claude-opus-5-6');
});

test('inside a turn a cheaper answer moves down only after the dwell and a passed verification', async () => {
  for (const [name, result, expected] of [
    ['tests passed', ran('v'), 'claude-haiku-5-5@high'],
    ['tests failed', ran('v', true), 'claude-opus-5-6@medium'],
    ['nothing verified', null, 'claude-opus-5-6@medium'],
  ]) {
    const model = 'claude-opus-5-6';
    const h = harness(JEV_KEY);
    h.model(model);
    answering(h, jevResponse('medium', MEDIUM), jevResponse('low', { low: 0.99, uncertain: 0.01 }));
    h.messages(async () => [user('Fix it.')]);
    await start(h);
    await longTurn(h, model, 1);
    h.messages(async () => [user('Fix it.'), bash('v', 'npm test'), ...(result ? [result] : [])]);
    await longTurn(h, model, 12, 1);
    assert.equal(reviewed(h).at(-1), expected, name);
    if (!result || result.content[0].is_error) assert.equal(h.loop().decision.reason, 'downgrade-held', name);
  }
});

test('a review answer is decided on the checkpoint at the step it applies to, not the one it was asked at', async () => {
  const model = 'claude-opus-5-6';
  const h = harness(JEV_KEY);
  h.model(model);
  answering(h, jevResponse('medium', MEDIUM), jevResponse('low', { low: 0.99, uncertain: 0.01 }));
  h.messages(async () => [user('Fix it.')]);
  await start(h);
  await longTurn(h, model, 1);
  h.messages(async () => [user('Fix it.'), bash('v', 'npm test'), ran('v')]);
  await longTurn(h, model, 10, 1);
  h.messages(async () => [user('Fix it.'), bash('v', 'npm test'), ran('v'), bash('w', 'npm test'), ran('w', true)]);
  await longTurn(h, model, 11, 10);
  assert.deepEqual([reviewed(h).at(-1), h.loop().decision.reason], ['claude-opus-5-6@medium', 'downgrade-held']);
});

test('an accepted cheaper activity is not undone by edits the review already saw', async () => {
  const model = 'claude-opus-5-6';
  const h = harness(JEV_KEY);
  h.model(model);
  answering(h, jevResponse('medium', MEDIUM, 0, { ops: 0.97, code: 0.03 }, 'execute'));
  const history = [user('Run the brief.')];
  h.messages(async () => history);
  await start(h);
  await longTurn(h, model, 1);
  history.push(assistant('fixing', ['Edit']), toolResult('ok'));
  await longTurn(h, model, 2, 1);
  assert.equal(h.loop().decision.model, 'claude-opus-5-6');
  history.push(bash('v', 'npm test'), ran('v'));
  await longTurn(h, model, 14, 2);
  const routes = reviewed(h);
  assert.equal(routes.at(-1), 'claude-haiku-5-5@high');
  assert.equal(routes.lastIndexOf('claude-opus-5-6@medium') + 1, routes.indexOf('claude-haiku-5-5@high', 1));
});

test('a transcript that cannot be read inside a turn keeps the running route', async () => {
  const model = 'claude-haiku-5-5';
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ policy: { reviewEveryRequests: 1 } }));
  h.model(model);
  answering(
    h,
    jevResponse('medium', MEDIUM, 0, { ops: 0.9, code: 0.1 }, 'execute'),
    jevResponse('high', { high: 0.97, uncertain: 0.03 }),
  );
  h.messages(async () => [user('Run the brief.'), assistant('running', ['Bash']), toolResult('ok')]);
  await start(h);
  await longTurn(h, model, 2);
  h.messages(async () => {
    throw new Error('transcript unavailable');
  });
  await longTurn(h, model, 4, 2);
  assert.deepEqual(reviewed(h), Array(4).fill('claude-haiku-5-5@high'));
});

test('a step does not wait for the classifier review it starts', { timeout: 5_000 }, async () => {
  const model = 'claude-haiku-5-5';
  const h = harness(JEV_KEY);
  h.model(model);
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  let calls = 0;
  h.http(async () => {
    calls += 1;
    const answer = calls === 1 ? jevResponse('low', LOW) : jevResponse('high', { high: 0.97, uncertain: 0.03 });
    if (calls > 1) await held;
    return { ok: true, status: 200, text: JSON.stringify(answer), headers: {} };
  });
  await start(h);
  await longTurn(h, model, 7);
  assert.equal(calls, 2);
  assert.deepEqual(reviewed(h), Array(7).fill('claude-haiku-5-5@high'));
  release();
  await tick();
  await longTurn(h, model, 8, 7);
  assert.equal(reviewed(h).at(-1), 'claude-opus-5-6@xhigh');
});

test('with activity routing on, an ops turn moves from Sonnet to Haiku inside its tier and records it', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ activityRouting: 'on' }));
  h.model('claude-sonnet-5-6');
  answering(
    h,
    jevResponse('low', LOW, 0, { code: 0.9, ops: 0.1 }),
    jevResponse('low', LOW, 0, { ops: 0.81, code: 0.19 }, 'execute'),
  );
  await h.event('session.start', { cwd: '/fixture' });
  await turn(h, 't1', 'claude-sonnet-5-6', ['Edit']);
  assert.equal(h.view().mode, 'auto');
  assert.deepEqual([h.requests[0].model, h.requests[0].effort], ['claude-sonnet-5-6', 'high']);
  let line = (await band(h)).line;
  assert.match(line, /^▂▄▆█ Sonnet 5\.6 · high {3}code {3}= fits/);
  assert.match(line, /ctx [▰▱]+ \d+% {3}cache \d+% last/);
  await turn(h, 't2', 'claude-sonnet-5-6', ['Bash']);
  assert.deepEqual([h.requests[1].model, h.requests[1].effort], ['claude-haiku-5-5', 'high']);
  assert.deepEqual([h.loop().decision.reason, h.loop().lastActivity], ['activity-down', 'ops']);
  assert.equal(h.toasts.length, 1);
  assert.match(h.toasts[0], /^Model changed: Sonnet 5\.6 · high → Haiku 5\.5 · high · ↓ ops/);
  line = (await band(h)).line;
  assert.match(line, /^▂▄▆█ Haiku 5\.5 · high {3}ops \/ execute {3}↓ ops /);
  const { at, ...moved } = h.view().lastSwitch;
  assert.ok(Number.isFinite(at));
  assert.deepEqual(moved, {
    from: { tier: 'low', model: 'claude-sonnet-5-6', effort: 'high' },
    to: { tier: 'low', model: 'claude-haiku-5-5', effort: 'high' },
    activity: 'ops',
  });
  assert.ok(texts(await h.render()).includes(' 81%'), 'Now shows the activity answer it weighed');
  const { byActivity, ...counts } = h.view().activityStats;
  assert.deepEqual(
    Object.fromEntries(Object.entries(byActivity).map(([name, { routedUsd, ...rest }]) => [name, rest])),
    {
      code: { ...reply, pricedRequests: 1, routes: { 'claude-sonnet-5-6@high': 1 } },
      ops: { ...reply, pricedRequests: 1, routes: { 'claude-haiku-5-5@high': 1 } },
    },
  );
  // Each activity's cost is its replies' share of the routed total, and the usage record names the activity.
  assert.ok(byActivity.ops.routedUsd > 0 && byActivity.code.routedUsd > byActivity.ops.routedUsd);
  assert.ok(Math.abs(byActivity.code.routedUsd + byActivity.ops.routedUsd - sessionOf(h).routedUsd) < 1e-12);
  assert.deepEqual(Object.keys(sessionOf(h).cells), [
    'balanced|code|low|claude-sonnet-5-6@high',
    'balanced|ops|low|claude-haiku-5-5@high',
  ]);
  assert.deepEqual(counts, {
    switches: { tier: 0, activity: 1 },
    lateral: { taken: 1, refused: 0 },
    agreement: { matched: 2, total: 2 },
  });
  assert.deepEqual(savedCounts(h.preferences), {
    version: 1,
    confusion: { code: { code: 1 }, ops: { ops: 1 } },
    runs: { code: [1, 0, 0, 0, 0] },
    lateral: { taken: 1, refused: 0 },
  });
  await h.event('session.end', { reason: 'clear' });
  h.clear('s2');
  await h.event('session.start', { cwd: '/fixture' });
  await turn(h, 't3', 'claude-sonnet-5-6', ['Bash']);
  assert.deepEqual(h.view().strip.cells, [{ low: 1 }], 'a new session starts its own strip');
  assert.equal(h.view().lastSwitch, null);
});

// Routing goes off and on again around the turn that moved down: mid-turn, before it finishes, or while it is recorded.
const off = (h) => h.event('command.run', { command: 'router', args: 'off' });
const on = (h) => h.event('command.run', { command: 'router', args: 'on' });
const completeT2 = async (h) => {
  h.messages(async () => [user('Next.'), assistant('done', ['Bash'])]);
  await h.event('turn.complete', { turnId: 't2' });
};

test('turning routing off and on around a cheaper move does not keep its watch', () =>
  eachRow(
    [
      [
        'off for the whole next turn',
        async (h) => {
          await completeT2(h);
          await off(h);
          await turn(h, 't3', 'claude-sonnet-5-6', ['Bash']);
          assert.equal(h.requests.at(-1).model, 'claude-sonnet-5-6');
          await on(h);
        },
      ],
      [
        'off and on before the turn finishes',
        async (h) => {
          await off(h);
          await on(h);
          await completeT2(h);
        },
      ],
      [
        'off and on while the finished turn is recorded',
        async (h) => {
          const id = h.$.session.id;
          let reads = null;
          h.$.session.id = async () => {
            const sessionId = await id();
            // The second read after the messages is the record's last: routing goes off and on while it is pending.
            if (reads !== null && ++reads === 2) {
              reads = null;
              await off(h);
              await on(h);
            }
            return sessionId;
          };
          h.messages(async () => {
            reads = 0;
            return [user('Next.'), assistant('done', ['Bash'])];
          });
          await h.event('turn.complete', { turnId: 't2' });
          h.$.session.id = id;
        },
      ],
    ],
    ([name]) => name,
    async ([, interfere]) => {
      const h = harness(JEV_KEY);
      h.files.set(
        CONFIG,
        JSON.stringify({ activityRouting: 'on', activities: { ops: { low: { model: 'haiku', effort: 'medium' } } } }),
      );
      h.model('claude-sonnet-5-6');
      answering(
        h,
        jevResponse('low', LOW, 0, { code: 0.9, ops: 0.1 }),
        jevResponse('low', LOW, 0, { ops: 0.81, code: 0.19 }, 'execute'),
      );
      await h.event('session.start', { cwd: '/fixture' });
      await turn(h, 't1', 'claude-sonnet-5-6', ['Edit']);
      await h.event('turn.start', { turnId: 't2', text: 'Next.' });
      h.messages(async () => [user('Next.')]);
      await drain(h.step({ ...step, turnId: 't2', model: 'claude-sonnet-5-6' }));
      assert.equal(h.loop().decision.reason, 'activity-down');
      await interfere(h);
      const failing = [
        user('Fix the test.'),
        assistant('running', ['Bash']),
        toolResult('Exit code 1\nerror: test_login failed', { isError: true }),
        assistant('editing', ['Edit']),
        toolResult('ok'),
        assistant('running again', ['Bash']),
        toolResult('Exit code 1\nerror: test_login failed', { isError: true }),
        user('Next.'),
      ];
      await h.event('turn.start', { turnId: 't4', text: 'Next.' });
      h.messages(async () => failing);
      await drain(h.step({ ...step, turnId: 't4', model: 'claude-sonnet-5-6' }));
      assert.equal(h.loop().decision.escalated, true);
      h.messages(async () => [...failing, assistant('done', ['Bash'])]);
      await h.event('turn.complete', { turnId: 't4' });
      assert.equal(h.view().activityMetrics.afterDown.escalated, 0);
    },
  ));

test('a review still in flight when its turn ends does not keep the next turn from being classified', async () => {
  const model = 'claude-haiku-5-5';
  const h = harness(JEV_KEY);
  h.model(model);
  let calls = 0;
  h.http(async () => {
    calls += 1;
    if (calls === 2) await new Promise(() => {});
    const answer = calls === 1 ? jevResponse('low', LOW) : jevResponse('high', { high: 0.97, uncertain: 0.03 });
    return { ok: true, status: 200, text: JSON.stringify(answer), headers: {} };
  });
  await start(h);
  await longTurn(h, model, 7);
  assert.equal(calls, 2);
  await h.event('turn.complete', { turnId: 't1' });
  await h.event('turn.start', { turnId: 't2', text: 'Next.' });
  await drain(h.step({ ...step, turnId: 't2', model }));
  assert.equal(calls, 3);
  assert.equal(h.view().error, null);
  assert.equal(h.loop().decision.tier, 'high');
});

test('a same-turn legacy reload ignores older edits', () =>
  eachRow(
    [false, true],
    (hasPrompt) => `same-turn legacy reload ignores older edits (prompt=${hasPrompt})`,
    async (hasPrompt) => {
      const h = harness(JEV_KEY);
      h.model('claude-sonnet-5-6');
      h.files.set(CONFIG, JSON.stringify({ activityRouting: 'on', policy: { reviewEveryRequests: 0 } }));
      answering(h, jevResponse('medium', { medium: 1 }, 0, { ops: 1 }, 'execute'));
      await start(h);
      await drain(h.step({ ...step, model: 'claude-sonnet-5-6' }));
      const state = new Map(structuredClone([...h.state]));
      const saved = state.get('loops:main').value;
      delete saved.historyCursor;
      saved.observedFrom = 0;
      const reload = harness(JEV_KEY, h.preferences, state);
      for (const [path, content] of h.files) reload.files.set(path, content);
      reload.model('claude-sonnet-5-6');
      reload.messages(async () => [
        ...(hasPrompt ? [user('Earlier')] : []),
        assistant('edit', ['Edit']),
        toolResult('ok'),
        ...(hasPrompt ? [user('Read only')] : []),
      ]);
      await drain(reload.step({ ...step, model: 'claude-sonnet-5-6', index: 1, messageCount: 4 }));
      assert.equal(reload.loop().decision.activity, 'ops');
    },
  ));

test('an unanswered route switch cannot reuse the prior passing checkpoint in Shadow replay', async () => {
  const h = shadowHarness({
    activityRouting: 'off',
    policy: { reviewEveryRequests: 0, minDwellRequests: 0, downgradeVotes: 1 },
  });
  await h.event('session.start', { cwd: '/fixture' });

  answering(h, jevResponse('low', { low: 1 }));
  h.messages(async () => [user('Synthetic task')]);
  await h.event('turn.start', { turnId: 't1', text: 'Synthetic task' });
  await drain(h.step({ ...step, turnId: 't1' }));
  await h.event('turn.complete', { turnId: 't1' });
  assert.equal(h.loop().switchedAt.historyCursor, 1);

  answering(h, jevResponse('high', { high: 1 }));
  const checked = [
    user('Synthetic task'),
    { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'npm test' } }] },
    toolResult('passed'),
    user('Continue the same task'),
  ];
  h.messages(async () => checked);
  await h.event('turn.start', { turnId: 't2', text: 'Continue the same task' });
  const controller = new AbortController();
  const interrupted = h.step({ ...step, turnId: 't2' }, {}, controller.signal);
  await interrupted.next();
  controller.abort();
  await drain(interrupted);
  await h.event('turn.complete', { turnId: 't2' });

  answering(h, jevResponse('low', { low: 1 }, 1));
  h.messages(async () => [...checked, user('Continue once more')]);
  await h.event('turn.start', { turnId: 't3', text: 'Continue once more' });
  await drain(h.step({ ...step, turnId: 't3' }));
  assert.equal(h.loop().decision.reason, 'downgrade-held');
  await h.event('turn.complete', { turnId: 't3' });
  const trace = traceOf(h);
  const switchOp = trace.events
    .flatMap((event) => event.operations ?? [])
    .filter((op) => op.kind === 'choose')
    .at(-1);
  assert.ok(switchOp);
  assert.equal(switchOp.replacedHistory, undefined);
  assert.equal(usableTrace(trace), true);
  const replay = evaluateReplay([{ version: 1, sessions: { [`${TRACE_PREFIX}s1`]: trace } }]);
  assert.deepEqual(replay.fidelity.mismatches, []);
  const auto = replayAuto(trace, replayTable(trace).rows);
  assert.equal(auto.at(-1).pair.model, auto[1].pair.model);
  assert.equal(auto.at(-1).reason, 'downgrade-held');
});
