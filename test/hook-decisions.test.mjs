import assert from 'node:assert/strict';
import test from 'node:test';
import { learnReply, storedLearned } from '../lib/cache-model.mjs';
import { DECISIONS_PREFIX, MAX_RECORDS, RETAIN_MS } from '../lib/decisions.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, press, step, texts } from './harness.mjs';
import { assistant, jevResponse, toolResult, user } from './helpers.mjs';

const HIGH = jevResponse('high', { micro: 0, low: 0, medium: 0.05, high: 0.95, uncertain: 0 }, 0.2);
const NOTE = '<task-notification><status>completed</status></task-notification>';
const decisions = (h) => h.preferences.get(`${DECISIONS_PREFIX}s1`);

// One turn as the engine runs it: the prompt's submission, its turn starting inside it, one routed step, the end.
async function turn(h, turnId, text, kind, { messages = [user(text)], response = {} } = {}) {
  await h.submit({ text, origin: { kind }, wait: false }, () => h.event('turn.start', { turnId, text }));
  h.messages(async () => messages);
  await drain(h.step({ ...step, turnId, messageCount: messages.length }, response));
  h.messages(async () => [...messages, assistant('done')]);
  await h.event('turn.complete', { turnId });
}

test('shadow proposals leave real requests and cache observations identical to table', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-16T10:00:00Z') });
  const runs = [];
  for (const routingEngine of ['table', 'shadow']) {
    const h = harness(JEV_KEY);
    h.files.set(CONFIG, JSON.stringify({ routingEngine }));
    const bodies = answering(h, HIGH);
    await h.event('session.start', { cwd: '/fixture' });
    await turn(h, 't1', 'First task.', 'composer');
    await turn(h, 't2', 'Second task.', 'composer', {
      messages: [user('First task.'), assistant('done'), user('Second task.')],
    });
    runs.push({ h, bodies });
  }
  const [table, shadow] = runs;
  assert.deepEqual(shadow.h.requests, table.h.requests);
  assert.deepEqual(shadow.bodies, table.bodies);
  const a = table.h.loop();
  const b = shadow.h.loop();
  const { shadow: _shadow, ...actual } = b;
  assert.deepEqual(actual, a);
  assert.deepEqual(shadow.h.preferences.get('usage:v1:s1'), table.h.preferences.get('usage:v1:s1'));
  assert.equal(a.shadow, undefined);
  const rows = decisions(shadow.h).rows.filter((row) => row.kind === 'start');
  assert.ok(rows.every((row) => row.engine === 'shadow' && row.alt?.outcome));
  assert.ok(
    decisions(table.h)
      .rows.filter((row) => row.kind !== 'end')
      .every((row) => !Object.hasOwn(row, 'engine') && !row.alt),
  );
  const listing = await shadow.h.event('command.run', { command: 'router', args: 'decisions' });
  assert.match(listing.text, /shadow demand .*target/);
  assert.match(texts(await shadow.h.render()).join('\n'), /shadow agrees \d+\/\d+/);
});

test('a shadow tier pin is one turn only and preserves unpinned demand evidence', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'shadow' }));
  answering(h, jevResponse('low', { low: 1 }));
  await h.event('session.start', { cwd: '/fixture' });
  await turn(h, 't1', 'First task.', 'composer');
  const before = structuredClone(h.loop().shadow.state);
  await h.event('command.run', { command: 'router', args: 'pin high' });
  const pinned = [user('First task.'), assistant('done'), user('Pinned task.')];
  await turn(h, 't2', 'Pinned task.', 'composer', { messages: pinned });
  assert.equal(
    decisions(h)
      .rows.filter((r) => r.kind === 'start')
      .at(-1).alt.demand,
    3,
  );
  assert.deepEqual(h.loop().shadow.state, before);
  await turn(h, 't3', 'Next task.', 'composer', { messages: [...pinned, assistant('done'), user('Next task.')] });
  assert.match(
    decisions(h)
      .rows.filter((r) => r.kind === 'start')
      .at(-1).alt.route,
    /^haiku@/,
  );
  assert.equal(
    decisions(h)
      .rows.filter((r) => r.kind === 'start')
      .at(-1).alt.demand,
    1,
  );
});

test('a shadow failure cannot change the table route or poison its state', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'shadow' }));
  answering(h, HIGH);
  await h.event('session.start', { cwd: '/fixture' });
  await turn(h, 't1', 'First task.', 'composer');
  const saved = h.state.get('loops:main');
  saved.value.shadow.state.votes = null;
  await turn(h, 't2', 'Next task.', 'composer', {
    messages: [user('First task.'), assistant('done'), user('Next task.')],
  });
  assert.equal(h.requests.at(-1).model, 'claude-opus-5-6');
  assert.equal(h.loop().shadow, undefined);
  assert.equal(
    decisions(h)
      .rows.filter((r) => r.kind === 'start')
      .at(-1).alt.reason,
    'error',
  );
});

