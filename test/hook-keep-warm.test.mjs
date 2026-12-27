import assert from 'node:assert/strict';
import test from 'node:test';
import { addTurnRow, DECISIONS_PREFIX, MAX_TURN_ROWS } from '../lib/decisions.mjs';
import { dayKey } from '../lib/usage.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, press, step, texts } from './harness.mjs';
import { jevResponse } from './helpers.mjs';
import { eachRow } from './table.mjs';

const HIGH = jevResponse('high', { micro: 0, low: 0, medium: 0.05, high: 0.95, uncertain: 0 }, 0.2);
const START = Date.parse('2026-11-16T10:00:00Z');
// The record's days are local ones.
const DAY = dayKey(START);
const MINUTE = 60_000;
const PREFIX = { input_tokens: 500, cache_read_input_tokens: 78_000, cache_creation_input_tokens: 2000 };
// As measured: the ping reads up to an earlier cache mark and sends the rest uncached.
const READ = { input_tokens: 2520, cache_read_input_tokens: 78_000, cache_creation_input_tokens: 0, output_tokens: 4 };

// One routed main reply that left an 80K prefix in a five-minute cache, and timers that wait for the test.
async function replied(
  t,
  { config, env = {}, usage = {}, fork = () => ({ isAnswered: true, text: 'ok', usage: READ }), streaming } = {},
) {
  t.mock.timers.enable({ apis: ['Date'], now: START });
  const h = harness(JEV_KEY);
  if (config) h.files.set(CONFIG, JSON.stringify(config));
  h.env.set('CLAUDE_CODE_PROMPT_CACHE_TTL', '5m');
  for (const [name, value] of Object.entries(env)) h.env.set(name, value);
  answering(h, HIGH);
  const forks = [];
  h.fork((request) => {
    forks.push(request);
    return fork(request);
  });
  await h.event('session.start', { cwd: '/fixture' });
  await h.submit({ text: 'Task.', origin: { kind: 'composer' }, wait: false }, () =>
    h.event('turn.start', { turnId: 't1', text: 'Task.' }),
  );
  // `streaming` runs while the reply is still on its way.
  const early = streaming && h.holdTimers();
  await drain(
    h.step({ ...step, turnId: 't1' }, (request) => {
      streaming?.(h);
      return { stopReason: 'tool_use', usage: { model: request.model, ...PREFIX, output_tokens: 500, ...usage } };
    }),
  );
  const timers = early || h.holdTimers();
  // Fires the waiting ping at its own time; false when none waits.
  const fire = async () => {
    const timer = timers.shift();
    if (!timer) return false;
    t.mock.timers.tick(timer.ms);
    await timer();
    return true;
  };
  return { h, forks, timers, fire };
}

const during = (h, body, input = { tool: 'Bash' }) => h.tool(input, body);
const rows = (h) => h.preferences.get(`${DECISIONS_PREFIX}s1`)?.rows ?? [];
const pinged = (h) => h.preferences.get('usage:v1:s1')?.days[DAY]?.pings;
const settle = () => new Promise(setImmediate);
const nextStep = (h, index, usage = null) =>
  drain(h.step({ ...step, turnId: 't1', index, messageCount: 1 + 2 * index }, { stopReason: 'tool_use', usage }));
const lastAt = (h) => Math.max(...Object.values(h.loop().models).map((state) => state.lastAt));

test('a long tool keeps the cache warm once per lifetime, at a cost Router records', async (t) => {
  const { h, forks, timers, fire } = await replied(t);
  const routed = h.requests.length;
  let pingsUsd;
  await during(h, async () => {
    assert.deepEqual(
      timers.map((timer) => timer.ms),
      [4 * MINUTE],
    );
    await fire();
    await fire();
    pingsUsd = h.preferences.get('usage:v1:s1').days[DAY].pings;
    return { result: 'done' };
  });
  assert.equal(forks.length, 2);
  assert.match(forks[0].prompt, /do not call any tool/i);
  assert.equal(timers.length, 0, 'the tool ended, so no ping waits');
  assert.equal(h.requests.length, routed, 'a ping is no routed request');
  const [count, usd] = pingsUsd['claude-opus-5-6'];
  assert.equal(count, 2);
  assert.ok(usd > 0);
  // The next step knows the lifetime restarted at the second ping, for the part it read and no more; this one brings
  // no reply of its own.
  await drain(h.step({ ...step, turnId: 't1', index: 1, messageCount: 3 }, { stopReason: 'tool_use', usage: null }));
  assert.equal(lastAt(h), START + 8 * MINUTE);
  assert.equal(Math.max(...Object.values(h.loop().models).map((state) => state.prefixTokens)), 78_000);
  // The part no ping read still ends with the lifetime the reply started, and the cash cap counts it from then.
  assert.deepEqual(
    Object.values(h.loop().models).map((state) => state.restAt),
    [START],
  );
  await h.event('turn.complete', { turnId: 't1' });
  const listing = await h.event('command.run', { command: 'router', args: 'decisions' });
  assert.match(listing.text, /ping +keep-warm +claude-opus\S+ +≈\$[\d.]+ +2 pings until/);
  assert.equal(h.preferences.get(`${DECISIONS_PREFIX}s1`).rows.filter((row) => row.kind === 'ping').length, 1);
  // Its own line in the pane, inside the total.
  assert.match(texts(await h.render()).join('\n'), /keep-warm/i);
});

