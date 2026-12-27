import assert from 'node:assert/strict';
import test from 'node:test';
import { HOLDS_PREFIX } from '../lib/failover.mjs';
import { evaluateReplay } from '../lib/replay.mjs';
import {
  appendTrace,
  readTrace,
  storedBytes,
  storedTrace,
  TRACE_BUDGET_BYTES,
  TRACE_PREFIX,
  TRACE_RETAIN_MS,
  TRACE_SESSION_BYTES,
  traceBytes,
  usableTrace,
} from '../lib/replay-trace.mjs';
import { answering, CONFIG, drain, harness, press, shadowHarness, step, traceOf } from './harness.mjs';
import { assistant, jevResponse, toolResult, user } from './helpers.mjs';
import { eachRow } from './table.mjs';

const record = traceOf;

const answer = jevResponse('low', { low: 1 }, 0, { code: 1 }, 'produce');

const setup = (config, preferences) => shadowHarness(config, preferences, answer);

const ends = (trace) => trace.events.filter((event) => event.type === 'end').length;

async function begin(h) {
  await h.event('session.start', { cwd: '/fixture' });
}

async function turn(h, id = 't1', messages = [user('Synthetic task.')]) {
  await h.event('turn.start', { turnId: id, text: 'Synthetic task.' });
  h.messages(async () => messages);
  await drain(h.step({ ...step, turnId: id, messageCount: messages.length }));
  await h.event('turn.complete', { turnId: id });
}

test('startup with injected messages records and exports a usable first request without classic events', async () => {
  const h = setup();
  await h.event('session.start', { cwd: '/fixture' });
  await turn(
    h,
    'first',
    Array.from({ length: 17 }, (_, i) => user(`injected ${i}`)),
  );
  const trace = record(h);
  assert.equal(trace.events.find((event) => event.type === 'request').messageCount, 17);
  assert.equal(usableTrace(trace), true);
  assert.match((await h.event('command.run', { command: 'router', args: 'trace export' })).text, /Exported 1/);
  const exported = JSON.parse(h.files.get('/fixture/team/router-traces.json'));
  assert.deepEqual(
    JSON.parse(JSON.stringify(readTrace(exported.sessions[`${TRACE_PREFIX}s1`]))),
    JSON.parse(JSON.stringify(trace)),
  );
  assert.equal(evaluateReplay([exported]).fidelity.passed, true);
});

test('the store is measured without reading its seen: keys', async () => {
  const read = [];
  const preferences = new (class extends Map {
    get(key) {
      read.push(key);
      return super.get(key);
    }
  })([['seen:2026-11-25:old', true]]);
  const h = setup(undefined, preferences);
  await begin(h);
  await turn(h);
  assert.equal(usableTrace(record(h)), true);
  assert.deepEqual(
    read.filter((key) => key.startsWith('seen:')),
    [],
  );
});

test('resumed assistant history cannot be fresh even without persisted records', async () => {
  const h = setup();
  await begin(h);
  const messages = Array.from({ length: 17 }, () => user('message'));
  messages[8] = assistant('earlier response');
  await turn(h, 'resume', messages);
  assert.equal(usableTrace(record(h)), false);
  assert.ok(record(h).incomplete.includes('mid-session'));
});

test('unreadable or malformed current request history is conservatively incomplete', async () => {
  for (const value of [
    null,
    [],
    [null],
    [{ role: 'user', content: 'bad shape' }],
    [{ role: 'user', content: [] }],
    [{ role: 'user', content: [null] }],
    'throws',
  ]) {
    const h = setup();
    await begin(h);
    await h.event('turn.start', { turnId: 't1', text: 'Synthetic task.' });
    const read = h.$.session.messages;
    let first = true;
    h.$.session.messages = async (...args) => {
      if (!first) return read(...args);
      first = false;
      if (value === 'throws') throw new Error('unreadable history');
      return value;
    };
    await drain(h.step({ ...step, messageCount: 17 }));
    await h.event('turn.complete', { turnId: 't1' });
    assert.equal(usableTrace(record(h)), false, JSON.stringify(value));
    assert.ok(record(h).incomplete.includes('mid-session'));
  }
});

test('duplicate Mod starts and unexplained session switches cannot establish freshness', async () => {
  for (const boundary of ['restart', 'resume-switch']) {
    const h = setup();
    await begin(h);
    if (boundary === 'restart') await h.event('session.start', { cwd: '/fixture' });
    if (boundary === 'resume-switch') {
      await h.event('session.end', { reason: 'resume', sessionId: 's1' });
      h.clear('s2');
    }
    await turn(h);
    assert.equal(usableTrace(record(h, boundary === 'restart' ? 's1' : 's2')), false, boundary);
  }
});

