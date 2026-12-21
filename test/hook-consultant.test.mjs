import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadConfig } from '../lib/config.mjs';
import { consultSummary } from '../lib/consultant.mjs';
import { periodCost } from '../lib/costs.mjs';
import { emptyUsage, summarize } from '../lib/usage.mjs';
import { CONFIG, drain, harness, JEV_KEY, step, switchModel } from './harness.mjs';
import { jevResponse, user } from './helpers.mjs';

const SONNET = 'claude-sonnet-5-5';
const OPUS = 'claude-opus-5-5';
const PROMPT = 'Do the hard work, fixture-prompt-canary.';
const ADVICE = 'Plan, risks and checks, fixture-advice-canary.';
const START = { cwd: '/fixture/project', surface: null, isInteractive: false };
const READY = { isAnswered: true, text: ADVICE, usage: { input_tokens: 2_000, output_tokens: 6_600 } };
const answer = (tier) => ({
  ok: true,
  status: 200,
  headers: {},
  text: JSON.stringify(jevResponse(tier, { [tier]: 1 }, 0, { code: 1 }, 'produce')),
});
const routeStep = (turnId, index = 0) => ({ ...step, model: SONNET, effort: 'low', turnId, index });

async function setup({
  enabled = true,
  engine = 'table',
  rule = 'never',
  tokens = 150_000,
  result = READY,
  preferences,
  state,
  models,
} = {}) {
  const h = harness(JEV_KEY, preferences, state);
  h.model(SONNET);
  const cfg = {
    routingEngine: engine,
    policy: { upgradeVotes: 1, upgradeBase: 0.5, upgradeSlope: 0, reviewEveryRequests: 0 },
    consultant: { enabled, switchWhen: rule, timeoutSeconds: 7 },
    ...(models ? { models } : {}),
    routes: { micro: { model: 'sonnet', effort: 'low' }, low: { model: 'sonnet', effort: 'high' } },
  };
  h.files.set(CONFIG, JSON.stringify(cfg));
  h.usage({ context: { tokens }, rateLimits: [] });
  const calls = { advice: 0, completions: [], logs: [] };
  let nextTier = 'low';
  h.http(async () => {
    calls.advice++;
    return answer(nextTier);
  });
  h.$.model = {
    complete: async (request, options) => {
      calls.completions.push(request);
      return typeof result === 'function' ? result(request, options, h) : result;
    },
  };
  h.$.ui.log = (line) => calls.logs.push(line);
  await h.event('session.start', START);
  const messages = [user('Warm-up task')];
  h.messages(async () => messages);
  async function main(turnId = 't1', text = PROMPT) {
    let received;
    nextTier = 'high';
    await h.submit({ text, origin: { kind: 'composer' } }, async (e) => {
      received = e;
      messages.push(user(e.text));
      await h.event('turn.start', { turnId, text: e.text });
    });
    await drain(
      h.step(routeStep(turnId), (request) => ({
        usage: {
          model: request.model,
          input_tokens: 100,
          cache_read_input_tokens: tokens - 100,
          cache_creation_input_tokens: 0,
          output_tokens: 200,
        },
      })),
    );
    return received;
  }
  async function warm() {
    await h.event('turn.start', { turnId: 'warm', text: 'Warm-up task' });
    await drain(
      h.step(routeStep('warm'), (request) => ({
        usage: {
          model: request.model,
          input_tokens: 100,
          cache_read_input_tokens: tokens - 100,
          cache_creation_input_tokens: 0,
          output_tokens: 200,
        },
      })),
    );
    await h.event('turn.complete', { turnId: 'warm', isAborted: false });
  }
  return { h, calls, messages, warm, main, cfg };
}

const rows = (h) => h.preferences.get('decisions:v1:s1')?.rows.filter((row) => row.kind === 'consult') ?? [];
const totals = (h) => consultSummary(h.preferences.get('consults:v1:s1'));

test('opt-out submits the unchanged prompt with no early transcript, classifier, or completion', async () => {
  const { h, calls } = await setup({ enabled: false });
  let reads = 0;
  h.messages(async () => {
    reads++;
    return [];
  });
  const e = { text: PROMPT, origin: { kind: 'composer' }, context: ['existing context'] };
  await h.submit(e, (received) => assert.deepEqual(received, e));
  assert.deepEqual([reads, calls.advice, calls.completions.length], [0, 0, 0]);
  assert.deepEqual(
    await h.event('classic.PostToolBatch', {
      session_id: 's1',
      tool_calls: [{ tool_use_id: 'a', tool_name: 'Bash', tool_response: 'Exit code 1' }],
    }),
    { session_id: 's1', tool_calls: [{ tool_use_id: 'a', tool_name: 'Bash', tool_response: 'Exit code 1' }] },
  );
  assert.equal(reads, 0);
});