test('a ping after a substituted reply renews no other model’s cache', async (t) => {
  const { h, fire } = await replied(t);
  t.mock.timers.tick(3 * MINUTE);
  const substituted = { model: 'claude-sonnet-5-6', ...PREFIX, output_tokens: 500 };
  const next = { ...step, turnId: 't1', index: 1, messageCount: 3 };
  await drain(h.step(next, { stopReason: 'tool_use', usage: substituted }));
  await during(h, async () => {
    assert.equal(await fire(), true);
    return { result: 'done' };
  });
  await drain(h.step({ ...next, index: 2, messageCount: 5 }, { stopReason: 'tool_use', usage: null }));
  assert.equal(lastAt(h), START);
});

test('a tool that starts while its reply still streams is kept warm', async (t) => {
  const tool = Promise.withResolvers();
  let running;
  const { forks, fire } = await replied(t, {
    streaming: (h) => {
      running = during(h, () => tool.promise);
    },
  });
  await new Promise(setImmediate);
  assert.equal(await fire(), true);
  assert.equal(forks.length, 1);
  tool.resolve({ result: 'done' });
  await running;
});

test('pings pause while the person is asked and resume after', (t) =>
  eachRow(
    [
      {
        name: 'a permission prompt in a subagent, then the asked tool',
        ask: (h) => h.event('classic.PermissionRequest', { tool_name: 'Bash', agent_id: 'a1' }),
        answer: (h, check) => during(h, check, { tool: 'Bash', agentId: 'a1' }),
      },
      {
        name: 'an MCP server’s question, then the answer',
        ask: (h) => h.event('classic.Elicitation', { mcp_server_name: 'db', message: 'Which one?' }),
        answer: async (h, check) => {
          await h.event('classic.ElicitationResult', { mcp_server_name: 'db', action: 'accept' });
          await check();
        },
      },
    ],
    ({ name }) => name,
    async ({ ask, answer }) => {
      t.mock.timers.reset();
      const { h, forks, timers, fire } = await replied(t);
      await during(
        h,
        async () => {
          await ask(h);
          // The timer armed before the question was cancelled: firing it sends nothing.
          await fire();
          assert.equal(forks.length, 0);
          assert.equal(timers.length, 0);
          await answer(h, async () => {
            assert.equal(await fire(), true);
          });
          return { result: 'done' };
        },
        { tool: 'Agent' },
      );
      assert.equal(forks.length, 1);
    },
  ));

test('a fork’s summed counters are not priced as one long prompt', async (t) => {
  // Two requests of 60K each: together above Haiku's 100K long-context line, neither of them.
  const usage = { input_tokens: 12_600, cache_read_input_tokens: 107_200, cache_creation_input_tokens: 5300 };
  const { h, fire } = await replied(t, {
    usage: { model: 'claude-haiku-5-5', cache_read_input_tokens: 56_000 },
    fork: () => ({ isAnswered: true, text: 'ok', usage: { ...usage, output_tokens: 380 } }),
  });
  await during(h, async () => {
    await fire();
    return { result: 'done' };
  });
  const [, usd] = pinged(h)['claude-haiku-5-5'];
  assert.ok(usd < 0.005, `$${usd}`);
});