test('first table request consumes freshness before shadow is enabled', async () => {
  const h = setup({ routingEngine: 'table' });
  await begin(h);
  await turn(h);
  h.state.delete('loops:main');
  await h.event('command.run', { command: 'router', args: 'engine shadow' });
  await turn(h, 'after-enable');
  assert.equal(usableTrace(record(h)), false);
  assert.ok(record(h).incomplete.includes('mid-session'));
});

test('clear starts a fresh session and compaction retains a replay reset', async () => {
  const h = setup();
  await begin(h);
  await turn(h);
  await h.event('session.compact', { trigger: 'auto' });
  await turn(h, 'after-compact');
  assert.equal(usableTrace(record(h)), true);
  assert.ok(record(h).events.some((event) => event.type === 'reset' && event.cause === 'compact'));
  await h.event('session.end', { reason: 'clear', sessionId: 's1' });
  h.clear('s2');
  await turn(
    h,
    'after-clear',
    Array.from({ length: 17 }, () => user('message')),
  );
  assert.equal(usableTrace(record(h, 's2')), true);
});

test('privacy canaries in prompt/tool/path/key/classifier URL and accidental objects never reach store/export', async () => {
  const canary = 'CANARY_PRIVATE_TEXT';
  const h = harness({ typesafe_api_key: canary });
  h.files.set(
    CONFIG,
    JSON.stringify({
      routingEngine: 'shadow',
      classifiers: { jev: { endpoint: `https://example.invalid/${canary}` } },
    }),
  );
  answering(h, answer);
  await begin(h);
  await h.event('turn.start', { turnId: 't1', text: canary });
  h.messages(async () => [user(canary), assistant(canary, ['Edit']), toolResult(`/private/${canary}`)]);
  await drain(h.step({ ...step, messageCount: 3, accidental: canary }));
  await h.event('turn.complete', { turnId: 't1' });
  assert.equal(JSON.stringify(record(h)).includes(canary), false);
  const result = await h.event('command.run', { command: 'router', args: 'trace export' });
  assert.match(result.text, /Exported/);
  assert.equal(h.files.get('/fixture/team/router-traces.json').includes(canary), false);
});

test('table routes have zero trace store/export side effects', async () => {
  const h = setup({ routingEngine: 'table' });
  const calls = [];
  const get = h.$.store.get,
    set = h.$.store.set,
    del = h.$.store.delete;
  h.$.store.get = async (key) => {
    if (key.startsWith(TRACE_PREFIX)) calls.push(['get', key]);
    return get(key);
  };
  h.$.store.set = async (key, value) => {
    if (key.startsWith(TRACE_PREFIX)) calls.push(['set', key]);
    return set(key, value);
  };
  h.$.store.delete = async (key) => {
    if (key.startsWith(TRACE_PREFIX)) calls.push(['delete', key]);
    return del(key);
  };
  await begin(h);
  await turn(h);
  assert.deepEqual(calls, []);
  assert.equal(h.files.has('/fixture/team/router-traces.json'), false);
  const result = await h.event('command.run', { command: 'router', args: 'trace export' });
  assert.match(result.text, /Exported 0/);
  assert.equal(h.files.has('/fixture/team/router-traces.json'), true);
});

test('a failed trace write loses nothing: the next flush writes every held turn', async () => {
  const h = setup();
  await begin(h);
  const set = h.$.store.set;
  let fail = true;
  h.$.store.set = async (key, value) => {
    if (key.startsWith(TRACE_PREFIX) && fail) throw new Error('CANARY_DISK_PATH');
    return set(key, value);
  };
  await turn(h);
  assert.equal(record(h), undefined);
  fail = false;
  await turn(h, 't2', [user('one'), assistant('reply'), user('two')]);
  assert.equal(ends(record(h)), 2);
  assert.equal(usableTrace(record(h)), true);
  assert.equal(JSON.stringify(record(h)).includes('CANARY'), false);
});

test('a store near its size limit takes no trace, and the turn waits for the next flush', async () => {
  const h = setup();
  await begin(h);
  h.preferences.set('usage:large', 'x'.repeat(3 * 1024 * 1024));
  await turn(h);
  assert.equal(record(h), undefined);
  h.preferences.delete('usage:large');
  await turn(h, 't2');
  assert.equal(ends(record(h)), 2);
  assert.equal(usableTrace(record(h)), true);
});

