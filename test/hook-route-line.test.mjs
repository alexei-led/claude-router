import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { MIN_CLAUDE_CODE } from '../lib/config.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, step, texts } from './harness.mjs';
import { jevResponse } from './helpers.mjs';

const LOW = jevResponse('low', { micro: 0, low: 0.9, medium: 0.1, high: 0, uncertain: 0 });
const HIGH = jevResponse('high', { micro: 0, low: 0, medium: 0.1, high: 0.9, uncertain: 0 });

async function started(file) {
  const h = harness(JEV_KEY);
  if (file) h.files.set('/fixture/team/router.json', JSON.stringify(file));
  answering(h, LOW);
  await h.event('session.start', { cwd: '/fixture' });
  return h;
}

// One routed turn that runs to its end.
async function turn(h, turnId, { answer, complete = {} } = {}) {
  if (answer) answering(h, answer);
  await h.event('turn.start', { turnId, text: 'One edit.' });
  await drain(h.step({ ...step, turnId }));
  await h.event('turn.complete', { turnId, isAborted: false, ...complete });
}

const line = async (h, id, props = {}) =>
  h.component('Placed', { id, plugin: 'router', ...props }, { next: async () => 'next' });

test('a routed turn places one row under its own id and the row draws the route', async () => {
  const h = await started();
  await turn(h, 't1');
  assert.deepEqual(h.places, [{ id: 'rl-t1' }]);
  assert.match(texts(await line(h, 'rl-t1')).join(''), /Haiku 5\.5/);
  assert.equal(h.state.get('lines:rl-t1').value.model, 'claude-haiku-5-5');
});

test('by default a row shows only when the route moved', async () => {
  const h = await started();
  await turn(h, 't1');
  await turn(h, 't2');
  assert.deepEqual(h.places, [{ id: 'rl-t1' }]);
  await turn(h, 't3', { answer: HIGH });
  assert.deepEqual(h.places, [{ id: 'rl-t1' }, { id: 'rl-t3' }]);
  const moved = h.state.get('lines:rl-t3').value;
  assert.notEqual(moved.model, h.state.get('lines:rl-t1').value.model);
  // A new session's first row shows even on the last session's route.
  await h.event('session.start', { cwd: '/fixture' });
  await turn(h, 't4', { answer: HIGH });
  assert.deepEqual(h.places.at(-1), { id: 'rl-t4' });
});

test('/router line sets the density and keeps it for later sessions', async () => {
  const h = await started();
  const run = (args) => h.event('command.run', { command: 'router', args });
  assert.match((await run('line all')).text, /every turn/);
  assert.equal(h.preferences.get('route:line'), 'all');
  await turn(h, 't1');
  await turn(h, 't2');
  assert.deepEqual(h.places, [{ id: 'rl-t1' }, { id: 'rl-t2' }]);
  await run('line off');
  await turn(h, 't3', { answer: HIGH });
  assert.equal(h.places.length, 2);
  assert.match((await run('line sideways')).text, /Choose line off, moves, all/);
  assert.equal(h.preferences.get('route:line'), 'off');
  await run('line moves');
  assert.equal(h.preferences.get('route:line'), 'moves');
});

test('an interrupted turn, a subagent’s turn and a turn with routing off place nothing', async () => {
  const h = await started();
  await h.event('turn.start', { turnId: 'ta', text: 'One edit.' });
  await drain(h.step({ ...step, turnId: 'ta' }));
  await h.event('turn.complete', { turnId: 'ta', isAborted: true });
  await h.spawn(
    {
      tool_use_id: 'toolu_1',
      prompt: 'Find it.',
      subagentType: 'Explore',
      provider: { plugin: 'engine', tier: 'core' },
      parentModel: 'claude-opus-5-6',
      fork: false,
    },
    { model: 'claude-haiku-5-5', agentId: 'a1' },
  );
  await drain(h.step({ ...step, turnId: 'a1-t', agentId: 'a1' }));
  await h.event('turn.complete', { turnId: 'a1-t', agentId: 'a1', isAborted: false });
  await h.event('command.run', { command: 'router', args: 'off' });
  await turn(h, 'tm');
  assert.deepEqual(h.places, []);
  assert.equal(h.state.has('lines:rl-ta'), false);
});

test('a row another plugin placed, or one with no record, is left to the next hook', async () => {
  const h = await started();
  await turn(h, 't1');
  assert.equal(await line(h, 'rl-t1', { plugin: 'other' }), 'next');
  assert.equal(await line(h, 'rl-missing'), 'next');
});

