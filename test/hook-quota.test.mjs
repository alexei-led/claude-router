import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { MIN_CLAUDE_CODE } from '../lib/config.mjs';
import { QUOTA_FROM } from '../lib/quota.mjs';
import { replayAuto, replayTable } from '../lib/replay.mjs';
import { drain, shadowHarness, step, traceOf } from './harness.mjs';
import { jevResponse, user } from './helpers.mjs';

const REPLY = readFileSync(new URL('./fixtures/quota-v1.json', import.meta.url), 'utf8');
const ANSWER = jevResponse('medium', { medium: 1 }, 0, { code: 1 }, 'produce');
const PROXY = 'http://127.0.0.1:8080';

// Sonnet's slot holds a Codex model on its own plan account, the cheaper of two adequate plan routes.
async function session(
  t,
  { base = PROXY, status = 200, body = REPLY, routingEngine = 'auto', version = QUOTA_FROM, models, policy } = {},
) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-27T12:00:00Z') });
  const h = shadowHarness({
    routingEngine,
    ...(policy ? { policy } : {}),
    models: models ?? {
      haiku: { capability: { medium: 2 } },
      sonnet: { id: 'gpt-work', account: 'codex-work', capability: { medium: 2 }, input: 0.01, output: 0.05 },
      opus: { capability: {} },
      fable: { capability: {} },
    },
  });
  h.version(version);
  h.env.set('ANTHROPIC_BASE_URL', base);
  h.env.set('ANTHROPIC_CUSTOM_HEADERS', 'Authorization: Bearer other\nX-Claude-Proxy-Key: local');
  const reads = [];
  const reply = { status };
  h.http(async (url, init) => {
    if (!url.endsWith('/_proxy/quota')) return { ok: true, status: 200, text: JSON.stringify(ANSWER), headers: {} };
    reads.push({ url, init });
    return { ok: reply.status === 200, status: reply.status, text: body, headers: {} };
  });
  h.messages(async () => [user('One edit.')]);
  await h.event('session.start', { cwd: '/fixture' });
  await h.event('turn.start', { turnId: step.turnId, text: 'One edit.' });
  await drain(h.step(step));
  await h.event('turn.complete', { turnId: step.turnId });
  return { h, reads, reply };
}

test('Auto leaves a plan account the proxy reports near its limit, and the pane and trace name it', async (t) => {
  const { h, reads } = await session(t);
  assert.deepEqual(reads, [
    {
      url: `${PROXY}/_proxy/quota`,
      init: { method: 'GET', headers: { 'X-Claude-Proxy-Key': 'local' }, redirect: 'manual' },
    },
  ]);
  assert.equal(h.requests.at(-1).model, 'claude-haiku-5-5');
  const pane = JSON.stringify(await h.render());
  assert.match(pane, /codex-work/);
  assert.match(pane, /100%/);

  // Shadow records the trace.
  t.mock.timers.reset();
  const shadow = await session(t, { routingEngine: 'shadow' });
  const trace = traceOf(shadow.h);
  const ops = trace.events.flatMap((e) => e.operations ?? []).filter((o) => o.kind !== 'observed');
  assert.deepEqual(ops[0].planPressure, ['codex-work']);
  const table = replayTable(trace);
  assert.deepEqual(table.mismatches, []);
  assert.deepEqual(
    replayAuto(trace, table.rows).map((r) => r.pair.model),
    ['claude-haiku-5-5'],
  );
});

test('a failed read keeps the last reading', async (t) => {
  const { h, reads, reply } = await session(t);
  reply.status = 503;
  t.mock.timers.tick(60_000);
  await h.event('turn.complete', { turnId: step.turnId });
  assert.equal(reads.length, 2);
  assert.match(JSON.stringify(await h.render()), /100%/);
});

test('a proxy without the endpoint is no data and is asked once a minute', async (t) => {
  const { h, reads } = await session(t, { status: 404 });
  assert.equal(h.requests.at(-1).model, 'gpt-work');
  assert.equal(reads.length, 1);
  t.mock.timers.tick(60_000);
  await h.event('turn.complete', { turnId: step.turnId });
  assert.equal(reads.length, 2);
});