test('quota reads fail closed, preserve usage, and keep the turn for the next flush', async () => {
  const h = setup();
  await begin(h);
  h.preferences.set('other:opaque', { content: 'not a trace' });
  const { get } = h.$.store;
  let fail = true;
  h.$.store.get = async (key) => {
    if (fail && key === 'other:opaque') throw new Error('denied');
    return get(key);
  };
  await turn(h);
  assert.equal(record(h), undefined);
  fail = false;
  await turn(h, 't2');
  assert.equal(ends(record(h)), 2);
  assert.equal(usableTrace(record(h)), true);
  assert.deepEqual(h.preferences.get('other:opaque'), { content: 'not a trace' });
});

test('a resumed recording that lost its loop stops and keeps the stored turns usable', async () => {
  const first = setup();
  await begin(first);
  await turn(first);
  const before = record(first);
  const next = setup({}, first.preferences);
  await begin(next);
  await turn(next, 't2', [user('one'), assistant('reply'), user('two')]);
  await turn(next, 't3', [user('one'), assistant('reply'), user('two')]);
  assert.deepEqual(record(next).events, before.events);
  assert.deepEqual(record(next).incomplete, []);
  assert.equal(record(next).capped.turns, 2);
  assert.equal(usableTrace(record(next)), true);
});

test('a turn left unfinished at session end is dropped, and the recorded turns stay usable', async () => {
  const h = setup();
  await begin(h);
  await turn(h);
  await h.event('turn.start', { turnId: 'open', text: 'Synthetic task.' });
  await drain(h.step({ ...step, turnId: 'open' }));
  await h.event('session.end', { reason: 'exit' });
  assert.equal(ends(record(h)), 1);
  assert.equal(usableTrace(record(h)), true);
});

async function _leftOpen(h, id = 'open') {
  await h.event('turn.start', { turnId: id, text: 'Synthetic task.' });
  await drain(h.step({ ...step, turnId: id }));
}

test('retention expires old whole sessions including killed active leases, not decision-row counts', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-16T10:00:00Z') });
  const h = setup();
  await begin(h);
  await turn(h);
  const initial = record(h);
  h.preferences.set(`${TRACE_PREFIX}expired`, {
    ...initial,
    updatedAt: Date.now() - TRACE_RETAIN_MS - 1,
    active: true,
  });
  h.preferences.set(`${TRACE_PREFIX}recent-active`, { ...initial, updatedAt: Date.now(), active: true });
  h.preferences.set(`${TRACE_PREFIX}future-version`, { version: 9, updatedAt: 1 });
  await turn(h, 't2');
  assert.equal(h.preferences.has(`${TRACE_PREFIX}expired`), false);
  assert.equal(h.preferences.has(`${TRACE_PREFIX}recent-active`), true);
  assert.equal(h.preferences.has(`${TRACE_PREFIX}future-version`), true);
});

test('export merges retained sessions and cap metadata, preserves taint and refuses failed writes safely', async () => {
  const h = setup();
  await begin(h);
  await turn(h);
  const exportNow = () => h.event('command.run', { command: 'router', args: 'trace export' });
  assert.match((await exportNow()).text, /Exported/);
  const path = '/fixture/team/router-traces.json';
  const first = JSON.parse(h.files.get(path));
  h.files.set(
    path,
    JSON.stringify({ ...first, sessions: { ...first.sessions, [`${TRACE_PREFIX}archived`]: record(h) } }),
  );
  await turn(h, 't2');
  assert.match((await exportNow()).text, /Exported 2/);
  const second = JSON.parse(h.files.get(path));
  assert.equal(readTrace(second.sessions[`${TRACE_PREFIX}s1`]).events.length, 7);
  const saved = h.files.get(path);
  h.$.fs.write = async () => {
    throw new Error('denied');
  };
  assert.match((await exportNow()).text, /failed/);
  assert.equal(h.files.get(path), saved);
  assert.ok(record(h));
});

test('trace export skips and counts an unreadable store row without deleting it', async () => {
  const h = setup();
  await begin(h);
  await turn(h);
  const unreadable = { version: 99 };
  const key = `${TRACE_PREFIX}unreadable`;
  h.preferences.set(key, unreadable);

  const result = await h.event('command.run', { command: 'router', args: 'trace export' });
  assert.match(result.text, /Exported 1 .*Skipped 1 unreadable trace/);
  const exported = JSON.parse(h.files.get('/fixture/team/router-traces.json'));
  assert.deepEqual(Object.keys(exported.sessions), [`${TRACE_PREFIX}s1`]);
  assert.equal(usableTrace(readTrace(exported.sessions[`${TRACE_PREFIX}s1`])), true);
  assert.deepEqual(h.preferences.get(key), unreadable);
});