test('shadow switches apply next turn and never resume stale demand after a table interval', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'shadow' }));
  answering(h, HIGH);
  await h.event('session.start', { cwd: '/fixture' });
  await h.event('turn.start', { turnId: 't1', text: 'First task.' });
  await drain(h.step(step));
  await h.event('command.run', { command: 'router', args: 'engine table' });
  await drain(h.step({ ...step, index: 1 }));
  assert.ok(h.loop().shadow, 'the current turn keeps its frozen config');
  await h.event('turn.complete', { turnId: 't1' });
  await turn(h, 't2', 'Table task.', 'composer');
  assert.equal(h.loop().shadow, undefined);
  await h.event('command.run', { command: 'router', args: 'engine shadow' });
  await turn(h, 't3', 'Shadow task.', 'composer');
  assert.equal(h.loop().shadow.state.turn, 1);
});

test('a task notification is asked about the active goal, with the notification as the newest dialogue line', async () => {
  const h = harness(JEV_KEY);
  const bodies = answering(h, HIGH);
  await h.event('session.start', { cwd: '/fixture' });
  await turn(h, 't1', 'Fix the flaky deploy test.', 'composer');
  await turn(h, 't2', NOTE, 'task-notification', {
    messages: [user('Fix the flaky deploy test.'), assistant('started a background run'), user(NOTE)],
  });
  const [first, second] = bodies.filter((b) => b.questions?.route);
  assert.equal(first.state.currentRequest.text, 'Fix the flaky deploy test.');
  assert.equal(second.state.currentRequest.text, 'Fix the flaky deploy test.');
  assert.deepEqual(second.state.recentDialogue.at(-1), { role: 'user', text: NOTE });
  const rows = decisions(h).rows.filter((row) => row.kind === 'start');
  assert.deepEqual(
    rows.map((row) => [row.origin, row.same, row.cls]),
    [
      ['composer', false, 'high'],
      ['task-notification', true, 'high'],
    ],
  );
});

test('a submission queued behind a running turn names the turn that later starts with its text', async () => {
  const h = harness(JEV_KEY);
  answering(h, HIGH);
  await h.event('session.start', { cwd: '/fixture' });
  await h.submit({ text: 'Then commit it.', origin: { kind: 'composer' }, wait: true, turnId: 't0' });
  await h.submit({ text: 'Delivered.', origin: { kind: 'peer' }, wait: false, turnId: 't0' });
  await h.event('turn.start', { turnId: 't1', text: 'Then commit it.' });
  h.messages(async () => [user('Then commit it.')]);
  await drain(h.step({ ...step, turnId: 't1' }));
  await h.event('turn.complete', { turnId: 't1' });
  await h.event('turn.start', { turnId: 't2', text: 'Something else.' });
  await drain(h.step({ ...step, turnId: 't2' }));
  await h.event('turn.complete', { turnId: 't2' });
  assert.deepEqual(
    decisions(h)
      .rows.filter((row) => row.kind === 'start')
      .map((row) => row.origin),
    ['composer', 'unknown'],
  );
});

test('a prompt.submit hook passes a prompt on unchanged, and a dropped one names no later turn', async () => {
  const h = harness(JEV_KEY);
  answering(h, HIGH);
  await h.event('session.start', { cwd: '/fixture' });
  const passed = { text: 'hello', origin: { kind: 'composer' }, wait: false };
  assert.deepEqual(await h.submit(passed), { text: 'hello', origin: { kind: 'composer' } });
  const dropped = { drop: 'blocked by a hook' };
  const input = { text: 'Same words.', origin: { kind: 'composer' }, wait: true, turnId: 't0' };
  assert.deepEqual(await h.submit(input, null, dropped), dropped);
  await h.event('turn.start', { turnId: 't1', text: 'Same words.' });
  h.messages(async () => [user('Same words.')]);
  await drain(h.step({ ...step, turnId: 't1' }));
  await h.event('turn.complete', { turnId: 't1' });
  assert.equal(decisions(h).rows[0].origin, 'unknown');
});

