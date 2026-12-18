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
  record.events.find((event) => event.type === 'response' && event.requestSeq === request.seq).index = 1;
  assert.deepEqual(replayTable(record).mismatches, []);
  const result = replayEffortFirst(record, evidence(record));
  assert.equal(result.status, 'unsupported');
  assert.equal(result.reason, 'first-request-missing');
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

for (const excluded of [true, false])
  test(`an operation-free outage continuation ${excluded ? 'blocks reassessment' : 'allows native pass-through'}`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
    const h = harness(JEV_KEY);
    h.model('claude-opus-5-5');
    h.files.set(
      CONFIG,
      JSON.stringify({
        routingEngine: 'shadow',
        mode: 'cost',
        models: { opus: excluded ? { autoUse: { cost: 'never' } } : {} },
        policy: { reviewEveryRequests: 0 },
      }),
    );
    answering(h, jevResponse('low', { low: 1 }));
    await h.event('session.start', { cwd: '/fixture' });
    async function turn(id, steps = 1) {
      const text = 'Synthetic';
      await h.submit({ text, origin: { kind: 'composer' }, wait: false }, () =>
        h.event('turn.start', { turnId: id, text }),
      );
      for (let index = 0; index < steps; index++)
        await drain(h.step({ ...step, turnId: id, index, model: 'claude-opus-5-5' }));
      await h.event('turn.complete', { turnId: id, isAborted: false });
    }
    await turn('first');
    answering(h, {});
    for (const id of ['f1', 'f2', 'f3']) {
      await turn(id);
      t.mock.timers.tick(61_000);
    }
    await turn('outage', 2);
    const record = traceOf(h);
    const table = replayTable(record);
    assert.deepEqual(table.mismatches, []);
    const last = record.events.filter((event) => event.type === 'request').at(-1);
    assert.equal(last.operations.length, 0);
    const result = replayEffortFirst(record, evidence(record));
    if (excluded) {
      assert.equal(result.status, 'unsupported');
      assert.equal(result.reason, 'continuation-evidence-missing');
      assert.equal(result.rows, undefined);
    } else {
      assert.equal(result.status, 'ok');
      assert.equal(result.rows.at(-1).reason, 'classifier-unavailable');
      assert.equal(result.rows.at(-1).pair.model, 'claude-opus-5-5');
    }
  });

test('manual effort replay uses learned misses when enforcing the Auto cash cap', async () => {
  const h = harness(JEV_KEY);
  const model = 'deepseek-flash[1m]';
  h.env.set('CLAUDE_ROUTER_PROVIDER', 'deepseek');
  h.model(model);
  h.files.set(
    '/fixture/team/deepseek-router.json',
    JSON.stringify({
      routingEngine: 'shadow',
      mode: 'quality',
      baselineTier: 'low',
      models: { flash: { capability: { low: 1, high: 2, max: 3 }, input: 10, billing: 'credits' } },
      routes: { low: { model: 'flash', effort: 'low' } },
      cache: { mode: 'automatic', effortScope: 'shared' },
      policy: { reviewEveryRequests: 0, cashCapUsd: 0 },
      modes: { quality: { policy: { cashCapUsd: 100 } } },
    }),
  );
  answering(h, jevResponse('low', { low: 1 }));
  await h.event('session.start', { cwd: '/fixture' });
  await h.event('turn.start', { turnId: 't1', text: 'Synthetic' });
  await drain(h.step({ ...step, model, effort: 'low' }));
  await h.event('turn.complete', { turnId: 't1' });
  await h.event('command.run', { command: 'router', args: 'effort up' });
  await h.event('turn.start', { turnId: 't2', text: 'Continue' });
  await drain(h.step({ ...step, turnId: 't2', model, effort: 'low' }));
  await h.event('turn.complete', { turnId: 't2' });
  const record = traceOf(h);
  assert.deepEqual(replayTable(record).mismatches, []);
  const last = record.events.filter((event) => event.type === 'request').at(-1);
  assert.ok(last.operations[0].effortOverride);
  const side = evidence(record);
  const warm = replayEffortFirst(record, side);
  assert.equal(warm.rows.at(-1).reason, 'effort-up');
  side[last.seq][0].learned = {
    models: {
      'deepseek-flash': {
        at: last.at,
        gap: [
          [0, 3],
          [0, 0],
          [0, 0],
          [0, 0],
          [0, 0],
        ],
        away: [
          [0, 0],
          [0, 0],
          [0, 0],
          [0, 0],
        ],
      },
    },
  };
  const cold = replayEffortFirst(record, side);
  assert.equal(cold.status, 'ok');
  assert.equal(cold.rows.at(-1).reason, 'effort-unavailable');
  assert.notEqual(cold.rows.at(-1).pair.effort, 'max');
});