test('explicit Delete history clears stored traces even in table but leaves exports user-owned', async () => {
  const h = setup();
  await begin(h);
  await turn(h);
  await h.event('command.run', { command: 'router', args: 'trace export' });
  const saved = h.files.get('/fixture/team/router-traces.json');
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'table' }));
  await begin(h);
  await press(h, 'tab-usage');
  await press(h, 'delete-history');
  await press(h, 'delete-confirm');
  assert.equal(record(h), undefined);
  assert.equal(h.files.get('/fixture/team/router-traces.json'), saved);
});

test('concurrent active session records are never evicted to admit a new trace', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-16T10:00:00Z') });
  const h = setup();
  await begin(h);
  await turn(h);
  const prefix = record(h);
  for (const id of ['active-a', 'active-b'])
    h.preferences.set(TRACE_PREFIX + id, {
      ...prefix,
      updatedAt: Date.now(),
      active: true,
      padding: 'x'.repeat(600_000),
    });
  await turn(h, 't2');
  assert.deepEqual(record(h).events, prefix.events);
  assert.ok(h.preferences.has(`${TRACE_PREFIX}active-a`));
  assert.ok(h.preferences.has(`${TRACE_PREFIX}active-b`));
  h.preferences.delete(`${TRACE_PREFIX}active-a`);
  h.preferences.delete(`${TRACE_PREFIX}active-b`);
  await turn(h, 't3');
  assert.equal(ends(record(h)), 3);
  assert.equal(usableTrace(record(h)), true);
});

test('a generation fence discards stale classification without recording a routed request', async () => {
  const h = setup();
  await begin(h);
  await h.event('turn.start', { turnId: 't1', text: 'Synthetic task.' });
  let resolveWire, resolveStarted;
  const started = new Promise((resolve) => {
    resolveStarted = resolve;
  });
  h.http(async () => {
    resolveStarted();
    return new Promise((resolve) => {
      resolveWire = resolve;
    });
  });
  const pending = drain(h.step(step));
  await started;
  await h.event('session.compact', { trigger: 'auto' });
  resolveWire({ ok: true, status: 200, text: JSON.stringify(answer), headers: {} });
  await pending;
  await h.event('turn.complete', { turnId: 't1' });
  assert.ok(
    record(h)
      .events.filter((e) => e.type === 'request')
      .every((e) => e.mode === 'manual' && e.operations.length === 0),
  );
});

test('real repeated-failure evidence stores only its hash and occurrence index', async () => {
  const h = setup();
  await begin(h);
  const diagnostic = 'Exit code 1\nCANARY_FAILURE /private/CANARY_FILE';
  await turn(h, 't1', [
    user('CANARY_PROMPT'),
    assistant('run', ['Bash']),
    toolResult(diagnostic, { isError: true }),
    assistant('edit', ['Edit']),
    toolResult('ok'),
    assistant('running again', ['Bash']),
    toolResult(diagnostic, { isError: true }),
  ]);
  const failure = record(h).events.find((e) => e.type === 'request').operations[0].facts.failure;
  assert.match(failure.signature, /^[a-f0-9]{1,16}$/);
  assert.equal(failure.index, 6);
  assert.equal(JSON.stringify(record(h)).includes('CANARY'), false);
});

// The stored record with a replay reset appended whose size brings it to `bytes` in the store.
function paddedTo(trace, bytes) {
  const pad = (length) =>
    appendTrace(
      trace,
      [{ type: 'reset', at: trace.updatedAt, cause: 'compact', loop: { ineligible: ['x'.repeat(length)] } }],
      trace.updatedAt,
    );
  const padded = pad(bytes - storedBytes(pad(1)) + 1);
  assert.equal(storedBytes(padded), bytes);
  assert.equal(usableTrace(padded), true);
  return storedTrace(padded);
}

test('a resume keeps a stored trace that fills the session budget', async () => {
  const first = setup();
  await begin(first);
  await turn(first);
  first.preferences.set(`${TRACE_PREFIX}s1`, paddedTo(record(first), TRACE_SESSION_BYTES));
  const before = record(first);
  const next = setup({}, first.preferences);
  await begin(next);
  await turn(next, 't2', [user('one'), assistant('reply'), user('two')]);
  await next.event('session.end', { reason: 'exit' });
  assert.deepEqual(record(next).events, before.events);
  assert.equal(record(next).capped.turns, 1);
  assert.equal(usableTrace(record(next)), true);
});