test('each turn writes its decision rows and its end, with unpriced replies by cause', async () => {
  const h = harness(JEV_KEY);
  answering(h, HIGH);
  await h.event('session.start', { cwd: '/fixture' });
  // The cache lifetime cannot be read: the reply is routed but not priced.
  h.$.session.usage = async () => {
    throw new Error('no usage');
  };
  const messages = [
    user('Run the tests.'),
    { role: 'assistant', content: [{ type: 'tool_use', id: 'b', name: 'Bash', input: { command: 'npm test' } }] },
    toolResult('ok'),
  ];
  await h.submit({ text: 'Run the tests.', origin: { kind: 'composer' }, wait: false }, () =>
    h.event('turn.start', { turnId: 't1', text: 'Run the tests.' }),
  );
  h.messages(async () => [user('Run the tests.')]);
  await drain(h.step({ ...step, turnId: 't1' }));
  h.messages(async () => messages);
  await h.event('turn.complete', { turnId: 't1' });
  const [start, end] = decisions(h).rows;
  assert.equal(start.kind, 'start');
  assert.equal(start.route, 'claude-opus-5-6@xhigh');
  assert.ok(start.reason === 'jump' && !('mass' in start) && !('bar' in start));
  assert.deepEqual(end, {
    at: end.at,
    kind: 'end',
    turnId: 't1',
    observed: 'check',
    requests: 1,
    priced: 0,
    unpriced: { ttl: 1 },
  });
  assert.deepEqual(h.preferences.get('activity:metrics:v1:s1').unpriced, {
    usage: 0,
    model: 0,
    ttl: 1,
    error: 0,
    comparison: 0,
  });
  const listed = await h.event('command.run', { command: 'router', args: 'decisions 5' });
  assert.match(
    listed.text,
    /start {5}composer {2}asked high 95% {2}new task {2}-> high claude-opus-5-6@xhigh {2}\(jump\)/,
  );
  assert.match(listed.text, /end {7}tools check {2}1 request {2}0 priced {2}unpriced ttl 1$/);
});

test('a held move writes the mass it compared and the bar, and /router decisions prints them', async () => {
  const h = harness(JEV_KEY);
  answering(h, HIGH);
  await h.event('session.start', { cwd: '/fixture' });
  await turn(h, 't1', 'Design the cache.', 'composer');
  answering(h, jevResponse('low', { micro: 0, low: 0.6, medium: 0, high: 0.4, uncertain: 0 }, 0.2));
  await turn(h, 't2', 'Rename one variable.', 'composer');
  const held = decisions(h).rows.filter((row) => row.kind === 'start')[1];
  assert.equal(held.reason, 'downgrade-pending');
  assert.equal(held.mass, 0.6);
  assert.ok(held.bar >= 0.9 && held.bar <= 1, String(held.bar));
  const listed = await h.event('command.run', { command: 'router', args: 'decisions 5' });
  assert.match(listed.text, new RegExp(`\\(downgrade-pending 60% vs bar ${Math.round(held.bar * 100)}%\\)`));
});

test('a switch weighs the caches as they were when its request left, however slow the reply', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-16T10:00:00Z') });
  const records = [];
  for (const replyMs of [0, 120_000]) {
    const h = harness(JEV_KEY);
    answering(h, jevResponse('low', { micro: 0, low: 0.95, medium: 0, high: 0.05, uncertain: 0 }, 0.2));
    await h.event('session.start', { cwd: '/fixture' });
    const big = (request, ms) => () => {
      t.mock.timers.tick(ms);
      return {
        usage: {
          model: request.model,
          input_tokens: 100,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 300_000,
          output_tokens: 10,
        },
      };
    };
    await turn(h, 't1', 'Rename one variable.', 'composer', { response: (r) => big(r, 0)() });
    t.mock.timers.tick(180_000);
    answering(h, HIGH);
    const messages = [user('Rename one variable.'), assistant('done'), user('Design the cache.')];
    await turn(h, 't2', 'Design the cache.', 'composer', { messages, response: (r) => big(r, replyMs)() });
    records.push(decisions(h).rows.filter((row) => row.kind === 'start')[1].compact);
  }
  assert.deepEqual(records[1], records[0]);
});