for (const [change, pin] of [
  ['catalog', false],
  ['catalog', true],
  ['mode', false],
]) {
  test(`blocked ${change} change outlasts dwell${pin ? ' and a pin' : ''}`, async () => {
    const h = harness(JEV_KEY);
    const model = 'claude-opus-5-5';
    h.model(model);
    // With a constant catalog, only the lower cost-mode requirement admits Haiku.
    const modeOnly = change === 'mode';
    h.settings({ availableModels: modeOnly ? ['opus', 'haiku'] : ['opus'] });
    h.files.set(
      CONFIG,
      JSON.stringify({
        routingEngine: 'shadow',
        activityRouting: 'off',
        models: { haiku: { capability: { high: modeOnly ? 1.5 : 2 } }, opus: { capability: { medium: 2 } } },
        policy: { minDwellRequests: 2, reviewEveryRequests: 0 },
        modes: { cost: { policy: { minDwellRequests: 2 } } },
      }),
    );
    answering(h, jevResponse('medium', { medium: 1 }, 0));
    await h.event('session.start', { cwd: '/fixture' });
    for (let i = 1; i <= 5; i++) {
      if (i === 2) {
        if (modeOnly) await h.event('command.run', { command: 'router', args: 'mode cost' });
        else h.settings({ availableModels: ['opus', 'haiku'] });
      }
      if (pin && i === 3) await h.event('command.run', { command: 'router', args: 'pin medium' });
      const turnId = `t${i}`;
      await h.event('turn.start', { turnId, text: 'Synthetic' });
      h.messages(async () => [user('Synthetic')]);
      await drain(h.step({ ...step, turnId, model, effort: 'medium' }));
      await h.event('turn.complete', { turnId });
    }
    const record = traceOf(h);
    assert.deepEqual(replayTable(record).mismatches, []);
    const result = replayEffortFirst(record, evidence(record));
    assert.equal(result.status, 'ok');
    assert.equal(result.rows[0].pair.model, model);
    assert.equal(result.rows[1].reason, 'dwell-held');
    if (pin) assert.equal(result.rows[2].pinned, true);
    else assert.equal(result.rows[2].reason, 'dwell-held');
    assert.equal(result.rows[3].pair.model, 'claude-haiku-5-5');
    assert.equal(result.rows[4].pair.model, 'claude-haiku-5-5');
  });
}

for (const index of [0, 2]) {
  test(`candidate rejects a continuation with repeated or missing index ${index}`, async () => {
    const record = await capture();
    const requests = record.events.filter((event) => event.type === 'request');
    const request = requests[1];
    request.index = index;
    record.events.find((event) => event.type === 'response' && event.requestSeq === request.seq).index = index;
    assert.deepEqual(replayTable(record).mismatches, []);
    const result = replayEffortFirst(record, evidence(record));
    assert.equal(result.status, 'unsupported');
    assert.equal(result.reason, 'request-sequence-invalid');
    assert.equal(result.rows, undefined);
  });
}

test('candidate rejects a duplicate response without simulating it twice', async () => {
  const record = await capture();
  const response = record.events.filter((event) => event.type === 'response').at(-1);
  record.events.push({ ...structuredClone(response), seq: record.events.at(-1).seq + 1 });
  const result = replayEffortFirst(record, evidence(record));
  assert.equal(result.status, 'unsupported');
  assert.equal(result.reason, 'request-response-invalid');
  assert.equal(result.rows, undefined);
});

test('off and on without a manual request reinitializes candidate from the native model', async () => {
  const h = harness(JEV_KEY);
  h.settings({ availableModels: ['sonnet'] });
  h.files.set(
    CONFIG,
    JSON.stringify({
      routingEngine: 'shadow',
      models: { haiku: { capability: { medium: 1, high: 1 } }, sonnet: { capability: { high: 1 } } },
      policy: { reviewEveryRequests: 0, minDwellRequests: 8 },
    }),
  );
  answering(h, jevResponse('low', { low: 1 }, 0, { code: 1 }, 'produce'), jevResponse('low', { low: 1 }));
  await h.event('session.start', { cwd: '/fixture' });
  await h.event('turn.start', { turnId: 't1', text: 'Synthetic' });
  await drain(h.step(step));
  await h.event('turn.complete', { turnId: 't1' });
  await h.event('command.run', { command: 'router', args: 'off' });
  await h.event('command.run', { command: 'router', args: 'on' });
  h.settings({ availableModels: ['sonnet', 'haiku'] });
  await h.event('turn.start', { turnId: 't2', text: 'Synthetic' });
  await drain(h.step({ ...step, turnId: 't2' }));
  await h.event('turn.complete', { turnId: 't2' });
  const record = traceOf(h);
  assert.deepEqual(replayTable(record).mismatches, []);
  const result = replayEffortFirst(record, evidence(record));
  assert.equal(result.status, 'ok');
  assert.equal(result.rows[0].pair.model, 'claude-sonnet-5-5');
  assert.equal(result.rows[1].pair.model, 'claude-haiku-5-5');
  assert.equal(result.rows[0].activity, 'code');
  assert.equal(result.rows[1].activity, null);
});