for (const engine of ['table', 'auto']) {
  test(`${engine} attaches advice before a hard prompt, keeps the current model at raised effort and classifies once`, async () => {
    const { h, main, warm, calls } = await setup({ engine });
    await warm();
    assert.equal(h.requests.at(-1).model, SONNET);
    const received = await main();
    assert.equal(calls.completions.length, 1, JSON.stringify({ route: h.loop().decision, rows: rows(h) }));
    assert.equal(calls.completions[0].model, OPUS);
    assert.equal(Object.hasOwn(calls.completions[0], 'tools'), false);
    assert.match(received.context.at(-1), /Unchecked advice from a consultant \(claude-opus-5-5\)/);
    assert.match(received.context.at(-1), /fixture-advice-canary/);
    assert.equal(h.requests.at(-1).model, SONNET);
    assert.equal(h.requests.at(-1).effort, 'high');
    assert.equal(calls.advice, 2);
    await h.event('turn.complete', { turnId: 't1', isAborted: false });
    assert.equal(rows(h).at(-1).outcome, 'advice');
    assert.equal(rows(h).at(-1).followup, 'held');
    assert.equal(totals(h).held, 1);
    assert.ok(totals(h).avoidedUsd > totals(h).usd);
    assert.doesNotMatch(JSON.stringify([...h.preferences]), /fixture-prompt-canary|fixture-advice-canary/);
    assert.doesNotMatch(calls.logs.join('\n'), /fixture-prompt-canary|fixture-advice-canary/);
  });
}

test('the completion reads only bounded, in-project nonsecret file evidence', async () => {
  const { h, warm, main, messages, calls } = await setup();
  await warm();
  const root = '/fixture/project/';
  const files = {
    [root + 'test.mjs']: 'safe source',
    [root + '.env.local']: 'should not even be read',
    [root + 'settings.json']: 'API_TOKEN=not-for-a-consultant',
    [root + 'binary']: '\x00binary',
    [root + 'link.mjs']: 'linked outside',
    '/outside.mjs': 'outside this project',
  };
  for (const [path, contents] of Object.entries(files)) {
    h.files.set(path, contents);
    messages.push(tool(path, 'Read', { file_path: path }), result(path, 'done'));
  }
  h.links.add(root + 'link.mjs');
  const stat = h.$.fs.stat;
  const read = h.$.fs.read;
  const reads = [];
  h.$.fs.stat = async (path, opts) => {
    const info = await stat(path, opts);
    return { ...info, size: Buffer.byteLength(files[path] ?? ''), mtimeMs: 0 };
  };
  h.$.fs.read = async (path, opts) => {
    reads.push([path, opts?.length]);
    return read(path);
  };
  await main();
  const packet = JSON.parse(calls.completions.at(-1).prompt);
  assert.deepEqual(packet.files, [{ path: 'test.mjs', text: 'safe source' }]);
  assert.ok(reads.some(([path, size]) => path === root + 'test.mjs' && size === 11));
  assert.ok(!reads.some(([path]) => ['.env.local', 'link.mjs', 'outside.mjs'].some((name) => path.endsWith(name))));
  assert.doesNotMatch(JSON.stringify([...h.preferences]), /test\.mjs|not-for-a-consultant|safe source/);
});

test('an interactive session without a surface does not make a paid call', async () => {
  const { h, warm, main, calls } = await setup();
  await h.event('session.attach', { surface: 'terminal' });
  h.surfaces([]);
  await warm();
  assert.equal((await main()).context, undefined);
  assert.equal(calls.completions.length, 0);
  assert.equal(rows(h).at(-1).outcome, 'skipped:unavailable');
});

test('when a cache write is cheaper, the original hard route stands', async () => {
  const { h, main, warm, calls } = await setup({ tokens: 2_000 });
  await warm();
  const received = await main();
  assert.equal(received.context, undefined);
  assert.equal(calls.completions.length, 0);
  assert.equal(calls.advice, 2);
  assert.equal(h.requests.at(-1).model, OPUS);
  assert.equal(rows(h).at(-1).outcome, 'skipped:cheaper');
});

test('a counted consultation fills the configured window; the next hard prompt switches', async () => {
  const { h, main, warm, calls } = await setup({ rule: { count: 1, minutes: 5 } });
  await warm();
  await main();
  await h.event('turn.complete', { turnId: 't1', isAborted: false });
  assert.equal((await main('t2')).context, undefined);
  assert.equal(h.requests.at(-1).model, OPUS);
  assert.equal(calls.completions.length, 1);
  assert.equal(rows(h).at(-1).outcome, 'skipped:frequent');
});