test('pinging stops before it costs as much as the rewrite it saves', (t) =>
  eachRow(
    [
      // 78K renewed on a five-minute cache saves 1.2x input; each ping reads it at 0.05x and sends 2.5K at 1x.
      { name: 'a short uncached rest', pings: 14 },
      // What the last request wrote is the estimate of the uncached rest, and then each ping really sends it.
      {
        name: 'a large uncached rest',
        usage: { cache_read_input_tokens: 53_000, cache_creation_input_tokens: 14_000 },
        fork: () => ({
          isAnswered: true,
          text: 'ok',
          usage: { ...READ, input_tokens: 14_000, cache_read_input_tokens: 53_000 },
        }),
        pings: 3,
      },
      // Estimated to cost more than it saves, so none goes out.
      {
        name: 'more written than read',
        usage: { cache_read_input_tokens: 22_000, cache_creation_input_tokens: 56_000 },
        pings: 0,
      },
      // The estimate allows the first; what that one really cost stops the next.
      {
        name: 'a ping dearer than estimated',
        fork: () => ({ isAnswered: true, text: 'ok', usage: { ...READ, input_tokens: 60_000 } }),
        pings: 1,
      },
    ],
    ({ name }) => name,
    async ({ usage, fork, pings }) => {
      t.mock.timers.reset();
      const { h, forks, fire } = await replied(t, { usage, fork });
      await during(h, async () => {
        for (let i = 0; i < 40 && (await fire()); i += 1);
      });
      assert.equal(forks.length, pings);
    },
  ));

test('a ping that fails or reads no cache is the last one', (t) =>
  eachRow(
    [
      {
        name: 'too little read',
        fork: () => ({ isAnswered: true, text: 'ok', usage: { ...READ, cache_read_input_tokens: 9000 } }),
      },
      {
        name: 'mostly uncached',
        fork: () => ({
          isAnswered: true,
          text: 'ok',
          usage: { ...READ, input_tokens: 50_000, cache_read_input_tokens: 30_000 },
        }),
      },
      {
        // A miss on the first of two requests, then a read of what it wrote: the price stops it.
        name: 'a large cache write',
        fork: () => ({
          isAnswered: true,
          text: 'ok',
          usage: { ...READ, cache_read_input_tokens: 90_000, cache_creation_input_tokens: 68_000 },
        }),
      },
      { name: 'API error', fork: () => ({ isAnswered: false, reason: 'api-error' }) },
      {
        name: 'engine refusal',
        fork: () => {
          throw new Error('refused');
        },
      },
    ],
    ({ name }) => name,
    async ({ fork }) => {
      t.mock.timers.reset();
      const { h, forks, timers, fire } = await replied(t, { fork });
      await during(h, async () => {
        await fire();
        assert.equal(timers.length, 0);
      });
      await during(h, async () => assert.equal(timers.length, 0));
      assert.equal(forks.length, 1);
    },
  ));