test('the token is not sent off loopback, for the table engine, or where a redirect would be followed', async (t) => {
  assert.deepEqual((await session(t, { version: MIN_CLAUDE_CODE })).reads, []);
  t.mock.timers.reset();
  assert.deepEqual((await session(t, { base: 'https://proxy.example.com' })).reads, []);
  t.mock.timers.reset();
  assert.deepEqual((await session(t, { routingEngine: 'table' })).reads, []);
});

test('the move onto credits names the proxy account near its limit, not the Claude plan', async (t) => {
  // The first turn runs on the Codex plan before the proxy reports anything.
  const { h, reply } = await session(t, {
    status: 404,
    policy: { minDwellRequests: 0, reviewEveryRequests: 0 },
    models: {
      sonnet: { id: 'gpt-work', account: 'codex-work', capability: { medium: 2 }, input: 0.01, output: 0.05 },
      haiku: { capability: { medium: 2 }, billing: 'credits' },
      opus: { capability: {} },
      fable: { capability: {} },
    },
  });
  assert.equal(h.requests.at(-1).model, 'gpt-work');
  reply.status = 200;
  t.mock.timers.tick(60_000);
  await h.event('turn.complete', { turnId: step.turnId });
  await h.event('turn.start', { turnId: 'next', text: 'One edit.' });
  await drain(h.step({ ...step, turnId: 'next' }));
  assert.equal(h.requests.at(-1).model, 'claude-haiku-5-5');
  assert.deepEqual(
    h.toasts.filter((toast) => /credits/.test(toast)),
    ['Balanced Auto is using credits to conserve plan quota on codex-work (at least 85% used).'],
  );
});

// The running route's account is clear and too weak: the usual votes move it, onto credits all the same.
test('a move onto credits from a clear account is announced, naming only the plans it left', async (t) => {
  const body = JSON.parse(REPLY);
  body.accounts[0].windows[0].used_percent = 95;
  const { h } = await session(t, {
    body: JSON.stringify(body),
    policy: { minDwellRequests: 0, reviewEveryRequests: 0 },
    models: {
      opus: { capability: { medium: 1 } },
      sonnet: { id: 'gpt-work', account: 'codex-work', capability: { medium: 2 }, input: 0.01, output: 0.05 },
      haiku: { capability: { medium: 2 }, billing: 'credits' },
      // Near its limit too, but not rated for the work: the move did not leave it.
      fable: { id: 'gpt', account: 'codex-personal', capability: {} },
    },
  });
  assert.equal(h.requests.at(-1).model, 'claude-haiku-5-5');
  assert.deepEqual(
    h.toasts.filter((toast) => /credits/.test(toast)),
    ['Balanced Auto is using credits to conserve plan quota on codex-work (at least 85% used).'],
  );
});

// The first reading arrives after the first turn chose its route, so the dwell of that choice still runs.
for (const [used, expected] of [
  [90, 'gpt-work'],
  [100, 'claude-haiku-5-5'],
])
  test(`a plan account first seen at ${used}% ${used < 100 ? 'waits out' : 'skips'} the dwell`, async (t) => {
    const { h, reply } = await session(t, {
      status: 404,
      body: REPLY.replace('"used_percent": 100', `"used_percent": ${used}`),
    });
    assert.equal(h.requests.at(-1).model, 'gpt-work');
    reply.status = 200;
    t.mock.timers.tick(60_000);
    await h.event('turn.complete', { turnId: step.turnId });
    await h.event('turn.start', { turnId: 'next', text: 'One edit.' });
    await drain(h.step({ ...step, turnId: 'next' }));
    assert.equal(h.requests.at(-1).model, expected);
  });

test('a shadow trace keeps which account is full, and replay leaves it without the dwell', async (t) => {
  const { h, reply } = await session(t, { routingEngine: 'shadow', status: 404 });
  reply.status = 200;
  t.mock.timers.tick(60_000);
  await h.event('turn.complete', { turnId: step.turnId });
  await h.event('turn.start', { turnId: 'next', text: 'One edit.' });
  await drain(h.step({ ...step, turnId: 'next' }));
  await h.event('turn.complete', { turnId: 'next' });
  const trace = traceOf(h);
  const ops = trace.events.flatMap((e) => e.operations ?? []).filter((o) => o.kind !== 'observed');
  assert.deepEqual(ops.at(-1).planFull, ['codex-work']);
  assert.deepEqual(
    replayAuto(trace, replayTable(trace).rows).map((r) => r.pair.model),
    ['gpt-work', 'claude-haiku-5-5'],
  );
});
