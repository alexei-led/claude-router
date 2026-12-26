import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyMetrics, METRICS_PREFIX, recordMetrics } from '../lib/activity-stats.mjs';
import { readDecisions } from '../lib/decisions.mjs';
import { replayTable } from '../lib/replay.mjs';
import { SAVINGS_RESET_KEY } from '../lib/savings.mjs';
import { SUBCOMMANDS } from '../lib/subcommands.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, projectPatch, step, traceOf } from './harness.mjs';
import { jevResponse, user } from './helpers.mjs';

async function started() {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({}));
  await h.event('session.start', { cwd: '/fixture' });
  return h;
}

// What typing `text` leaves at the cursor: the token before it and where that begins.
const typed = (text) => {
  const start = text.lastIndexOf(' ') + 1;
  return { text, cursor: text.length, token: text.slice(start), start };
};
const labels = async (h, text, engine) => (await h.autocomplete(typed(text), engine)).map((row) => row.label);

test('typeahead after /router offers the words that start with what is typed', async () => {
  const h = await started();
  const cases = [
    ['/router a', ['activities off', 'activities on']],
    ['/router e', ['engine table', 'engine shadow', 'engine auto', 'effort up', 'effort down', 'effort cancel']],
    ['/router p', ['pin micro', 'pin low', 'pin medium', 'pin high']],
    ['/router d', ['decisions [n]']],
    ['/router t', ['trace export']],
    ['/router h', ['holds']],
    ['/router r', ['report', 'release <model|account>']],
    ['/router release p', []],
    ['/router m', ['mode cost', 'mode balanced', 'mode quality', 'mode default']],
    ['/router mode', ['mode cost', 'mode balanced', 'mode quality', 'mode default']],
    ['/router  o', ['on', 'off']],
    ['/router O', ['on', 'off']],
    ['/router z', []],
    ['/router pin h', ['high']],
    ['/router pin m', ['micro', 'medium']],
    ['/router pin x', []],
    ['/router mode b', ['balanced']],
    ['/router activities o', ['off', 'on']],
    ['/router trace e', ['export']],
    ['/router decisions 5', []],
    ['/router pin high m', []],
    // Every other prompt is left alone.
    ['a', []],
    ['auto', []],
    ['please /router a', []],
    ['/routerx a', []],
    ['/model a', []],
    ['/router', []],
  ];
  for (const [text, expected] of cases) assert.deepEqual(await labels(h, text), expected, text);
});

test('typeahead rows follow the engine’s own and say what taking them writes', async () => {
  const h = await started();
  const engine = [{ text: '/router-help' }];
  const rows = await h.autocomplete(typed('/router mode q'), engine);
  assert.deepEqual(rows, [
    engine[0],
    { text: 'quality', label: 'quality', description: 'Stronger: one effort level more, else the tier above' },
  ]);
  assert.deepEqual(await h.autocomplete(typed('/router z'), engine), engine);
});

// Claude Code asks for rows only while a token is under the caret, so after `/router mode ` it asks nothing: a word
// that takes a value is offered with each value, a row that writes the whole command.
test('a word that takes a value is offered with each value and what it does, never as a word to finish', async () => {
  const h = await started();
  for (const sub of SUBCOMMANDS.filter((one) => one.values)) {
    const rows = await h.autocomplete(typed(`/router ${sub.name}`));
    assert.deepEqual(
      rows.map((row) => row.text),
      sub.values.map((value) => `${sub.name} ${value}`),
      sub.name,
    );
    for (const row of rows) assert.match(row.description ?? '', /\S/, row.text);
  }
});

