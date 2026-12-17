import assert from 'node:assert/strict';
import test from 'node:test';
import { replayAuto, replayEffortFirst, replayTable } from '../lib/replay.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, shadowHarness, step, traceOf } from './harness.mjs';
import { assistant, jevResponse, toolResult, user } from './helpers.mjs';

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

test('integrated candidate keeps the current model where classic Auto switches for the same demand', async () => {
  const h = harness(JEV_KEY);
  h.model('claude-opus-5-5');
  h.files.set(
    CONFIG,
    JSON.stringify({
      routingEngine: 'shadow',
      models: { haiku: { capability: { high: 3 } } },
      policy: { upgradeVotes: 1, downgradeVotes: 1, minDwellRequests: 0, reviewEveryRequests: 0 },
    }),
  );
  answering(h, jevResponse('medium', { medium: 1 }), jevResponse('high', { high: 1 }));
  await h.event('session.start', { cwd: '/fixture' });
  for (const i of [1, 2]) {
    const turnId = `t${i}`;
    await h.event('turn.start', { turnId, text: 'Synthetic task' });
    h.messages(async () =>
      i === 1 ? [user('Synthetic task')] : [user('Synthetic task'), assistant('done'), user('Continue')],
    );
    await drain(h.step({ ...step, turnId, model: 'claude-opus-5-5', effort: 'medium', messageCount: i === 1 ? 1 : 3 }));
    await h.event('turn.complete', { turnId });
  }
  const record = traceOf(h);
  const table = replayTable(record);
  assert.deepEqual(table.mismatches, []);
  const classic = replayAuto(record, table.rows);
  const candidate = replayEffortFirst(record, evidence(record));
  assert.equal(candidate.status, 'ok');
  assert.deepEqual(classic[1].pair, { model: 'claude-haiku-5-5', effort: 'high' });
  assert.deepEqual(candidate.rows[1].pair, { model: 'claude-opus-5-5', effort: 'xhigh' });
});

test('candidate continuation uses its own 5.x first effort when Table started on a non-message model', async () => {
  const h = harness(JEV_KEY);
  h.model('claude-sonnet-5-5');
  h.files.set(
    CONFIG,
    JSON.stringify({
      routingEngine: 'shadow',
      models: {
        haiku: { id: 'synthetic-non-message', capability: { high: 1 } },
        sonnet: { input: 100, output: 100, capability: { medium: { default: 0, ops: 0, code: 2 } } },
        opus: {
          capability: {
            medium: { default: 1, ops: 2, code: 1 },
            high: { default: 2, ops: 2, code: 3 },
            xhigh: { default: 2, ops: 2, code: 3 },
          },
        },
      },
      policy: { reviewEveryRequests: 0, minDwellRequests: 0 },
    }),
  );
  answering(h, jevResponse('medium', { medium: 0.95, high: 0.05 }, 0, { ops: 0.9, code: 0.1 }, 'execute'));
  await h.event('session.start', { cwd: '/fixture' });
  await h.event('turn.start', { turnId: 't1', text: 'Synthetic' });
  await drain(h.step({ ...step, model: 'claude-sonnet-5-5' }));
  h.messages(async () => [user('Synthetic'), assistant('running', ['Bash']), toolResult('ok')]);
  await drain(h.step({ ...step, model: 'claude-sonnet-5-5', index: 1, messageCount: 3 }));
  h.messages(async () => [
    user('Synthetic'),
    assistant('running', ['Bash']),
    toolResult('ok'),
    assistant('fixing', ['Edit']),
    toolResult('ok'),
  ]);
  await drain(h.step({ ...step, model: 'claude-sonnet-5-5', index: 2, messageCount: 5 }));
  await h.event('turn.complete', { turnId: 't1' });
  const record = traceOf(h);
  const table = replayTable(record);
  assert.deepEqual(table.mismatches, []);
  assert.deepEqual(table.rows[0].pair, { model: 'synthetic-non-message', effort: 'high' });
  assert.deepEqual(table.rows[2].pair, { model: 'synthetic-non-message', effort: 'high' });
  const last = record.events.filter((event) => event.type === 'request').at(-1);
  assert.equal(
    last.operations.some((op) => op.wireHold),
    false,
  );
  const side = evidence(record);
  const held = replayEffortFirst(record, side);
  assert.equal(held.status, 'ok');
  assert.deepEqual(held.rows[0].pair, { model: 'claude-opus-5-5', effort: 'medium' });
  assert.deepEqual(held.rows[2].pair, { model: 'claude-sonnet-5-5', effort: 'medium' });
  // Without per-message control, high on Opus is eligible; applying a hold after ranking would send an under-rated pair.
  const unheldSide = structuredClone(side);
  for (const entry of unheldSide[last.seq]) entry.effortPerMessage = false;
  const unheld = replayEffortFirst(record, unheldSide);
  assert.equal(unheld.status, 'ok');
  assert.deepEqual(unheld.rows[2].pair, { model: 'claude-opus-5-5', effort: 'high' });
  delete side[last.seq][0].effortPerMessage;
  const missing = replayEffortFirst(record, side);
  assert.equal(missing.status, 'unsupported');
  assert.equal(missing.rows, undefined);
});
