import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { band, CONFIG, controls, drain, harness, screen, start, step, texts } from './harness.mjs';

test('the band shows the tier meter, route, reason and context after a routed reply', async () => {
  const h = harness();
  await start(h);
  await h.event('command.run', { command: 'router', args: 'pin high' });
  await drain(h.step(step));
  const { line, controls: buttons } = await band(h);
  assert.match(line, /^▂▄▆█ Opus 5\.6 · xhigh {3}⏵ pinned/);
  assert.match(line, /ctx [▰▱]+ \d+% {3}cache \d+% last/);
  assert.ok(buttons.some((node) => node.key === 'details'));
  assert.doesNotMatch(line, /Jev Router/);
});

test('the band names the profile only when it is not ~/.claude/router.json', async () => {
  const plain = harness();
  plain.env.delete('CLAUDE_CONFIG_DIR');
  await start(plain);
  assert.match((await band(plain)).line, /ready\s+balanced/);
  const proxy = harness();
  proxy.env.set('CLAUDE_ROUTER_PROVIDER', 'model-proxy');
  proxy.files.set(
    '/fixture/team/model-proxy-router.json',
    readFileSync(new URL('./fixtures/model-proxy-router.json', import.meta.url), 'utf8'),
  );
  proxy.model('deepseek-flash[1m]');
  await start(proxy);
  const { line } = await band(proxy);
  assert.match(line, /ready\s+team · model-proxy\s/);
});

test('a narrow band drops context and reason before the route', async () => {
  const h = harness();
  await start(h);
  await h.event('command.run', { command: 'router', args: 'pin high' });
  await drain(h.step(step));
  const { line } = await band(h, { bodyColumns: 30 });
  assert.match(line, /^▂▄▆█ Opus 5\.6 · xhigh/);
  assert.doesNotMatch(line, /ctx|pinned/);
});

test('the band yields to a survey and says how a subagent got its model', async () => {
  const h = harness();
  await start(h);
  assert.equal((await band(h, { hasSurvey: true })).tree.component, 'AbovePrompt');
  assert.match((await band(h, { view: { agentId: 'a1' } })).line, /^ *agent · model chosen at spawn/);
  const off = harness();
  off.files.set(CONFIG, JSON.stringify({ subagentRouting: 'off' }));
  await start(off);
  assert.match(
    (await band(off, { view: { agentId: 'a1' } })).line,
    /^ *agent · keeps its own model \(subagent routing off\)/,
  );
});

test('in a subagent’s transcript the band names its model and who picked it', async () => {
  const h = harness();
  await start(h);
  const spawn = (extra) => ({
    tool_use_id: 'toolu_1',
    prompt: 'Find where the cache key is built.',
    subagentType: 'Explore',
    provider: { plugin: 'engine', tier: 'core' },
    parentModel: 'claude-opus-5-6',
    fork: false,
    ...extra,
  });
  await h.spawn(spawn(), { model: 'claude-haiku-5-5', agentId: 'a1' });
  await h.spawn(spawn({ workflow: { runId: 'wf_1', agentIndex: 1 }, model: 'opus' }), {
    model: 'claude-opus-5-6',
    agentId: 'w1',
  });
  const routed = (columns) => band(h, { view: { agentId: 'a1' }, bodyColumns: columns });
  assert.equal((await routed(120)).line.trim(), 'agent ■ Haiku 5.5  ↓ from Opus 5.6 (Claude Code’s pick)');
  assert.equal((await routed(30)).line.trim(), 'agent ■ Haiku 5.5');
  assert.equal(
    (await band(h, { view: { agentId: 'w1' } })).line.trim(),
    'agent □ Opus 5.6  = Claude Code’s pick: the workflow sets it',
  );
});

test('the band offers Routing on in Manual mode and a key button without a key', async () => {
  const h = harness();
  await start(h);
  await drain(h.step(step));
  let view = await band(h);
  assert.match(view.line, /^⚠ Jev: no API key .*▂▄▆█ Haiku 5\.5 · high {3}= no advice/);
  await view.controls.find((node) => node.key === 'band-key').onPress();
  assert.equal(h.commandCalls(), 1);
  await h.event('command.run', { command: 'router', args: 'off' });
  view = await band(h);
  assert.match(view.line, /^○ Haiku 5\.5 · medium +routing off/);
  await view.controls.find((node) => node.key === 'band-auto').onPress();
  assert.equal(h.view().mode, 'auto');
});