test('every word and value in the table runs a command, not the pane', async () => {
  const h = await started();
  const run = (args) => h.event('command.run', { command: 'router', args });
  const pane = await run('');
  for (const sub of SUBCOMMANDS) {
    for (const value of sub.values ?? ['']) {
      const args = `${sub.name} ${value}`.trim();
      assert.equal(typeof (await run(args)).text, 'string', args);
    }
    if (sub.hint === '[n]') assert.equal(typeof (await run(`${sub.name} 3`)).text, 'string');
  }
  assert.match((await run('off')).text, /^Routing off:/);
  assert.match((await run('on')).text, /^Routing on\./);
  assert.match((await run('effort sideways')).text, /up.*down.*cancel/i);
  assert.deepEqual(pane, {});
  assert.deepEqual(await run('nonsense'), {});
});

test('/router engine writes the project engine and answers with the save', async () => {
  const h = await started();
  const answer = await h.event('command.run', { command: 'router', args: 'engine auto' });
  assert.match(answer.text, /Saved: routing engine table → auto\. Applies from the next turn in this project\./);
  assert.deepEqual(projectPatch(h), { routingEngine: 'auto-v2' });
  assert.equal(h.files.get(CONFIG), '{}');
});

test('/router decisions takes a whole number from 1 to 60, 20 when none is given', async () => {
  const h = await started();
  const run = async (args) => (await h.event('command.run', { command: 'router', args })).text;
  const choose = 'Choose decisions 1 to 60, or none for 20.';
  for (const n of ['0', '-3', '2.5', '1e1', '0x10', 'many']) assert.equal(await run(`decisions ${n}`), choose, n);
  for (const n of ['', ' 1', ' 60', ' 99']) assert.notEqual(await run(`decisions${n}`), choose, n);
});

const report = async (h) => (await h.event('command.run', { command: 'router', args: 'report' })).text;

async function start(h) {
  answering(h, jevResponse('high', { micro: 0, low: 0, medium: 0.05, high: 0.95, uncertain: 0 }));
  await h.event('session.start', { cwd: '/fixture' });
  const text = 'private-prompt';
  await h.event('turn.start', { turnId: 't1', text });
  h.messages(async () => [user(text)]);
}

test('report counts priced replies on completion, never from an attempted request or another session', async () => {
  const h = harness(JEV_KEY);
  await start(h);
  assert.match(await report(h), /Priced replies: 0.*unknown/);
  await drain(h.step({ ...step, turnId: 't1' }));
  const live = await report(h);
  assert.match(live, /Priced replies: 0.*unknown/);
  assert.match(live, /Pending priced replies: 1/);
  await h.event('turn.complete', { turnId: 't1' });
  const done = await report(h);
  assert.match(done, /Priced replies: 1.*\$0\.0*\d+/);
  assert.match(done, /Recent decisions: 1 of 1 replies priced/);
  assert.doesNotMatch(done, /Pending|private-prompt|savings|success/i);
  h.clear();
  await h.event('session.start', { cwd: '/fixture' });
  assert.match(await report(h), /Priced replies: 0.*unknown/);
});

test('report distinguishes unpriced replies and honors a reset from another session', async () => {
  const h = harness(JEV_KEY);
  await start(h);
  h.$.session.usage = async () => {
    throw new Error('private-error');
  };
  await drain(h.step({ ...step, turnId: 't1' }));
  await h.event('turn.complete', { turnId: 't1' });
  assert.match(await report(h), /Recent decisions: 0 of 1 replies priced/);
  h.preferences.set(SAVINGS_RESET_KEY, Date.now() + 1);
  const cleared = await report(h);
  assert.doesNotMatch(cleared, /of 1|private-error|\$/);
  assert.match(cleared, /Priced replies: 0.*unknown/);
});