test('no ping waits where none can pay or the person is asked', (t) =>
  eachRow(
    [
      { name: 'setting off', options: { config: { keepWarm: 'off' } } },
      { name: 'small prefix', options: { usage: { cache_read_input_tokens: 5000 } } },
      { name: 'no cache used', options: { usage: { cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } },
      {
        name: 'no output price',
        options: {
          config: {
            models: {
              mine: {
                id: 'claude-sonnet-5-9',
                input: 3,
                cacheRead: 0.15,
                contextWindow: 200_000,
                billing: 'plan',
                efforts: ['low'],
                cache: { effortScope: 'shared' },
              },
            },
          },
          usage: { model: 'claude-sonnet-5-9' },
        },
      },
      { name: 'a cache for each effort', options: { env: { CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: '1' } } },
      {
        name: 'a lifetime no longer than the lead',
        options: {
          config: {
            models: {
              mine: {
                id: 'claude-sonnet-5-9',
                input: 3,
                output: 15,
                cacheRead: 0.15,
                contextWindow: 200_000,
                billing: 'plan',
                efforts: ['low'],
                cache: { effortScope: 'shared', ttlMs: { '5m': 60_000, '1h': 3_600_000 } },
              },
            },
          },
          usage: { model: 'claude-sonnet-5-9' },
        },
      },
      { name: 'not a Claude model', options: { usage: { model: 'kimi-k3' } } },
      { name: 'a question for the person', tool: { tool: 'AskUserQuestion' } },
      { name: 'a subagent’s tool', tool: { tool: 'Bash', agentId: 'a1' } },
      { name: 'routing off', off: true },
      { name: 'a lapsed cache', late: true },
    ],
    ({ name }) => name,
    async ({ options, tool, off, late }) => {
      t.mock.timers.reset();
      const { h, forks, timers } = await replied(t, options);
      if (off) await h.event('command.run', { command: 'router', args: 'off' });
      if (late) t.mock.timers.tick(6 * MINUTE);
      await during(h, async () => assert.equal(timers.length, 0), tool);
      assert.equal(forks.length, 0);
    },
  ));

// A tool that asks does not run yet, so whatever runs beside it is at work.
test('the main thread’s permission prompt does not pause pings for its running tool', async (t) => {
  const { h, forks, fire } = await replied(t);
  await during(
    h,
    async () => {
      await h.event('classic.PermissionRequest', { tool_name: 'WebFetch' });
      assert.equal(await fire(), true);
    },
    { tool: 'Agent' },
  );
  assert.equal(forks.length, 1);
});

test('pings stay paused until the thread that asked is done', (t) =>
  eachRow(
    [
      {
        name: 'another agent’s tool during a permission prompt',
        ask: (h) => h.event('classic.PermissionRequest', { tool_name: 'Edit', agent_id: 'a1' }),
        other: (h) => during(h, async () => {}, { tool: 'Bash', agentId: 'a2' }),
        answer: (h) =>
          drain(h.step({ ...step, turnId: 'a1-turn', agentId: 'a1' }, { stopReason: 'end_turn', usage: null })),
      },
      {
        name: 'the same agent’s other tool during a permission prompt',
        ask: (h) => h.event('classic.PermissionRequest', { tool_name: 'WebFetch', agent_id: 'a1' }),
        other: (h) => during(h, async () => {}, { tool: 'mcp__db__query', agentId: 'a1' }),
        answer: (h) =>
          drain(h.step({ ...step, turnId: 'a1-turn', agentId: 'a1' }, { stopReason: 'end_turn', usage: null })),
      },
      {
        name: 'the first of two permission prompts answered',
        ask: async (h) => {
          await h.event('classic.PermissionRequest', { tool_name: 'Bash', agent_id: 'a1' });
          await h.event('classic.PermissionRequest', { tool_name: 'mcp__db__query', agent_id: 'a1' });
        },
        other: (h) => during(h, async () => {}, { tool: 'Bash', agentId: 'a1' }),
        answer: (h) => during(h, async () => {}, { tool: 'mcp__db__query', agentId: 'a1' }),
      },
      {
        name: 'another tool during an MCP question',
        ask: (h) => h.event('classic.Elicitation', { mcp_server_name: 'db' }),
        other: (h) => during(h, async () => {}, { tool: 'Bash', agentId: 'a2' }),
        answer: (h) => h.event('classic.ElicitationResult', { mcp_server_name: 'db', action: 'accept' }),
      },
      {
        name: 'the first of two MCP questions answered',
        ask: async (h) => {
          await h.event('classic.Elicitation', { mcp_server_name: 'db' });
          await h.event('classic.Elicitation', { mcp_server_name: 'web' });
        },
        other: (h) => h.event('classic.ElicitationResult', { mcp_server_name: 'db', action: 'accept' }),
        answer: (h) => h.event('classic.ElicitationResult', { mcp_server_name: 'web', action: 'cancel' }),
      },
    ],
    ({ name }) => name,
    async ({ ask, other, answer }) => {
      t.mock.timers.reset();
      const { h, timers } = await replied(t);
      await during(
        h,
        async () => {
          await ask(h);
          timers.length = 0;
          await other(h);
          assert.equal(timers.length, 0);
          await answer(h);
          // A subagent's step raises no tool event, so the next one of the main thread's tools arms the timer.
          await during(h, async () => assert.equal(timers.length, 1));
        },
        { tool: 'Agent' },
      );
    },
  ));

test('a ping that returns after its turn moved on still leaves one row beside the end row', (t) =>
  eachRow(
    [
      {
        name: 'while the turn completes',
        finish: async (h, resolve) => {
          const done = h.event('turn.complete', { turnId: 't1' });
          resolve();
          await done;
        },
      },
      {
        name: 'after the next step and the turn',
        finish: async (h, resolve) => {
          await nextStep(h, 1);
          await h.event('turn.complete', { turnId: 't1' });
          resolve();
        },
      },
    ],
    ({ name }) => name,
    async ({ finish }) => {
      t.mock.timers.reset();
      const out = Promise.withResolvers();
      const { h, timers } = await replied(t, { fork: () => out.promise });
      let sent;
      await during(h, async () => {
        t.mock.timers.tick(timers[0].ms);
        sent = timers.shift()();
        await settle();
      });
      await finish(h, () => out.resolve({ isAnswered: true, text: 'ok', usage: READ }));
      await sent;
      await settle();
      const kinds = rows(h).map((row) => row.kind);
      assert.deepEqual(
        [kinds.filter((kind) => kind === 'ping').length, kinds.filter((kind) => kind === 'end').length],
        [1, 1],
      );
    },
  ));

test('an answered ping with no price is the last one and is not counted as free', async (t) => {
  const { output_tokens: _, ...unpriced } = READ;
  const { h, forks, timers, fire } = await replied(t, {
    fork: () => ({ isAnswered: true, text: 'ok', usage: unpriced }),
  });
  await during(h, async () => {
    await fire();
    assert.equal(timers.length, 0);
  });
  await h.event('turn.complete', { turnId: 't1' });
  assert.equal(forks.length, 1);
  const row = rows(h).find((one) => one.kind === 'ping');
  assert.deepEqual([row.usd, row.err], [null, 'unknown price']);
});

test('a fork of two requests renews no more than one of them read', async (t) => {
  const usage = { input_tokens: 70_000, cache_read_input_tokens: 90_000, cache_creation_input_tokens: 0 };
  const { h, fire } = await replied(t, {
    fork: () => ({ isAnswered: true, text: 'ok', usage: { ...usage, output_tokens: 8 } }),
  });
  await during(h, async () => void (await fire()));
  await nextStep(h, 1);
  assert.equal(Math.max(...Object.values(h.loop().models).map((state) => state.prefixTokens)), 45_000);
});

test('two misses in a row end the pings for the session', async (t) => {
  let answered = false;
  const { h, forks, timers, fire } = await replied(t, {
    fork: () => (answered ? { isAnswered: true, text: 'ok', usage: READ } : { isAnswered: false, reason: 'api-error' }),
  });
  const reply = (index) => nextStep(h, index, { model: 'claude-opus-5-6', ...PREFIX, output_tokens: 500 });
  const tool = () => during(h, async () => void (await fire()));
  // A miss, an answer, then two misses: only the last two are in a row.
  for (const [index, ok] of [false, true, false, false].entries()) {
    answered = ok;
    if (index) await reply(index);
    await tool();
    timers.length = 0;
  }
  const sent = forks.length;
  await reply(4);
  await during(h, async () => assert.equal(timers.length, 0));
  assert.equal(forks.length, sent);
});

test('a wait keeps the cache lifetime its reply was made with', async (t) => {
  const { h, timers } = await replied(t);
  h.env.set('CLAUDE_CODE_PROMPT_CACHE_TTL', '1h');
  await during(h, async () =>
    assert.deepEqual(
      timers.map((timer) => timer.ms),
      [4 * MINUTE],
    ),
  );
});

test('a ping out while the history is deleted leaves no row and no cost', async (t) => {
  const out = Promise.withResolvers();
  const { h, timers } = await replied(t, { fork: () => out.promise });
  let sent;
  await during(h, async () => {
    t.mock.timers.tick(timers[0].ms);
    sent = timers.shift()();
    await settle();
  });
  await h.event('command.run', { command: 'router', args: '' });
  for (const key of ['tab-usage', 'delete-history', 'delete-confirm']) await press(h, key);
  out.resolve({ isAnswered: true, text: 'ok', usage: READ });
  await sent;
  await h.event('turn.complete', { turnId: 't1' });
  assert.equal(rows(h).filter((row) => row.kind === 'ping').length, 0);
  assert.equal(pinged(h), undefined);
});

test('ping rows push no decision out, and a stopped or other-model wait keeps its own', () => {
  const full = Array.from({ length: MAX_TURN_ROWS }, (_, at) => ({ at, kind: 'review', route: `r${at}` }));
  const ping = (at, model = 'a', err = null) => ({ at, kind: 'ping', model, usd: 1, err });
  const one = addTurnRow(full, ping(20));
  assert.equal(one.length, MAX_TURN_ROWS + 1);
  const later = addTurnRow(one, { at: 21, kind: 'review', route: 'z' });
  assert.equal(later.filter((row) => row.kind !== 'ping').length, MAX_TURN_ROWS);
  const merged = addTurnRow(later, ping(22));
  assert.deepEqual(
    merged.filter((row) => row.kind === 'ping').map((row) => [row.n, row.usd]),
    [[2, 2]],
  );
  const stopped = addTurnRow([ping(1, 'a', 'failed')], ping(2));
  assert.deepEqual([stopped.length, stopped[0].err], [2, 'failed']);
  assert.equal(addTurnRow([ping(1)], ping(2, 'b')).length, 2);
});