test('a switch is predicted from what the cache record held before its own reply', async () => {
  const automatic = 'gpt-work';
  const records = [];
  // Earlier misses on the way back to the model: one, and with the next one the cache reads as cold.
  for (const [read, misses] of [
    [300_000, 1],
    [0, 1],
    [0, 2],
  ]) {
    const h = harness(JEV_KEY);
    h.files.set(
      CONFIG,
      JSON.stringify({
        routes: { low: { model: 'sonnet', effort: 'high' } },
        models: {
          sonnet: {
            id: automatic,
            input: 1,
            output: 4,
            cacheRead: 0.1,
            cache: { mode: 'automatic', lifetimeMs: 3_600_000 },
          },
        },
        policy: { downgradeVotes: 1, minDwellRequests: 1 },
      }),
    );
    let learned = { models: {} };
    for (let n = 0; n < misses; n += 1)
      learned = learnReply(learned, automatic, {
        previous: { prefixTokens: 1000, lastAt: 0, requests: 1 },
        usage: { cache_read_input_tokens: 0 },
        now: 1000,
        requests: 3,
        lifetimeMs: 1e9,
        tokens: 1000,
      });
    h.preferences.set('cache:learned:v1', storedLearned(learned));
    h.env.set('ANTHROPIC_BASE_URL', 'http://127.0.0.1:8080');
    const reply = (hit) => ({
      response: (request) => ({
        usage: {
          model: request.model,
          input_tokens: 100_000,
          cache_read_input_tokens: hit,
          cache_creation_input_tokens: 0,
          output_tokens: 10,
        },
      }),
    });
    const low = jevResponse('low', { micro: 0, low: 0.99, medium: 0, high: 0.01, uncertain: 0 }, 0);
    answering(h, low);
    await h.event('session.start', { cwd: '/fixture' });
    const asked = [];
    for (const [n, [answer, hit]] of [
      [low, 0],
      [HIGH, 0],
      [low, read],
    ].entries()) {
      answering(h, answer);
      asked.push(user(`Task ${n}.`));
      await turn(h, `t${n}`, `Task ${n}.`, 'composer', { messages: [...asked], ...reply(hit) });
      asked.push(assistant('done'));
    }
    assert.deepEqual(
      h.requests.map((r) => r.model === automatic),
      [true, false, true],
    );
    records.push(decisions(h).rows.filter((row) => row.kind === 'start')[2].compact);
  }
  assert.equal(records[1].write, records[0].write);
  assert.equal(records[1].usd, records[0].usd);
  // What was learned before does count.
  assert.notEqual(records[2].usd, records[1].usd);
});

test('a switch away from a held Auto model is not one to summarize on', async () => {
  const h = harness(JEV_KEY);
  h.files.set(
    CONFIG,
    JSON.stringify({
      routingEngine: 'auto',
      autoPolicy: 'effort-first',
      policy: { reviewEveryRequests: 0 },
      models: { haiku: { capability: { medium: 1 } }, sonnet: { capability: { medium: 2, high: 3 } } },
    }),
  );
  h.model('claude-haiku-5-5');
  answering(h, jevResponse('low', { low: 1 }));
  const big = (request) => ({
    usage: {
      model: request.model,
      input_tokens: 100,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 300_000,
      output_tokens: 10,
    },
  });
  await h.event('session.start', { cwd: '/fixture' });
  await turn(h, 't1', 'Rename one variable.', 'composer', { response: big });
  await h.event('turn.start', { turnId: 'agent', text: 'agent' });
  await drain(h.step({ ...step, turnId: 'agent', agentId: 'a1', model: 'haiku' }, { usage: undefined }));
  await h.event('classic.StopFailure', { hook_event_name: 'StopFailure', agent_id: 'a1', error: 'overloaded' });
  const messages = [user('Rename one variable.'), assistant('done'), user('Next.')];
  await turn(h, 't2', 'Next.', 'composer', { messages, response: big });
  const [first, second] = decisions(h).rows.filter((row) => row.kind === 'start');
  assert.equal(second.reason, 'forced');
  assert.notEqual(second.route, first.route);
  assert.equal(second.compact.code, 'failing');
});

// The model the session leaves is healthy and can summarize, whatever stopped the one it was meant to go to.
test('a held destination does not stop the summary of the model it left', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ routes: { medium: { model: 'sonnet' }, high: { model: 'opus' } } }));
  h.model('claude-haiku-5-5');
  answering(h, jevResponse('low', { micro: 0, low: 0.99, medium: 0, high: 0.01, uncertain: 0 }, 0));
  await h.event('session.start', { cwd: '/fixture' });
  const big = (request) => ({
    usage: {
      model: request.model,
      input_tokens: 100,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 300_000,
      output_tokens: 10,
    },
  });
  await turn(h, 't1', 'Rename one variable.', 'composer', { response: big });
  await h.event('turn.start', { turnId: 'agent', text: 'agent' });
  await drain(h.step({ ...step, turnId: 'agent', agentId: 'a1', model: 'claude-opus-5-6' }, { usage: undefined }));
  await h.event('classic.StopFailure', { hook_event_name: 'StopFailure', agent_id: 'a1', error: 'overloaded' });
  answering(h, HIGH);
  const messages = [user('Rename one variable.'), assistant('done'), user('Design the cache.')];
  await turn(h, 't2', 'Design the cache.', 'composer', { messages, response: big });
  const [, second] = decisions(h).rows.filter((row) => row.kind === 'start');
  assert.equal(second.reason, 'model-held');
  assert.equal(second.compact.code, 'would-compact');
});