test('effort override continuation uses the same learned cache evidence as live Auto', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const model = 'deepseek-flash[1m]';
  const learned = (misses) => ({
    models: {
      'deepseek-flash': {
        at: 1_000_000,
        gap: [
          [0, misses],
          [0, 0],
          [0, 0],
          [0, 0],
          [0, 0],
        ],
        away: [
          [0, 0],
          [0, 0],
          [0, 0],
          [0, 0],
        ],
      },
    },
  });
  async function run(engine) {
    const preferences = new Map([['cache:learned:v1', learned(1)]]);
    const h = harness(JEV_KEY, preferences);
    h.env.set('CLAUDE_ROUTER_PROVIDER', 'deepseek');
    h.model(model);
    h.files.set(
      '/fixture/team/deepseek-router.json',
      JSON.stringify({
        routingEngine: engine,
        autoPolicy: engine === 'auto' ? 'effort-first' : 'classic',
        mode: 'quality',
        baselineTier: 'low',
        models: { flash: { capability: { low: 1, high: 2, max: 3 }, input: 10, billing: 'credits' } },
        routes: { low: { model: 'flash', effort: 'low' } },
        cache: { mode: 'automatic', effortScope: 'shared' },
        policy: { reviewEveryRequests: 0, cashCapUsd: 0 },
        modes: { quality: { policy: { cashCapUsd: 100 } } },
      }),
    );
    answering(h, jevResponse('low', { low: 1 }));
    const response = {
      usage: {
        model,
        input_tokens: 1000,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
        output_tokens: 10,
      },
    };
    await h.event('session.start', { cwd: '/fixture' });
    await h.event('turn.start', { turnId: 't1', text: 'Synthetic' });
    await drain(h.step({ ...step, model, effort: 'low' }, response));
    await h.event('turn.complete', { turnId: 't1' });
    await h.event('command.run', { command: 'router', args: 'effort up' });
    await h.event('turn.start', { turnId: 't2', text: 'Synthetic' });
    await drain(h.step({ ...step, turnId: 't2', model, effort: 'low' }, response));
    await drain(h.step({ ...step, turnId: 't2', index: 1, model, effort: 'low' }, response));
    const reason = h.loop().decision.reason;
    await h.event('turn.complete', { turnId: 't2' });
    return { h, reason };
  }
  const shadow = await run('shadow');
  const live = await run('auto');
  const record = traceOf(shadow.h);
  assert.deepEqual(replayTable(record).mismatches, []);
  const requests = record.events.filter((event) => event.type === 'request');
  const side = evidence(record);
  for (const event of requests) for (const item of side[event.seq]) item.learned = learned(event.index === 1 ? 2 : 1);
  const result = replayEffortFirst(record, side);
  assert.equal(result.status, 'ok');
  assert.equal(result.rows.at(-1).reason, 'effort-unavailable');
  assert.equal(live.reason, 'effort-unavailable');
  assert.deepEqual(result.rows.at(-1).pair, {
    model: live.h.requests.at(-1).model,
    effort: live.h.requests.at(-1).effort,
  });
});

test('candidate rejects a repeated first index after a valid continuation', async () => {
  const record = await capture();
  const request = structuredClone(record.events.filter((event) => event.type === 'request').at(-1));
  const response = structuredClone(
    record.events.find((event) => event.type === 'response' && event.requestSeq === request.seq),
  );
  request.seq = record.events.at(-1).seq + 1;
  request.index = 0;
  response.seq = request.seq + 1;
  response.requestSeq = request.seq;
  response.index = 0;
  record.events.push(request, response);
  const result = replayEffortFirst(record, evidence(record));
  assert.equal(result.status, 'unsupported');
  assert.equal(result.reason, 'request-sequence-invalid');
  assert.equal(result.rows, undefined);
});

