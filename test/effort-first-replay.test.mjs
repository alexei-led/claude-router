import assert from 'node:assert/strict';
import test from 'node:test';
import { replayEffortFirst, replayTable } from '../lib/replay.mjs';
import { drain, shadowHarness, step, traceOf } from './harness.mjs';

async function capture() {
  const h = shadowHarness();
  await h.event('session.start', { cwd: '/fixture' });
  await h.event('turn.start', { turnId: 't1', text: 'Synthetic task' });
  await drain(h.step(step));
  await drain(h.step({ ...step, index: 1 }));
  await h.event('turn.complete', { turnId: 't1' });
  return traceOf(h);
}

function evidence(record) {
  return Object.fromEntries(
    record.events
      .filter((event) => event.type === 'request')
      .map((event) => [event.seq, event.operations.map(() => ({ effortPerMessage: true, learned: { models: {} } }))]),
  );
}

test('candidate replay blocks missing host and cache evidence without rows', async () => {
  const record = await capture();
  const result = replayEffortFirst(record, {});
  assert.equal(result.status, 'unsupported');
  assert.equal(result.rows, undefined);
});

test('candidate replay blocks a Table mismatch before using side evidence', async () => {
  const record = await capture();
  const request = record.events.find((event) => event.type === 'request');
  request.operations[0].expected.reason = 'synthetic-mismatch';
  assert.notDeepEqual(replayTable(record).mismatches, []);
  const result = replayEffortFirst(record, evidence(record));
  assert.equal(result.status, 'blocked');
  assert.equal(result.rows, undefined);
});

test('candidate replay accepts explicit per-operation facts without changing the source', async () => {
  const record = await capture();
  const before = structuredClone(record);
  const result = replayEffortFirst(record, evidence(record));
  assert.equal(result.status, 'ok');
  assert.equal(result.rows.length, 2);
  assert.deepEqual(record, before);
  assert.ok(
    result.rows.every((row) => row.config.routingEngine === 'auto' && row.config.autoPolicy === 'effort-first'),
  );
});

test('candidate replay rejects malformed learned cache evidence', async () => {
  const record = await capture();
  const side = evidence(record);
  const seq = record.events.find((event) => event.type === 'request').seq;
  side[seq][0].learned = { models: { synthetic: { gap: 'invalid' } } };
  const result = replayEffortFirst(record, side);
  assert.equal(result.status, 'unsupported');
  assert.equal(result.rows, undefined);
});

test('candidate replay refuses a turn whose first request is absent', async () => {
  const record = await capture();
  const request = record.events.find((event) => event.type === 'request');
  request.index = 1;
  const result = replayEffortFirst(record, evidence(record));
  assert.equal(result.status, 'unsupported');
  assert.equal(result.reason, 'incomplete-trace');
  assert.equal(result.rows, undefined);
});

test('candidate first request can differ from Table without changing Table replay', async () => {
  const record = await capture();
  const table = replayTable(record);
  const result = replayEffortFirst(record, evidence(record));
  assert.equal(result.status, 'ok');
  assert.notEqual(result.rows[0].pair.model, table.rows[0].pair.model);
  assert.deepEqual(replayTable(record), table);
});