test('a switch records what compacting first would have done beside what it wrote, and changes nothing', async () => {
  const h = harness(JEV_KEY);
  answering(h, jevResponse('low', { micro: 0, low: 0.95, medium: 0, high: 0.05, uncertain: 0 }, 0.2));
  await h.event('session.start', { cwd: '/fixture' });
  const big = (request) => ({
    usage: {
      model: request.model,
      input_tokens: 100,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 300_000,
      output_tokens: 10,
    },
  });
  await turn(h, 't1', 'Rename one variable.', 'composer', { response: big });
  answering(h, HIGH);
  await turn(h, 't2', 'Design the cache.', 'composer', { response: big });
  const [first, second] = decisions(h).rows.filter((row) => row.kind === 'start');
  assert.notEqual(second.route, first.route);
  assert.equal(first.compact, undefined);
  assert.equal(second.compact.code, 'would-compact');
  assert.equal(second.compact.ctx, 300_110);
  assert.equal(second.compact.wrote, 300_000);
  assert.ok(second.compact.usd > 0);
  assert.equal(h.requests.length, 2);
  const listed = await h.event('command.run', { command: 'router', args: 'decisions' });
  assert.match(listed.text, /shadow: would compact .*context 300k.*actual 300k \(nothing compacted\)/);
  const report = await h.event('command.run', { command: 'router', args: 'report' });
  assert.match(report.text, /Compaction shadow \(nothing compacted\): 1 switch weighed · 1 would compact/);
});

test('Delete history removes every session decision record', async () => {
  const h = harness(JEV_KEY);
  answering(h, HIGH);
  h.preferences.set(`${DECISIONS_PREFIX}other`, { version: 1, since: 1, rows: [] });
  await h.event('session.start', { cwd: '/fixture' });
  await turn(h, 't1', 'One edit.', 'composer');
  assert.ok(decisions(h));
  await press(h, 'tab-usage');
  await press(h, 'delete-history');
  await press(h, 'delete-confirm');
  assert.deepEqual(
    [...h.preferences.keys()].filter((key) => key.startsWith(DECISIONS_PREFIX)),
    [],
  );
});

test('session start lets go of expired and surplus decision records of other sessions', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-16T10:00:00Z') });
  const h = harness(JEV_KEY);
  const now = Date.now();
  const record = (at) => ({ version: 1, since: at, rows: [{ at, kind: 'end', requests: 0, priced: 0, unpriced: {} }] });
  h.preferences.set(`${DECISIONS_PREFIX}expired`, record(now - RETAIN_MS - 1000));
  for (let i = 0; i < MAX_RECORDS + 2; i += 1) h.preferences.set(`${DECISIONS_PREFIX}r${i}`, record(now - i * 1000));
  h.preferences.set(`${DECISIONS_PREFIX}future`, { version: 2, rows: 'later' });
  await h.event('session.start', { cwd: '/fixture' });
  const kept = [...h.preferences.keys()].filter((key) => key.startsWith(DECISIONS_PREFIX));
  assert.equal(kept.length, MAX_RECORDS + 1);
  assert.ok(!kept.includes(`${DECISIONS_PREFIX}expired`));
  assert.ok(kept.includes(`${DECISIONS_PREFIX}r0`));
  assert.ok(!kept.includes(`${DECISIONS_PREFIX}r${MAX_RECORDS + 1}`));
  assert.ok(kept.includes(`${DECISIONS_PREFIX}future`));
});

test('a review answered after compaction never adds a shadow proposal', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'shadow', policy: { reviewEveryRequests: 1 } }));
  let release;
  let calls = 0;
  h.http(async () => {
    calls += 1;
    if (calls > 1) await new Promise((resolve) => (release = resolve));
    return { ok: true, status: 200, text: JSON.stringify(HIGH), headers: {} };
  });
  await h.event('session.start', { cwd: '/fixture' });
  await h.event('turn.start', { turnId: 't1', text: 'Task.' });
  await drain(h.step(step));
  await drain(h.step({ ...step, index: 1 }));
  for (let i = 0; i < 100 && !release; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.ok(release);
  await h.event('session.compact', { trigger: 'auto' });
  release();
  await new Promise((resolve) => setImmediate(resolve));
  await drain(h.step({ ...step, index: 2 }));
  await h.event('turn.complete', { turnId: 't1' });
  assert.equal(decisions(h).rows.filter((r) => r.kind === 'review').length, 0);
});