test('an unanswered turn is recorded as such and the trace still replays', () =>
  eachRow(
    [
      ['an interrupted routed request', false, 'abort'],
      ['a stream closed before its reply', true, 'return'],
    ],
    ([name]) => `${name} is recorded as unanswered and the trace still replays`,
    async ([, manual, stop]) => {
      const h = setup();
      await begin(h);
      if (manual) await h.event('command.run', { command: 'router', args: 'off' });
      await h.event('turn.start', { turnId: 't1', text: 'Synthetic task.' });
      const controller = new AbortController();
      const stream = h.step(step, {}, controller.signal);
      await stream.next();
      if (stop === 'abort') {
        controller.abort();
        await drain(stream);
      } else await stream.return();
      await h.event('turn.complete', { turnId: 't1' });
      await turn(h, 't2', [user('one'), assistant('reply'), user('two')]);
      const replies = record(h).events.filter((event) => event.type === 'response');
      assert.deepEqual(
        replies.map((reply) => reply.unanswered ?? false),
        [true, false],
      );
      assert.equal(usableTrace(record(h)), true);
      assert.equal(
        evaluateReplay([{ version: 1, sessions: { [`${TRACE_PREFIX}s1`]: record(h) } }]).fidelity.passed,
        true,
      );
    },
  ));

test('pre-request recorder failure cannot change the shadow request or response', async (t) => {
  const baseline = setup({ routingEngine: 'table' });
  await begin(baseline);
  await baseline.event('turn.start', { turnId: 't1', text: 'Synthetic task.' });
  const expected = await drain(baseline.step(step));
  const h = setup();
  await begin(h);
  await h.event('turn.start', { turnId: 't1', text: 'Synthetic task.' });
  const encode = TextEncoder.prototype.encode;
  let fail = true;
  t.mock.method(TextEncoder.prototype, 'encode', function (value) {
    if (fail) throw new Error('CANARY_RECORDER_FAILURE');
    return encode.call(this, value);
  });
  const actual = await drain(h.step(step));
  assert.deepEqual(h.requests, baseline.requests);
  assert.deepEqual(actual, expected);
  fail = false;
  await h.event('turn.complete', { turnId: 't1' });
  await turn(h, 'recovered');
  assert.equal(usableTrace(record(h)), false);
  assert.ok(record(h).lostWrites > 0);
  assert.equal(JSON.stringify(record(h)).includes('CANARY'), false);
});

test('a recorder failure while a turn is appended leaves the missing turn marked, never a usable hole', async (t) => {
  const h = setup();
  await begin(h);
  await turn(h, 't1');
  await h.event('turn.start', { turnId: 't2', text: 'Synthetic task.' });
  await drain(h.step({ ...step, turnId: 't2' }));
  const encode = TextEncoder.prototype.encode;
  let failed = false;
  // The first whole record measured from here on is the one taking the turn.
  t.mock.method(TextEncoder.prototype, 'encode', function (value) {
    if (!failed && value.startsWith('{"version":')) {
      failed = true;
      throw new Error('CANARY_APPEND_FAILURE');
    }
    return encode.call(this, value);
  });
  await h.event('turn.complete', { turnId: 't2' });
  assert.equal(failed, true);
  assert.equal(usableTrace(record(h)), false);
  await turn(h, 't3');
  const trace = record(h);
  assert.equal(ends(trace), 2);
  assert.equal(trace.lostWrites, 1);
  assert.ok(trace.incomplete.includes('lost-write'));
  assert.ok(trace.incomplete.includes('recorder-error'));
  assert.equal(usableTrace(trace), false);
});

test('a reply the loop took is recorded as answered even when reading the holds afterwards fails', async () => {
  const h = setup();
  await begin(h);
  await turn(h, 't1');
  const agent = { ...step, agentId: 'a1', model: 'claude-haiku-5-5' };
  await drain(h.step({ ...agent, turnId: 'a1-t' }, { usage: undefined }));
  await h.event('classic.StopFailure', { hook_event_name: 'StopFailure', error: 'overloaded', agent_id: 'a1' });
  assert.deepEqual(Object.keys(h.loop().held), [agent.model]);
  // The agent's successful reply lands while the main step is deciding, so its clear waits for the main write.
  let release = () => {};
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let entered = () => {};
  const reached = new Promise((resolve) => {
    entered = resolve;
  });
  let gated = false;
  h.messages(async () => {
    if (!gated) {
      gated = true;
      entered();
      await gate;
    }
    return [user('Synthetic task.')];
  });
  await h.event('turn.start', { turnId: 't2', text: 'Synthetic task.' });
  const main = drain(h.step({ ...step, turnId: 't2' }));
  await reached;
  await drain(h.step({ ...agent, turnId: 'a1-t2' }));
  let fail = false;
  let threw = false;
  const { set } = h.$.state;
  h.$.state.set = async (ref, value, options) => {
    const result = await set(ref, value, options);
    // The write that carries the cleared hold is the main reply's.
    if (ref.key === 'loops' && !Object.keys(value.held ?? {}).length) fail = true;
    return result;
  };
  const { get } = h.$.store;
  h.$.store.get = (key) => {
    if (fail && key.startsWith(HOLDS_PREFIX)) {
      threw = true;
      throw new Error('holds read failed');
    }
    return get(key);
  };
  release();
  await main.catch(() => {});
  fail = false;
  await h.event('turn.complete', { turnId: 't2' });
  assert.equal(threw, true);
  const replies = record(h).events.filter((event) => event.type === 'response');
  assert.deepEqual(
    replies.map((reply) => reply.unanswered ?? false),
    [false, false],
  );
});