test('the band hover row pins, unpins and switches to two rows', async () => {
  const preferences = new Map();
  const h = harness({}, preferences);
  await start(h);
  await (await band(h)).controls.find((node) => node.key === 'band-pin-medium').onPress();
  assert.equal(h.view().pendingPin, 'medium');
  assert.match(h.toasts.at(-1), /medium pinned/);
  await (await band(h)).controls.find((node) => node.key === 'band-unpin').onPress();
  assert.equal(h.view().pendingPin, null);
  const detail = (await band(h)).controls.find((node) => node.key === 'band-detail');
  await detail.onPress();
  assert.equal(preferences.get('band:detail'), true);
  await detail.onPress();
  assert.equal(preferences.get('band:detail'), false, 'a second press on the same drawing toggles back');
  // The pane's setting is the same toggle.
  await controls(await h.render())
    .find((node) => node.key === 'band-detail-toggle')
    .onPress();
  assert.equal(preferences.get('band:detail'), true);
  await h.event('command.run', { command: 'router', args: 'pin low' });
  await drain(h.step(step));
  assert.match((await band(h)).line, /session ≈\$0\.00 API estimate {3}\$0\.00 vs Haiku 5\.5 {3}1 reply so far/);
});

test('a route change raises one toast with the old and new model; a pin does not', async () => {
  const h = harness();
  await start(h);
  await h.event('command.run', { command: 'router', args: 'pin high' });
  await drain(h.step(step));
  assert.equal(h.toasts.length, 0);
  await h.event('turn.start', { turnId: 't2', text: 'Next.' });
  await drain(h.step({ ...step, turnId: 't2' }));
  assert.equal(h.toasts.length, 1);
  assert.match(h.toasts[0], /^Model changed: Opus 5\.6 · xhigh → Haiku 5\.5 · high · /);
});

test('the spinner says Choosing model only while the classifier runs', async () => {
  const h = harness({ typesafe_api_key: 'synthetic-key' });
  let calls = 0;
  h.http(() => {
    calls += 1;
    return new Promise(() => {});
  });
  await start(h);
  const spinner = { word: 'Baking', message: null, suffix: '…', mode: 'requesting' };
  assert.equal((await h.component('Spinner', spinner)).props.message, null);
  void drain(h.step(step));
  for (let i = 0; i < 100 && !calls; i += 1) await Promise.resolve();
  assert.equal((await h.component('Spinner', spinner)).props.message, 'Choosing model');
  assert.equal(
    (await h.component('Spinner', { ...spinner, message: 'Waiting for permission' })).props.message,
    'Waiting for permission',
  );
});

test('the footer labels routing off', async () => {
  const h = harness();
  await start(h);
  assert.deepEqual((await h.component('SessionMode', { modes: ['focus'] })).props.modes, ['focus']);
  await h.event('command.run', { command: 'router', args: 'off' });
  assert.deepEqual((await h.component('SessionMode', { modes: ['focus'] })).props.modes, ['focus', 'routing off']);
});

test('the band takes its narrow form from the terminal’s width, not from its own column', async () => {
  // The person's saved two rows.
  const h = harness({}, new Map([['band:detail', true]]));
  await start(h);
  await drain(h.step(step));
  const rows = async (terminal, bodyColumns) => {
    const tree = await h.component(
      'AbovePrompt',
      { hasSurvey: false, isWorking: false, maxRows: 8, bodyColumns, view: {} },
      { viewport: { columns: terminal, rows: 48 } },
    );
    return screen(tree.props.children[1]);
  };
  assert.equal((await rows(140, 135)).length, 2);
  assert.equal((await rows(45, 40)).length, 1);
  // A docked pane narrows the band's column on a wide terminal, which keeps the second row.
  assert.equal((await rows(140, 40)).length, 2);
});

test('a narrow band never exceeds its width: optional parts drop, then the route is cut', async () => {
  const h = harness();
  await start(h);
  await drain(h.step(step));
  const widthOf = (line) => [...line].length;
  for (const [columns, expected] of [
    [120, /⚠ Jev: no API key .*Haiku 5\.5 · high {3}= no advice/],
    [60, /⚠ Jev: no API key/],
    [30, /⚠ Jev: no API key/],
  ]) {
    const { tree } = await band(h, { bodyColumns: columns });
    const first = tree.props.children[1].props.children[0];
    // The row as drawn at rest: the hover controls over it are hidden.
    const row = {
      ...first,
      props: { ...first.props, children: first.props.children.filter((c) => c?.props.position !== 'absolute') },
    };
    const line = texts(row).join('');
    const buttons = controls(row)
      .map((node) => (node.plain ? node.label : `[ ${node.label} ]`))
      .join('');
    assert.match(line, expected, `at ${columns}`);
    assert.ok(widthOf(line) + widthOf(buttons) <= columns, `${columns}: ${line}${buttons}`);
  }
});

