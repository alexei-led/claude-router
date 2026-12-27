import assert from 'node:assert/strict';
import test from 'node:test';
import { DECISIONS_PREFIX } from '../lib/decisions.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, step, texts } from './harness.mjs';
import { jevResponse } from './helpers.mjs';
import { eachRow } from './table.mjs';

const HIGH = jevResponse('high', { micro: 0, low: 0, medium: 0.05, high: 0.95, uncertain: 0 }, 0.2);
const START = Date.parse('2026-11-16T10:00:00Z');
const MINUTE = 60_000;
const PREFIX = { input_tokens: 500, cache_read_input_tokens: 78_000, cache_creation_input_tokens: 2000 };
// As measured: the ping reads up to an earlier cache mark and sends the rest uncached.
const READ = { input_tokens: 2520, cache_read_input_tokens: 78_000, cache_creation_input_tokens: 0, output_tokens: 4 };

// One routed main reply that left an 80K prefix in a five-minute cache, and timers that wait for the test.
async function replied(
  t,
  { config, usage = {}, fork = () => ({ isAnswered: true, text: 'ok', usage: READ }), streaming } = {},
) {
  t.mock.timers.enable({ apis: ['Date'], now: START });
  const h = harness(JEV_KEY);
  if (config) h.files.set(CONFIG, JSON.stringify(config));
  h.env.set('CLAUDE_CODE_PROMPT_CACHE_TTL', '5m');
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
    pingsUsd = h.preferences.get('usage:v1:s1').days['2026-11-16'].pings;
    return { result: 'done' };
  });
  assert.equal(forks.length, 2);
  assert.match(forks[0].prompt, /do not call any tool/i);
  assert.equal(timers.length, 0, 'the tool ended, so no ping waits');
  assert.equal(h.requests.length, routed, 'a ping is no routed request');
  assert.equal(pingsUsd[0], 2);
  assert.ok(pingsUsd[1] > 0);
  // The next step knows the lifetime restarted at the second ping, for the part it read and no more; this one brings
  // no reply of its own.
  await drain(h.step({ ...step, turnId: 't1', index: 1, messageCount: 3 }, { stopReason: 'tool_use', usage: null }));
  assert.equal(lastAt(h), START + 8 * MINUTE);
  assert.equal(Math.max(...Object.values(h.loop().models).map((state) => state.prefixTokens)), 78_000);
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
        name: 'a permission prompt in a subagent, then its next tool',
        ask: (h) => h.event('classic.PermissionRequest', { tool_name: 'Edit' }),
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
  const [, usd] = h.preferences.get('usage:v1:s1').days['2026-11-16'].pings;
  assert.ok(usd < 0.005, `$${usd}`);
});

test('pinging stops before it costs as much as the rewrite it saves', (t) =>
  eachRow(
    [
      // 78K renewed on a five-minute cache saves 1.2x input; each ping reads it at 0.05x and sends 2.5K at 1x.
      { name: 'a short uncached rest', least: 10, most: 25 },
      // What the last request wrote is the estimate of the uncached rest, and then each ping really sends it.
      {
        name: 'a large uncached rest',
        usage: { cache_read_input_tokens: 53_000, cache_creation_input_tokens: 14_000 },
        fork: () => ({
          isAnswered: true,
          text: 'ok',
          usage: { ...READ, input_tokens: 14_000, cache_read_input_tokens: 53_000 },
        }),
        least: 2,
        most: 4,
      },
      // Estimated to cost more than it saves, so none goes out.
      {
        name: 'more written than read',
        usage: { cache_read_input_tokens: 22_000, cache_creation_input_tokens: 56_000 },
        least: 0,
        most: 0,
      },
      // The estimate allows the first; what that one really cost stops the next.
      {
        name: 'a ping dearer than estimated',
        fork: () => ({ isAnswered: true, text: 'ok', usage: { ...READ, input_tokens: 60_000 } }),
        least: 1,
        most: 1,
      },
    ],
    ({ name }) => name,
    async ({ usage, fork, least, most }) => {
      t.mock.timers.reset();
      const { h, forks, fire } = await replied(t, { usage, fork });
      await during(h, async () => {
        for (let i = 0; i < 40 && (await fire()); i += 1);
      });
      assert.ok(forks.length >= least && forks.length <= most, `${forks.length} pings`);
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
              },
            },
          },
          usage: { model: 'claude-sonnet-5-9' },
        },
      },
      { name: 'not a Claude model', options: { usage: { model: 'kimi-k3' } } },
      { name: 'a question for the person', tool: { tool: 'AskUserQuestion' } },
      { name: 'a subagent’s tool', tool: { tool: 'Bash', agentId: 'a1' } },
      { name: 'a permission prompt', ask: true },
      { name: 'routing off', off: true },
      { name: 'a lapsed cache', late: true },
    ],
    ({ name }) => name,
    async ({ options, tool, ask, off, late }) => {
      t.mock.timers.reset();
      const { h, forks, timers } = await replied(t, options);
      if (off) await h.event('command.run', { command: 'router', args: 'off' });
      if (late) t.mock.timers.tick(6 * MINUTE);
      await during(
        h,
        async () => {
          if (ask) await h.event('classic.PermissionRequest', { tool_name: 'Edit' });
          assert.equal(timers.length, 0);
        },
        tool,
      );
      assert.equal(forks.length, 0);
    },
  ));
