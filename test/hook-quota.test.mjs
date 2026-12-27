import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { replayAuto, replayTable } from '../lib/replay.mjs';
import { drain, shadowHarness, step, traceOf } from './harness.mjs';
import { jevResponse, user } from './helpers.mjs';

const REPLY = readFileSync(new URL('./fixtures/quota-v1.json', import.meta.url), 'utf8');
const ANSWER = jevResponse('medium', { medium: 1 }, 0, { code: 1 }, 'produce');
const PROXY = 'http://127.0.0.1:8080';

// Sonnet's slot holds a Codex model on its own plan account, the cheaper of two adequate plan routes.
async function session(t, { base = PROXY, status = 200, routingEngine = 'auto' } = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-27T12:00:00Z') });
  const h = shadowHarness({
    routingEngine,
    models: {
      haiku: { capability: { medium: 2 } },
      sonnet: { id: 'gpt-work', account: 'codex-work', capability: { medium: 2 }, input: 0.01, output: 0.05 },
      opus: { capability: {} },
      fable: { capability: {} },
    },
  });
  h.env.set('ANTHROPIC_BASE_URL', base);
  h.env.set('ANTHROPIC_CUSTOM_HEADERS', 'Authorization: Bearer other\nX-Claude-Proxy-Key: local');
  const reads = [];
  h.http(async (url, init) => {
    if (!url.endsWith('/_proxy/quota')) return { ok: true, status: 200, text: JSON.stringify(ANSWER), headers: {} };
    reads.push({ url, init });
    return { ok: status === 200, status, text: REPLY, headers: {} };
  });
  h.messages(async () => [user('One edit.')]);
  await h.event('session.start', { cwd: '/fixture' });
  await h.event('turn.start', { turnId: step.turnId, text: 'One edit.' });
  await drain(h.step(step));
  await h.event('turn.complete', { turnId: step.turnId });
  return { h, reads };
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

test('a proxy without the endpoint is no data and is asked once a minute', async (t) => {
  const { h, reads } = await session(t, { status: 404 });
  assert.equal(h.requests.at(-1).model, 'gpt-work');
  assert.equal(reads.length, 1);
  t.mock.timers.tick(60_000);
  await h.event('turn.complete', { turnId: step.turnId });
  assert.equal(reads.length, 2);
});

test('the token is not sent off loopback, or for the table engine', async (t) => {
  assert.deepEqual((await session(t, { base: 'https://proxy.example.com' })).reads, []);
  t.mock.timers.reset();
  assert.deepEqual((await session(t, { routingEngine: 'table' })).reads, []);
});