test('a step that passes through on a routing failure leaves the trace incomplete', async () => {
  const h = setup();
  await begin(h);
  await h.event('turn.start', { turnId: 't1', text: 'Synthetic task.' });
  const read = h.$.settings.read;
  h.$.settings.read = async () => {
    throw new Error('routing settings failure');
  };
  await drain(h.step(step));
  assert.deepEqual(h.requests, [step]);
  await h.event('turn.complete', { turnId: 't1' });
  h.$.settings.read = read;
  await turn(h, 't2');
  assert.equal(usableTrace(record(h)), false);
  assert.ok(record(h).incomplete.includes('gap'));
});

test('pins/mode/off-on/config changes and compaction carry explicit replay boundaries', async () => {
  const h = setup();
  await begin(h);
  await turn(h);
  await h.event('command.run', { command: 'router', args: 'mode quality' });
  await h.event('command.run', { command: 'router', args: 'pin high' });
  await turn(h, 'pinned');
  await h.event('command.run', { command: 'router', args: 'off' });
  await turn(h, 'manual');
  await h.event('command.run', { command: 'router', args: 'on' });
  await h.event('session.compact', { trigger: 'auto' });
  await turn(h, 'after-compact');
  const events = record(h).events;
  assert.ok(events.some((e) => e.type === 'control' && e.pin === 'high'));
  assert.ok(events.some((e) => e.type === 'control' && !e.enabled));
  assert.ok(events.some((e) => e.type === 'request' && e.mode === 'manual'));
  assert.ok(events.some((e) => e.type === 'config' && e.config.routingMode.mode === 'quality'));
  assert.ok(events.some((e) => e.type === 'reset' && e.cause === 'compact'));
  assert.equal(usableTrace(record(h)), true);
});

test('an export that would pass 3 MiB goes to a file of its own and leaves the earlier one as it was', async () => {
  const h = setup();
  await begin(h);
  await turn(h);
  const sample = h.preferences.get(`${TRACE_PREFIX}s1`);
  const count = Math.ceil((3 * 1024 * 1024) / traceBytes(sample));
  const sessions = Object.fromEntries(Array.from({ length: count }, (_, i) => [`${TRACE_PREFIX}archive-${i}`, sample]));
  const path = '/fixture/team/router-traces.json';
  const saved = JSON.stringify({ version: 1, sessions });
  h.files.set(path, saved);
  const { text } = await h.event('command.run', { command: 'router', args: 'trace export' });
  assert.match(text, /^Exported 1 .*router-traces-.*\.json/);
  assert.equal(h.files.get(path), saved);
});

test('a trace export right after a turn includes that turn’s queued trace', async () => {
  const h = setup();
  await begin(h);
  h.$.clock.after = () => ({ cancel: () => {} });
  await turn(h);
  assert.match((await h.event('command.run', { command: 'router', args: 'trace export' })).text, /Exported 1 /);
  const exported = JSON.parse(h.files.get('/fixture/team/router-traces.json'));
  assert.equal(ends(readTrace(exported.sessions[`${TRACE_PREFIX}s1`])), 1);
});

test('a trace export after Delete history leaves out the traces it deleted, before its background delete runs too', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 10, 25, 12).getTime() });
  const h = setup();
  await begin(h);
  await turn(h);
  h.preferences.set(`${TRACE_PREFIX}other`, structuredClone(record(h)));
  t.mock.timers.tick(1000);
  h.$.clock.after = () => ({ cancel: () => {} });
  await press(h, 'tab-usage');
  await press(h, 'delete-history');
  await press(h, 'delete-confirm');
  assert.equal(record(h), undefined);
  assert.ok(record(h, 'other'), 'another session’s trace deleted inside the press');
  assert.match((await h.event('command.run', { command: 'router', args: 'trace export' })).text, /Exported 0 /);
});