test('candidate blocks missing response evidence', async () => {
  const record = await capture();
  const index = record.events.findIndex((event) => event.type === 'response');
  record.events.splice(index, 1);
  const result = replayEffortFirst(record, evidence(record));
  assert.equal(result.status, 'unsupported');
  assert.equal(result.rows, undefined);
});

test('candidate rejects an unrecorded native first step before a delayed effort decision', async () => {
  const h = shadowHarness();
  await h.event('session.start', { cwd: '/fixture' });
  await h.event('turn.start', { turnId: 't1', text: 'Synthetic' });
  await drain(h.step(step));
  await h.event('turn.complete', { turnId: 't1' });
  await h.event('command.run', { command: 'router', args: 'effort up' });
  const read = h.$.settings.read;
  h.$.settings.read = async () => {
    throw new Error('synthetic settings failure');
  };
  await h.event('turn.start', { turnId: 't2', text: 'Synthetic' });
  await drain(h.step({ ...step, turnId: 't2' }));
  h.$.settings.read = read;
  await drain(h.step({ ...step, turnId: 't2', index: 1 }));
  await h.event('turn.complete', { turnId: 't2' });
  assert.equal(h.requests.at(-1).effort, step.effort);
  assert.ok(h.view().pendingEffort);
  // Neither native step records an operation. The next recorded turn flushes the gap.
  await h.event('turn.start', { turnId: 't3', text: 'Next user task' });
  await drain(h.step({ ...step, turnId: 't3' }));
  await h.event('turn.complete', { turnId: 't3' });
  assert.equal(h.loop().decision.reason, 'effort-up');
  assert.equal(h.view().pendingEffort, null);
  const record = traceOf(h);
  assert.ok(record.incomplete.includes('gap'));
  const result = replayEffortFirst(record, evidence(record));
  assert.equal(result.status, 'unsupported');
  assert.equal(result.reason, 'incomplete-trace');
  assert.equal(result.rows, undefined);
});

for (const marker of [undefined, false]) {
  test(`candidate rejects history snapshot verified=${marker}`, async () => {
    const record = await capture();
    if (marker === undefined) delete record.events[0].historyVerified;
    else record.events[0].historyVerified = marker;
    assert.deepEqual(replayTable(record).mismatches, []);
    const result = replayEffortFirst(record, evidence(record));
    assert.equal(result.status, 'unsupported');
    assert.equal(result.reason, 'history-unverified');
    assert.equal(result.rows, undefined);
  });
}