test('a row in a narrow window drops its reason and keeps its route, and a tighter one is cut with an ellipsis', async () => {
  const h = await started();
  await turn(h, 't1');
  const drawn = async (columns) =>
    texts(await h.component('Placed', { id: 'rl-t1', plugin: 'router' }, { viewport: { columns, rows: 30 } })).join('');
  assert.match(await drawn(100), /Haiku 5\.5 · high.*fits/);
  const narrow = await drawn(30);
  assert.match(narrow, /Haiku 5\.5 · high/);
  assert.doesNotMatch(narrow, /fits/);
  assert.match(await drawn(20), /…$/);
});

const REPL = { cwd: '/fixture', surface: 'terminal', isInteractive: true };
const DAY = 24 * 60 * 60 * 1000;

const CAUSES = {
  'an old Claude Code': (h) => h.version('0.0.0'),
  'v0.8 gateway settings': (h) => h.env.set('ANTHROPIC_BASE_URL', 'http://127.0.0.1:43170'),
  'a router.json that does not load': (h) => h.files.set(CONFIG, '{'),
};

test('a session that starts with routing unavailable toasts why, once', async () => {
  const wording = {
    'an old Claude Code': /requires Claude Code \d+\.\d+\.\d+ or newer/,
    'v0.8 gateway settings': /v0\.8 gateway settings remain/,
    'a router.json that does not load': /invalid router configuration/,
  };
  for (const [cause, apply] of Object.entries(CAUSES)) {
    const h = harness(JEV_KEY);
    apply(h);
    await h.event('session.start', REPL);
    assert.equal(h.toasts.length, 1, cause);
    assert.match(h.toasts[0], wording[cause]);
    assert.match(h.toasts[0], /Claude’s model is kept/);
  }
});

test('the same cause toasts again only after a day, each cause on its own clock', async () => {
  mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  try {
    const h = harness(JEV_KEY);
    CAUSES['an old Claude Code'](h);
    await h.event('session.start', REPL);
    await h.event('session.start', REPL);
    assert.equal(h.toasts.length, 1);
    mock.timers.setTime(1_000_000 + DAY - 1);
    await h.event('session.start', REPL);
    assert.equal(h.toasts.length, 1);
    mock.timers.setTime(1_000_000 + DAY);
    await h.event('session.start', REPL);
    assert.equal(h.toasts.length, 2);
    h.version(MIN_CLAUDE_CODE);
    CAUSES['v0.8 gateway settings'](h);
    await h.event('session.start', REPL);
    assert.equal(h.toasts.length, 3);
  } finally {
    mock.timers.reset();
  }
});

test('a headless run or a session with no surface says nothing', async () => {
  for (const start of [{ ...REPL, isInteractive: false }, { ...REPL, surface: null }, { cwd: '/fixture' }]) {
    const h = harness(JEV_KEY);
    CAUSES['an old Claude Code'](h);
    await h.event('session.start', start);
    assert.deepEqual(h.toasts, [], JSON.stringify(start));
    assert.equal(h.view().phase, 'unavailable');
  }
});

test('a session where routing runs says nothing', async () => {
  const h = harness(JEV_KEY);
  await h.event('session.start', REPL);
  assert.deepEqual(h.toasts, []);
  await h.event('session.attach', ATTACH);
  assert.deepEqual(h.toasts, []);
});

const ATTACH = { surface: 'desktop', clientId: 'c1' };

test('a surface that attaches after session.start gets the toast once, even after the terminal showed it', async () => {
  const h = harness(JEV_KEY);
  CAUSES['an old Claude Code'](h);
  await h.event('session.start', REPL);
  assert.equal(h.toasts.length, 1);
  await h.event('session.attach', ATTACH);
  assert.equal(h.toasts.length, 2);
  await h.event('session.attach', ATTACH);
  await h.event('session.attach', { surface: 'terminal', clientId: 'c2' });
  assert.equal(h.toasts.length, 2);
});

test('a surface that attaches to a session with no surface at start gets the toast, once a day', async () => {
  const h = harness(JEV_KEY);
  CAUSES['an old Claude Code'](h);
  await h.event('session.start', { cwd: '/fixture', isInteractive: true });
  assert.deepEqual(h.toasts, []);
  await h.event('session.attach', ATTACH);
  assert.equal(h.toasts.length, 1);
  await h.event('session.start', { cwd: '/fixture', isInteractive: true });
  await h.event('session.attach', ATTACH);
  assert.equal(h.toasts.length, 1);
});

test('a store that fails keeps the session starting', async () => {
  const h = harness(JEV_KEY);
  CAUSES['an old Claude Code'](h);
  h.$.store.get = async () => {
    throw new Error('store down');
  };
  await h.event('session.start', REPL);
  assert.deepEqual(h.toasts, []);
});