test('a trace recorded after Delete history cannot make an older export of the session usable again', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 10, 25, 12) });
  const h = setup();
  const path = '/fixture/team/router-traces.json';
  const exportTrace = async () => {
    await h.event('command.run', { command: 'router', args: 'trace export' });
    return JSON.parse(h.files.get(path));
  };
  const usable = (...exports) => evaluateReplay(exports).coverage.exportCohort.usableSessions;
  await begin(h);
  await turn(h);
  const before = await exportTrace();
  t.mock.timers.tick(1000);
  await press(h, 'tab-usage');
  await press(h, 'delete-history');
  await press(h, 'delete-confirm');
  t.mock.timers.tick(1000);
  await turn(h, 't2', [user('one'), assistant('reply'), user('two')]);
  assert.deepEqual([usable(before), usable(await exportTrace())], [1, 0]);
  // A separate file after the reset carries the same boundary into offline replay, in either order.
  h.files.delete(path);
  const separate = await exportTrace();
  assert.deepEqual([usable(before, separate), usable(separate, before)], [0, 0]);
});

test('a shadow turn’s trace is written after turn.complete returns, and session.end writes one still waiting', async () => {
  const h = setup();
  await begin(h);
  const later = [];
  h.$.clock.after = (_ms, fn) => {
    later.push(fn);
    return { cancel: () => {} };
  };
  await turn(h);
  assert.equal(record(h)?.events.some((event) => event.type === 'end') ?? false, false);
  await h.event('session.end', { reason: 'exit' });
  assert.equal(record(h).events.filter((event) => event.type === 'end').length, 1);
  assert.equal(record(h).incomplete.includes('aborted'), false);
});

test('a shadow turn’s end reads the trace records, not the whole store, once the store is measured', async () => {
  const preferences = new Map(Array.from({ length: 300 }, (_, i) => [`mode:old-${i}`, 'auto']));
  const h = setup({}, preferences);
  await begin(h);
  await turn(h);
  const reads = [];
  const get = h.$.store.get;
  h.$.store.get = async (key) => {
    reads.push(key);
    return get(key);
  };
  await turn(h, 't2');
  assert.equal(reads.filter((key) => key.startsWith('mode:old-')).length, 0);
  assert.equal(record(h).events.filter((event) => event.type === 'end').length, 2);
});

// A different long model list on every read: nothing the recorder can leave out, so a session fills quickly.
function growingSettings(h) {
  let reads = 0;
  h.$.settings.read = async () => {
    reads++;
    const extra = Array.from({ length: 3000 + (reads % 2) }, (_, i) => `synthetic-model-${reads}-${i}`);
    return { availableModels: ['haiku', 'sonnet', 'opus', ...extra] };
  };
}

test('a long single tool turn discards its entire batch and retains capped coverage, not a half-turn', async () => {
  const h = shadowHarness();
  await begin(h);
  await turn(h, 'first');
  const before = record(h).events;
  growingSettings(h);
  await h.event('turn.start', { turnId: 'long', text: 'Synthetic task.' });
  for (let i = 0; i < 12; i++) await drain(h.step({ ...step, turnId: 'long', index: i, messageCount: 2 }));
  await h.event('turn.complete', { turnId: 'long' });
  assert.deepEqual(record(h).events, before);
  assert.equal(record(h).capped.turns, 1);
  assert.ok(record(h).capped.events >= 25);
  assert.equal(usableTrace(record(h)), true);
  await turn(h, 'later');
  assert.deepEqual(record(h).events, before, 'a capped trace records no later turn');
  assert.equal(JSON.stringify(record(h)).includes('Synthetic task'), false);
});

test('an unfinished turn is a hole only when something was recorded behind it', () =>
  eachRow(
    [
      ['a recorded turn before the one that caps the trace', true],
      ['only the turn that caps the trace', false],
    ],
    ([name, recordedBehind]) => `an unfinished turn followed by ${name} ${recordedBehind ? 'is a hole' : 'is no hole'}`,
    async ([, recordedBehind]) => {
      const h = shadowHarness();
      await begin(h);
      await turn(h, 'first');
      await h.event('turn.start', { turnId: 'open', text: 'Synthetic task.' });
      await drain(h.step({ ...step, turnId: 'open' }));
      if (recordedBehind) await turn(h, 'behind');
      assert.equal(record(h).capped, null);
      // A model list larger than the session budget: this turn alone caps the record.
      const availableModels = Array.from({ length: 25_000 }, (_, i) => `synthetic-model-${i}`);
      h.$.settings.read = async () => ({ availableModels: ['haiku', 'sonnet', 'opus', ...availableModels] });
      await turn(h, 'capping');
      assert.equal(record(h).capped.turns, 1);
      await h.event('session.end', { reason: 'exit' });
      assert.equal(usableTrace(record(h)), !recordedBehind);
    },
  ));