test('report reads only session counters, never classifier names, error text or transcripts', async () => {
  const h = harness(JEV_KEY);
  h.preferences.set(
    `${METRICS_PREFIX}s1`,
    recordMetrics(emptyMetrics(), {
      now: Date.now(),
      moved: true,
      event: 'escalated',
      classifier: 'private-name',
      adviceMs: 30,
    }),
  );
  await h.event('session.start', { cwd: '/fixture' });
  const before = structuredClone(h.preferences);
  let reads = 0;
  h.$.session.messages = async () => {
    reads++;
    return [];
  };
  h.$.http.fetch = async () => {
    reads++;
    throw new Error('network');
  };
  const printed = await report(h);
  assert.match(printed, /Cheaper moves: 1.*1 escalated/);
  assert.doesNotMatch(printed, /private-name/);
  assert.deepEqual(h.preferences, before);
  assert.equal(reads, 0);
  h.$.store.get = async () => {
    throw new Error('private-error');
  };
  assert.equal(await report(h), 'Session report could not be read.');
});

const PATH = '/fixture/team/deepseek-router.json';
const MODEL = 'deepseek-flash[1m]';
const native = { ...step, model: MODEL, effort: 'low' };

async function run(engine, { rated = true, fixed = false } = {}) {
  const h = harness(JEV_KEY);
  h.env.set('CLAUDE_ROUTER_PROVIDER', 'deepseek');
  h.model(MODEL);
  h.files.set(
    PATH,
    JSON.stringify({
      routingEngine: engine,
      mode: 'quality',
      baselineTier: 'low',
      models: { flash: { capability: rated ? { low: 1, high: 2, max: 3 } : {} } },
      routes: { low: { model: 'flash', effort: 'low' } },
      policy: { reviewEveryRequests: 0 },
    }),
  );
  const calls = answering(h, jevResponse('low', { low: 1 }), jevResponse('high', { high: 1 }));
  await h.event('session.start', { cwd: '/fixture' });
  if (fixed) await h.event('command.run', { command: 'router', args: 'off' });
  await h.event('turn.start', { turnId: 't1', text: 'Synthetic task' });
  await drain(h.step(native));
  await h.event('turn.complete', { turnId: 't1' });
  return { h, calls };
}

test('table, shadow and classic auto characterize a rated one-model startup', async () => {
  const table = await run('table');
  const shadow = await run('shadow');
  const auto = await run('auto');
  assert.deepEqual(table.h.requests, [{ ...native, effort: 'high' }]);
  assert.deepEqual(shadow.h.requests, table.h.requests);
  assert.deepEqual(auto.h.requests, table.h.requests);
  assert.deepEqual([table.calls.length, shadow.calls.length, auto.calls.length], [1, 1, 1]);
  assert.deepEqual(shadow.h.loop().state, table.h.loop().state);
  assert.equal(table.h.loop().state.turn, 1);
  assert.equal(shadow.h.loop().shadow.state.demand, 1);
  assert.equal(auto.h.loop().auto.state.demand, 1);
  assert.equal(auto.h.loop().auto.state.routeCause, 'startup');
  const row = readDecisions(shadow.h.preferences.get('decisions:v1:s1')).rows.find((entry) => entry.kind === 'start');
  assert.equal(row.route, `${MODEL}@high`);
  assert.equal(row.alt.serve, 'flash@high');
  assert.equal(row.alt.move, 'startup');
  assert.deepEqual(replayTable(traceOf(shadow.h)).mismatches, []);
});

test('classic auto does not infer an unrated incumbent capability', async () => {
  const { h, calls } = await run('auto', { rated: false });
  assert.deepEqual(h.requests, [native]);
  assert.equal(calls.length, 1);
  assert.equal(h.loop().decision.auto.outcome, 'unknown-only');
  assert.equal(h.loop().decision.auto.capability, null);
  assert.equal(h.loop().auto.state.routeCause, 'classifier');
});

test('a harder second task raises effort on the same model without an intervention', async () => {
  const { h, calls } = await run('auto');
  await h.event('turn.start', { turnId: 't2', text: 'New synthetic task' });
  await drain(h.step({ ...native, turnId: 't2' }));
  assert.deepEqual(h.requests, [
    { ...native, effort: 'high' },
    { ...native, turnId: 't2', effort: 'max' },
  ]);
  assert.equal(calls.length, 2);
  assert.equal(h.loop().decision.reason, 'upgrade');
});