test('a completion timeout releases the original prompt on its original route', async () => {
  const { h, main, warm, calls } = await setup({ result: { isAnswered: false, reason: 'timeout' } });
  await warm();
  assert.equal((await main()).context, undefined);
  assert.equal(h.requests.at(-1).model, OPUS);
  assert.equal(calls.completions[0].timeoutMs, 7_000);
  assert.equal(rows(h).at(-1).outcome, 'failed:timeout');
});

test('an explicit pin bypasses consultation and is consumed by the first request', async () => {
  const { h, main, warm, calls } = await setup();
  await warm();
  await h.event('command.run', { command: 'router', args: 'pin high' });
  assert.equal((await main()).context, undefined);
  assert.equal(h.requests.at(-1).model, OPUS);
  assert.equal(calls.completions.length, 0);
});

test('a user model choice bypasses consultation', async () => {
  const { h, main, warm, calls } = await setup();
  await warm();
  await switchModel(h, OPUS);
  assert.equal((await main()).context, undefined);
  assert.equal(calls.completions.length, 0);
});

test('pending follow-up survives a reload without restoring advice text', async () => {
  const { h, main, warm } = await setup();
  await warm();
  await main();
  assert.equal(rows(h).at(-1).followup, 'pending');
  const resumed = await setup({ preferences: h.preferences, state: new Map(h.state) });
  await resumed.h.event('turn.complete', { turnId: 't1', isAborted: false });
  assert.equal(rows(resumed.h).at(-1).followup, 'held');
  assert.equal(totals(resumed.h).advice, 1);
  assert.equal(totals(resumed.h).held, 1);
  const result = await resumed.h.event('command.run', { command: 'router', args: 'report' });
  assert.match(result.text, /Consultant: 1 asked · 1 advice · 1 held/);
  assert.doesNotMatch(result.text, /fixture-advice-canary/);
});

test('consultant spend raises both the total and the unrouted difference', () => {
  const usage = summarize(emptyUsage(), { from: null, to: null });
  const cost = periodCost(loadConfig(), { summary: usage, agents: null, consult: { asked: 1, usd: 0.13 } });
  assert.equal(cost.consultUsd, 0.13);
  assert.equal(cost.totalUsd, 0.13);
  assert.equal(cost.diffUsd, 0.13);
});

function tool(id, name, input) {
  return { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] };
}
function result(id, text, is_error = false) {
  return { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error, content: text }] };
}

for (const engine of ['table', 'auto']) {
  test(`${engine} consults once on the owned failure and moves if the same problem recurs`, async () => {
    const { h, calls, messages } = await setup({ engine, models: { sonnet: { efforts: ['high'] } } });
    const command = 'npm test';
    const diagnostic = 'Exit code 1\nFixture red.';
    const emit = (id) => (request) => ({
      stopReason: 'tool_use',
      chunks: [{ kind: 'tool', id, name: 'Bash', input: { command } }],
      usage: {
        model: request.model,
        input_tokens: 150_000,
        output_tokens: 200,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      },
    });
    const batch = (id) =>
      h.event('classic.PostToolBatch', {
        session_id: 's1',
        tool_calls: [{ tool_use_id: id, tool_name: 'Bash', tool_response: diagnostic }],
      });

    h.settings({ availableModels: ['sonnet', 'opus'] });
    const liveStep = (index) => ({ ...routeStep('t1', index), effort: 'high' });
    await h.event('turn.start', { turnId: 't1', text: 'Fix the test.' });
    await drain(h.step(liveStep(0), emit('second')));
    messages.push(
      tool('first', 'Bash', { command }),
      result('first', diagnostic, true),
      tool('edit', 'Edit', { file_path: '/fixture/project/src/example.js', new_string: 'return false;' }),
      result('edit', 'ok'),
      tool('second', 'Bash', { command }),
      result('second', diagnostic, true),
    );
    assert.equal((await batch('first')).additionalContext, undefined);
    const asked = await batch('second');
    assert.equal(calls.completions.length, 1, JSON.stringify({ route: h.loop().decision, rows: rows(h) }));
    assert.match(asked.additionalContext.at(-1), /fixture-advice-canary/);
    await drain(h.step(liveStep(1), emit('third')));
    assert.equal(h.requests.at(-1).model, SONNET);
    messages.push(tool('third', 'Bash', { command }), result('third', diagnostic, true));
    assert.equal((await batch('third')).additionalContext, undefined);
    await drain(h.step(liveStep(2)));
    assert.notEqual(h.requests.at(-1).model, SONNET);
    assert.equal(calls.completions.length, 1);
    await h.event('turn.complete', { turnId: 't1', isAborted: false });
    assert.equal(rows(h).at(-1).followup, 'switched');
    assert.equal(totals(h).switched, 1);
  });
}