test('another mod’s row and the band stack with nothing between them on every surface', async () => {
  const h = harness();
  await start(h);
  const row = { type: 'Text', props: { children: 'other mod' } };
  for (const surface of [undefined, 'terminal', 'desktop', 'vscode', 'mobile']) {
    const tree = await h.component(
      'AbovePrompt',
      { hasSurvey: false, isWorking: false, maxRows: 4, bodyColumns: 120, view: {} },
      { next: async () => row, ...(surface ? { surface } : {}) },
    );
    assert.equal(tree.props.children.length, 2, `${surface}`);
    assert.equal(tree.props.children[0], row, `${surface}`);
    assert.equal(tree.props.children[1].props.key, 'router-band', `${surface}`);
  }
});

const spawnInput = (extra) => ({
  tool_use_id: 'toolu_1',
  prompt: 'Find where the cache key is built.',
  description: 'Locate cache key',
  subagentType: 'Explore',
  provider: { plugin: 'engine', tier: 'core' },
  parentModel: 'claude-opus-5-6',
  permissionMode: 'default',
  background: false,
  fork: false,
  ...extra,
});
const listed = (id, extra) => ({
  id,
  type: 'Explore',
  description: 'Locate cache key',
  status: 'running',
  ...extra,
});

// Spawns an agent the router routes to Haiku and Claude Code lists as running.
async function spawned(h, ...ids) {
  for (const id of ids) await h.spawn(spawnInput(), { model: 'claude-haiku-5-5', agentId: id });
  h.agents(ids.map((id) => listed(id)));
}

const press = async (h, key, props) => {
  const control = (await band(h, props)).controls.find((node) => node.key === key);
  assert.ok(control, `no control ${key}`);
  return control.onPress();
};

test('the band lists the running agents and a press opens one in the main view', async () => {
  const h = harness();
  await start(h);
  await spawned(h, 'a1', 'a2');
  const { line, controls } = await band(h);
  assert.match(line, /agents 2/);
  assert.deepEqual(
    controls.filter((node) => node.key?.startsWith('band-agent-')).map((node) => [node.key, node.label]),
    [
      ['band-agent-a1', '▸ ■ Haiku 5.5 Explore · Locate cache key ●'],
      ['band-agent-a2', '▸ ■ Haiku 5.5 Explore · Locate cache key ●'],
    ],
  );
  await press(h, 'band-agent-a2');
  assert.deepEqual(h.views, [{ agentId: 'a2' }]);
  assert.deepEqual(h.toasts, []);
  h.viewAnswer({ deny: 'the agent is not in the tasks list' });
  await press(h, 'band-agent-a2');
  assert.deepEqual(h.toasts, ['the agent is not in the tasks list']);
});

test('the rows follow the agents that run: the view holds their ids and a finished agent leaves', async () => {
  const h = harness();
  await start(h);
  assert.equal((await band(h)).line.includes('agents'), false);
  await spawned(h, 'a1', 'a2');
  assert.deepEqual(h.view().subagentIds, ['a1', 'a2']);
  await h.event('turn.complete', { turnId: 'a1-t', agentId: 'a1' });
  assert.deepEqual([h.view().subagentIds, h.view().subagentsRunning], [['a2'], 1]);
  h.agents([listed('a1', { status: 'completed' }), listed('a2')]);
  const { controls } = await band(h);
  assert.deepEqual(
    controls.filter((node) => node.key?.startsWith('band-agent-')).map((node) => node.key),
    ['band-agent-a2'],
  );
});

test('a teammate, an unlisted agent and an agent without a record get no row', async () => {
  const h = harness();
  await start(h);
  await spawned(h, 'a1', 'a2', 'a3');
  h.agents([
    listed('a1', { teammateId: 'dev@team' }),
    listed('a2'),
    listed('a4'),
    listed('a5', { status: 'completed' }),
  ]);
  const { controls } = await band(h);
  assert.deepEqual(
    controls.filter((node) => node.key?.startsWith('band-agent-')).map((node) => node.key),
    ['band-agent-a2'],
  );
});

test('three rows at most, then how many more', async () => {
  const h = harness();
  await start(h);
  await spawned(h, 'a1', 'a2', 'a3', 'a4', 'a5');
  const { line, controls } = await band(h);
  assert.equal(controls.filter((node) => node.key?.startsWith('band-agent-')).length, 3);
  assert.match(line, /agents 5.*\+2/);
});

test('an agent’s band has a way back to the main view and no rows of its own', async () => {
  const h = harness();
  await start(h);
  await spawned(h, 'a1', 'a2');
  const view = { agentId: 'a1' };
  const { controls } = await band(h, { view });
  assert.deepEqual(
    controls.map((node) => node.key),
    ['band-back'],
  );
  await controls[0].onPress();
  assert.deepEqual(h.views, [{}]);
});