for (const turn of [undefined, 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
  test(`candidate rejects invalid turn identifier ${turn}`, async () => {
    const record = await capture();
    for (const event of record.events.filter((entry) => ['request', 'response'].includes(entry.type))) {
      if (turn === undefined) delete event.turn;
      else event.turn = turn;
    }
    const result = replayEffortFirst(record, evidence(record));
    assert.equal(result.status, 'unsupported');
    assert.equal(result.reason, 'turn-invalid');
    assert.equal(result.rows, undefined);
  });
}

test('mid-turn off/on loses the candidate decision rather than replaying a Table continuation', async () => {
  async function run(engine) {
    const h = harness(JEV_KEY);
    h.settings({ availableModels: ['sonnet'] });
    h.files.set(
      CONFIG,
      JSON.stringify({
        routingEngine: engine,
        autoPolicy: engine === 'auto' ? 'effort-first' : 'classic',
        policy: { reviewEveryRequests: 0 },
      }),
    );
    answering(h, jevResponse('low', { low: 1 }));
    await h.event('session.start', { cwd: '/fixture' });
    await h.event('turn.start', { turnId: 't1', text: 'Synthetic' });
    await drain(h.step(step));
    await h.event('command.run', { command: 'router', args: 'off' });
    await h.event('command.run', { command: 'router', args: 'on' });
    await drain(h.step({ ...step, index: 1 }));
    await h.event('turn.complete', { turnId: 't1' });
    return h;
  }
  const shadow = await run('shadow');
  const live = await run('auto');
  assert.equal(live.requests.at(-1).model, step.model);
  const record = traceOf(shadow);
  assert.deepEqual(replayTable(record).mismatches, []);
  const result = replayEffortFirst(record, evidence(record));
  assert.equal(result.status, 'unsupported');
  assert.equal(result.reason, 'decision-reset-mid-turn');
  assert.equal(result.rows, undefined);
});

test('fresh candidate startup does not inherit the Table inferred activity', async () => {
  async function run(engine) {
    const h = harness(JEV_KEY);
    h.model('claude-sonnet-5-5');
    h.files.set(
      CONFIG,
      JSON.stringify({
        routingEngine: engine,
        autoPolicy: engine === 'auto' ? 'effort-first' : 'classic',
        models: { sonnet: { capability: { medium: { default: 2, code: 0 } } }, opus: { capability: { medium: 2.5 } } },
        policy: { reviewEveryRequests: 0 },
      }),
    );
    answering(h, jevResponse('medium', { medium: 1 }));
    await h.event('session.start', { cwd: '/fixture' });
    await h.event('turn.start', { turnId: 't1', text: 'Synthetic' });
    await drain(h.step({ ...step, model: 'claude-sonnet-5-5', effort: 'medium' }));
    await h.event('turn.complete', { turnId: 't1' });
    return h;
  }
  const shadow = await run('shadow');
  const live = await run('auto');
  const record = traceOf(shadow);
  assert.equal(record.events[0].loop.lastActivity, 'code');
  assert.deepEqual(replayTable(record).mismatches, []);
  const result = replayEffortFirst(record, evidence(record));
  assert.equal(result.status, 'ok');
  assert.deepEqual(result.rows[0].pair, { model: live.requests[0].model, effort: live.requests[0].effort });
  assert.equal(result.rows[0].activity, null);
});

test('enabling routing after a manual first request does not authorize that turn continuation', async () => {
  async function run(engine) {
    const h = harness(JEV_KEY);
    h.settings({ availableModels: ['sonnet'] });
    h.files.set(
      CONFIG,
      JSON.stringify({
        routingEngine: engine,
        autoPolicy: engine === 'auto' ? 'effort-first' : 'classic',
        policy: { reviewEveryRequests: 0 },
      }),
    );
    answering(h, jevResponse('low', { low: 1 }));
    await h.event('session.start', { cwd: '/fixture' });
    await h.event('command.run', { command: 'router', args: 'off' });
    await h.event('turn.start', { turnId: 't1', text: 'Synthetic' });
    await drain(h.step(step));
    await h.event('command.run', { command: 'router', args: 'on' });
    await drain(h.step({ ...step, index: 1 }));
    await h.event('turn.complete', { turnId: 't1' });
    return h;
  }
  const shadow = await run('shadow');
  const live = await run('auto');
  assert.equal(live.requests.at(-1).model, step.model);
  const record = traceOf(shadow);
  assert.deepEqual(replayTable(record).mismatches, []);
  const result = replayEffortFirst(record, evidence(record));
  assert.equal(result.status, 'unsupported');
  assert.equal(result.reason, 'decision-reset-mid-turn');
  assert.equal(result.rows, undefined);
});

test('unverified history blocks a candidate cross-model selection without changing Table replay', async () => {
  const h = harness(JEV_KEY);
  h.model('claude-sonnet-5-5');
  h.files.set(
    CONFIG,
    JSON.stringify({
      routingEngine: 'shadow',
      models: { sonnet: { capability: { medium: 0 } }, opus: { capability: { medium: 3 } } },
      policy: { reviewEveryRequests: 0 },
    }),
  );
  answering(h, jevResponse('medium', { medium: 1 }));
  await h.event('session.start', { cwd: '/fixture' });
  await h.event('turn.start', { turnId: 't1', text: 'Synthetic' });
  await drain(h.step({ ...step, model: 'claude-sonnet-5-5', effort: 'medium' }));
  await h.event('turn.complete', { turnId: 't1' });
  const record = traceOf(h);
  const table = replayTable(record);
  assert.deepEqual(table.mismatches, []);
  const verified = replayEffortFirst(record, evidence(record));
  assert.equal(verified.status, 'ok');
  assert.equal(verified.rows[0].pair.model, 'claude-opus-5-5');
  delete record.events[0].historyVerified;
  assert.deepEqual(replayTable(record), table);
  const result = replayEffortFirst(record, evidence(record));
  assert.equal(result.status, 'unsupported');
  assert.equal(result.reason, 'history-unverified');
  assert.equal(result.rows, undefined);
});

test('a candidate native fallback cannot claim the incoming effort over a different held effort', async () => {
  const h = shadowHarness({
    models: {
      haiku: { capability: { medium: 1 } },
      sonnet: { capability: { high: 3 } },
      opus: { efforts: ['xhigh'], capability: { xhigh: 3 } },
    },
    policy: { reviewEveryRequests: 0 },
  });
  await h.event('session.start', { cwd: '/fixture' });
  await h.event('turn.start', { turnId: 't1', text: 'Synthetic' });
  await h.event('command.run', { command: 'router', args: 'pin high' });
  await drain(h.step(step));
  h.settings({ availableModels: ['opus'] });
  await drain(h.step({ ...step, index: 1 }));
  await h.event('turn.complete', { turnId: 't1' });
  const record = traceOf(h);
  const result = replayEffortFirst(record, evidence(record));
  assert.equal(result.status, 'ok');
  assert.deepEqual(result.rows[0].pair, { model: 'claude-sonnet-5-5', effort: 'high' });
  assert.equal(result.rows[1].reason, 'no-route-native');
  assert.deepEqual(result.rows[1].pair, { model: step.model, effort: 'high' });
});

for (const [spent, manualEffort, nextEffort] of [
  [false, 'high', 'medium'],
  [true, 'high', 'medium'],
  [false, 'medium', 'high'],
  [true, 'medium', 'high'],
]) {
  test(`manual ${spent ? 'interval' : 'prefix'} at ${manualEffort} does not replace the next ${nextEffort} candidate effort`, async () => {
    async function run(engine) {
      const h = harness(JEV_KEY);
      const model = 'claude-sonnet-5-5';
      h.model(model);
      h.settings({ availableModels: ['sonnet'] });
      h.files.set(
        CONFIG,
        JSON.stringify({
          routingEngine: engine,
          autoPolicy: engine === 'auto' ? 'effort-first' : 'classic',
          models: { sonnet: { capability: {} } },
          policy: { reviewEveryRequests: 0 },
        }),
      );
      answering(h, jevResponse('low', { micro: 0.43, low: 0.57 }));
      await h.event('session.start', { cwd: '/fixture' });
      async function turn(id, effort) {
        await h.event('turn.start', { turnId: id, text: 'Synthetic' });
        await drain(h.step({ ...step, turnId: id, model, effort }));
        await h.event('turn.complete', { turnId: id });
      }
      if (spent) await turn('routed', 'medium');
      await h.event('command.run', { command: 'router', args: 'off' });
      await turn('manual', manualEffort);
      await h.event('command.run', { command: 'router', args: 'on' });
      await turn('next', nextEffort);
      return h;
    }
    const shadow = await run('shadow');
    const live = await run('auto');
    const record = traceOf(shadow);
    assert.deepEqual(replayTable(record).mismatches, []);
    const result = replayEffortFirst(record, evidence(record));
    assert.equal(result.status, 'ok');
    assert.deepEqual(result.rows.at(-1).pair, {
      model: live.requests.at(-1).model,
      effort: live.requests.at(-1).effort,
    });
    assert.equal(live.requests.at(-1).effort, nextEffort);
    assert.equal(result.rows.at(-1).reason, live.loop().decision.reason);
  });
}

test('a manual prefix does not replace the next native model in candidate replay', async () => {
  async function run(engine) {
    const h = harness(JEV_KEY);
    h.model('claude-sonnet-5-5');
    h.settings({ availableModels: ['sonnet', 'opus'] });
    h.files.set(
      CONFIG,
      JSON.stringify({
        routingEngine: engine,
        autoPolicy: engine === 'auto' ? 'effort-first' : 'classic',
        models: { sonnet: { capability: {} }, opus: { capability: {} } },
        policy: { reviewEveryRequests: 0 },
      }),
    );
    answering(h, jevResponse('low', { micro: 0.43, low: 0.57 }));
    await h.event('session.start', { cwd: '/fixture' });
    await h.event('command.run', { command: 'router', args: 'off' });
    await h.event('turn.start', { turnId: 'manual', text: 'Synthetic' });
    await drain(h.step({ ...step, turnId: 'manual', model: 'claude-sonnet-5-5', effort: 'high' }));
    await h.event('turn.complete', { turnId: 'manual' });
    h.model('claude-opus-5-5');
    await h.event('command.run', { command: 'router', args: 'on' });
    await h.event('turn.start', { turnId: 'next', text: 'Synthetic' });
    await drain(h.step({ ...step, turnId: 'next', model: 'claude-opus-5-5', effort: 'medium' }));
    await h.event('turn.complete', { turnId: 'next' });
    return h;
  }
  const shadow = await run('shadow');
  const live = await run('auto');
  const record = traceOf(shadow);
  assert.deepEqual(replayTable(record).mismatches, []);
  const result = replayEffortFirst(record, evidence(record));
  assert.equal(result.status, 'ok');
  assert.deepEqual(result.rows.at(-1).pair, { model: live.requests.at(-1).model, effort: live.requests.at(-1).effort });
  assert.equal(live.requests.at(-1).model, 'claude-opus-5-5');
});

test('an explicit effort command after a manual prefix still binds the served model', async () => {
  async function run(engine) {
    const h = harness(JEV_KEY);
    const model = 'claude-sonnet-5-5';
    h.model(model);
    h.settings({ availableModels: ['sonnet'] });
    h.files.set(
      CONFIG,
      JSON.stringify({
        routingEngine: engine,
        autoPolicy: engine === 'auto' ? 'effort-first' : 'classic',
        policy: { reviewEveryRequests: 0 },
      }),
    );
    answering(h, jevResponse('low', { low: 1 }));
    await h.event('session.start', { cwd: '/fixture' });
    await h.event('command.run', { command: 'router', args: 'off' });
    await h.event('turn.start', { turnId: 'manual', text: 'Synthetic' });
    await drain(h.step({ ...step, turnId: 'manual', model, effort: 'high' }));
    await h.event('turn.complete', { turnId: 'manual' });
    await h.event('command.run', { command: 'router', args: 'on' });
    const command = await h.event('command.run', { command: 'router', args: 'effort down' });
    assert.match(command.text, /medium/i);
    await h.event('turn.start', { turnId: 'next', text: 'Synthetic' });
    await drain(h.step({ ...step, turnId: 'next', model, effort: 'high' }));
    await h.event('turn.complete', { turnId: 'next' });
    return h;
  }
  const shadow = await run('shadow');
  const live = await run('auto');
  const record = traceOf(shadow);
  assert.deepEqual(replayTable(record).mismatches, []);
  const result = replayEffortFirst(record, evidence(record));
  assert.equal(result.status, 'ok');
  assert.deepEqual(result.rows.at(-1).pair, { model: live.requests.at(-1).model, effort: live.requests.at(-1).effort });
  assert.equal(result.rows.at(-1).reason, 'effort-down');
  assert.equal(live.requests.at(-1).effort, 'medium');
});

for (const [from, direction, incoming, refused] of [
  ['high', 'down', 'medium', false],
  ['medium', 'up', 'high', false],
  ['high', 'down', 'medium', true],
  ['medium', 'up', 'high', true],
]) {
  test(`first-use effort ${direction}${refused ? ' refused' : ''} restores ${from} after a manual prefix`, async () => {
    async function run(engine) {
      const h = harness(JEV_KEY);
      const model = 'claude-sonnet-5-5';
      h.model(model);
      h.settings({ availableModels: ['sonnet'] });
      h.files.set(
        CONFIG,
        JSON.stringify({
          routingEngine: engine,
          autoPolicy: engine === 'auto' ? 'effort-first' : 'classic',
          models: { sonnet: { capability: {} } },
          policy: { reviewEveryRequests: 0 },
        }),
      );
      answering(h, jevResponse('low', { micro: 0.43, low: 0.57 }));
      await h.event('session.start', { cwd: '/fixture' });
      await h.event('command.run', { command: 'router', args: 'off' });
      await h.event('turn.start', { turnId: 'manual', text: 'Synthetic' });
      await drain(h.step({ ...step, turnId: 'manual', model, effort: from }));
      await h.event('turn.complete', { turnId: 'manual' });
      await h.event('command.run', { command: 'router', args: 'on' });
      await h.event('command.run', { command: 'router', args: `effort ${direction}` });
      if (refused) h.settings({ availableModels: ['opus'] });
      await h.event('turn.start', { turnId: 'override', text: 'Synthetic' });
      await drain(h.step({ ...step, turnId: 'override', model, effort: incoming }));
      const reason = h.loop().decision.reason;
      await h.event('turn.complete', { turnId: 'override' });
      if (refused) h.settings({ availableModels: ['sonnet'] });
      await h.event('turn.start', { turnId: 'ordinary', text: 'Synthetic' });
      await drain(h.step({ ...step, turnId: 'ordinary', model, effort: incoming }));
      await h.event('turn.complete', { turnId: 'ordinary' });
      return { h, reason };
    }
    const shadow = await run('shadow');
    const live = await run('auto');
    const record = traceOf(shadow.h);
    assert.deepEqual(replayTable(record).mismatches, []);
    const result = replayEffortFirst(record, evidence(record));
    assert.equal(result.status, 'ok');
    assert.equal(result.rows.at(-2).reason, refused ? 'effort-unavailable' : `effort-${direction}`);
    assert.equal(live.reason, refused ? 'effort-unavailable' : `effort-${direction}`);
    assert.equal(live.h.requests.at(-1).effort, from);
    assert.deepEqual(result.rows.at(-1).pair, {
      model: live.h.requests.at(-1).model,
      effort: live.h.requests.at(-1).effort,
    });
  });
}

for (const [from, direction, incoming] of [
  ['high', 'down', 'medium'],
  ['medium', 'up', 'high'],
]) {
  test(`a substituted first-use effort ${direction} preserves responding-model fallback authority`, async () => {
    async function run(engine) {
      const h = harness(JEV_KEY);
      const model = 'claude-sonnet-5-5';
      h.model(model);
      h.settings({ availableModels: ['sonnet', 'opus'] });
      h.files.set(
        CONFIG,
        JSON.stringify({
          routingEngine: engine,
          autoPolicy: engine === 'auto' ? 'effort-first' : 'classic',
          models: { sonnet: { capability: {} }, opus: { capability: {} } },
          policy: { reviewEveryRequests: 0 },
        }),
      );
      answering(h, jevResponse('low', { micro: 0.43, low: 0.57 }));
      await h.event('session.start', { cwd: '/fixture' });
      await h.event('command.run', { command: 'router', args: 'off' });
      await h.event('turn.start', { turnId: 'manual', text: 'Synthetic' });
      await drain(h.step({ ...step, turnId: 'manual', model, effort: from }));
      await h.event('turn.complete', { turnId: 'manual' });
      await h.event('command.run', { command: 'router', args: 'on' });
      await h.event('command.run', { command: 'router', args: `effort ${direction}` });
      await h.event('turn.start', { turnId: 'override', text: 'Synthetic' });
      await drain(
        h.step(
          { ...step, turnId: 'override', model, effort: incoming },
          {
            usage: {
              model: 'claude-opus-5-5',
              input_tokens: 100,
              cache_read_input_tokens: 800,
              cache_creation_input_tokens: 200,
              output_tokens: 10,
            },
          },
        ),
      );
      const observedEffort = h.loop().lastRequest.effort;
      await h.event('turn.complete', { turnId: 'override' });
      await h.event('turn.start', { turnId: 'ordinary', text: 'Synthetic' });
      await drain(h.step({ ...step, turnId: 'ordinary', model, effort: incoming }));
      await h.event('turn.complete', { turnId: 'ordinary' });
      return { h, observedEffort };
    }
    const shadow = await run('shadow');
    const live = await run('auto');
    assert.equal(live.observedEffort, null);
    const record = traceOf(shadow.h);
    assert.deepEqual(replayTable(record).mismatches, []);
    const result = replayEffortFirst(record, evidence(record));
    assert.equal(result.status, 'ok');
    assert.deepEqual(result.rows.at(-1).pair, {
      model: live.h.requests.at(-1).model,
      effort: live.h.requests.at(-1).effort,
    });
    assert.equal(live.h.loop().decision.reason, 'reentry');
    assert.equal(result.rows.at(-1).reason, 'reentry');
  });
}

test('successive first-use effort commands keep the original manual restoration pair', async () => {
  async function run(engine) {
    const h = harness(JEV_KEY);
    const model = 'claude-sonnet-5-5';
    h.model(model);
    h.settings({ availableModels: ['sonnet'] });
    h.files.set(
      CONFIG,
      JSON.stringify({
        routingEngine: engine,
        autoPolicy: engine === 'auto' ? 'effort-first' : 'classic',
        models: { sonnet: { capability: {} } },
        policy: { reviewEveryRequests: 0 },
      }),
    );
    answering(h, jevResponse('low', { micro: 0.43, low: 0.57 }));
    await h.event('session.start', { cwd: '/fixture' });
    await h.event('command.run', { command: 'router', args: 'off' });
    await h.event('turn.start', { turnId: 'manual', text: 'Synthetic' });
    await drain(h.step({ ...step, turnId: 'manual', model, effort: 'high' }));
    await h.event('turn.complete', { turnId: 'manual' });
    await h.event('command.run', { command: 'router', args: 'on' });
    for (const [turnId, effort] of [
      ['first', 'medium'],
      ['second', 'low'],
    ]) {
      await h.event('command.run', { command: 'router', args: 'effort down' });
      await h.event('turn.start', { turnId, text: 'Synthetic' });
      await drain(h.step({ ...step, turnId, model, effort }));
      await h.event('turn.complete', { turnId });
    }
    await h.event('turn.start', { turnId: 'ordinary', text: 'Synthetic' });
    await drain(h.step({ ...step, turnId: 'ordinary', model, effort: 'low' }));
    await h.event('turn.complete', { turnId: 'ordinary' });
    return h;
  }
  const shadow = await run('shadow');
  const live = await run('auto');
  const record = traceOf(shadow);
  assert.deepEqual(replayTable(record).mismatches, []);
  const result = replayEffortFirst(record, evidence(record));
  assert.equal(result.status, 'ok');
  assert.equal(live.requests.at(-1).effort, 'high');
  assert.deepEqual(result.rows.at(-1).pair, { model: live.requests.at(-1).model, effort: live.requests.at(-1).effort });
});