test('turns whose queued trace flushes run after a reset in another session keep none of their earlier events', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 10, 25, 12).getTime() });
  const h = setup();
  await begin(h);
  await turn(h);
  const later = [];
  h.$.clock.after = (_ms, fn) => {
    later.push(fn);
    return { cancel: () => {} };
  };
  await turn(h, 't2');
  await turn(h, 't3');
  t.mock.timers.tick(1000);
  h.preferences.set('savings:reset:v1', Date.now());
  t.mock.timers.tick(1000);
  while (later.length) await later.shift()();
  const trace = record(h);
  assert.ok(trace.startedAt >= h.preferences.get('savings:reset:v1'));
  assert.deepEqual(trace.events, []);
});

test('a flush takes in a record another writer stored, and marks the two as conflicting', async () => {
  const h = setup();
  await begin(h);
  await turn(h);
  const own = record(h);
  const reset = { type: 'reset', at: own.updatedAt, cause: 'compact', loop: {} };
  h.preferences.set(`${TRACE_PREFIX}s1`, storedTrace(appendTrace(own, [reset], own.updatedAt)));
  await turn(h, 't2', [user('one'), assistant('reply'), user('two')]);
  const merged = record(h);
  assert.equal(merged.events.filter((event) => event.type === 'reset').length, 1);
  assert.equal(ends(merged), 2);
  assert.ok(merged.incomplete.includes('conflict'));
});

test('an unreadable record stays as it is, and the session records its new events beside it', async () => {
  const unreadable = { version: 99 };
  const main = `${TRACE_PREFIX}s1`;
  const aside = (h) => readTrace(h.preferences.get(`${main}:aside`));

  // It appears while the session records: nothing held is lost.
  const h = setup();
  await begin(h);
  await turn(h);
  h.preferences.set(main, unreadable);
  await turn(h, 't2', [user('one'), assistant('reply'), user('two')]);
  assert.deepEqual(h.preferences.get(main), unreadable);
  assert.equal(ends(aside(h)), 2);
  const exported = await h.event('command.run', { command: 'router', args: 'trace export' });
  assert.match(exported.text, /Exported 1 .*Skipped 1 unreadable/);
  assert.deepEqual(Object.keys(JSON.parse(h.files.get('/fixture/team/router-traces.json')).sessions), [main]);

  // It is there when a later process of the session starts, and again for the one after that.
  for (const id of ['t3', 't4']) {
    const next = setup({}, h.preferences);
    await begin(next);
    await turn(next, id, [user('one'), assistant('reply'), user('two')]);
    assert.deepEqual(next.preferences.get(main), unreadable);
    assert.equal(ends(aside(next)), 2);
    assert.equal(aside(next).capped.turns, id === 't3' ? 1 : 2);
  }

  // With no record beside it yet, the new one says the history before it is missing.
  const fresh = setup({}, new Map([[main, unreadable]]));
  await begin(fresh);
  await turn(fresh);
  assert.equal(ends(aside(fresh)), 1);
  assert.ok(aside(fresh).incomplete.includes('resume'));
});

test('an unreadable record still counts against the trace budget, so another record is evicted for it', async () => {
  const main = `${TRACE_PREFIX}s1`;
  const other = `${TRACE_PREFIX}other`;
  const padding = 'x'.repeat(TRACE_BUDGET_BYTES * 0.6);
  const stored = (updatedAt, events) => ({ version: 3, startedAt: updatedAt, updatedAt, events, padding });
  // The oldest record, and one past retention.
  for (const age of [2000, TRACE_RETAIN_MS + 1000]) {
    const unreadable = stored(Date.now() - age, [{ type: 'from-a-newer-version' }]);
    const h = setup(
      {},
      new Map([
        [main, unreadable],
        [other, stored(Date.now() - 1000, [])],
      ]),
    );
    await begin(h);
    await turn(h);
    assert.deepEqual(h.preferences.get(main), unreadable);
    assert.equal(h.preferences.has(other), false);
    assert.equal(ends(readTrace(h.preferences.get(`${main}:aside`))), 1);
  }
});
