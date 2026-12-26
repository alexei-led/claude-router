import assert from 'node:assert/strict';
import test from 'node:test';
import { replayAuto, replayEffortFirst, replayTable } from '../lib/replay.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, shadowHarness, step, traceOf } from './harness.mjs';
import { assistant, jevResponse, toolResult, user } from './helpers.mjs';
import { eachRow } from './table.mjs';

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
  assert.notEqual(
    result.rows[0].pair.model,
    replayTable(record).rows[0].pair.model,
    'the candidate differs from Table',
  );
});

// Each row damages one recording; the candidate must refuse it and return no rows.
test('candidate replay refuses incomplete or damaged evidence without rows', async () => {
  const base = await capture();
  const requests = (record) => record.events.filter((event) => event.type === 'request');
  const responses = (record) => record.events.filter((event) => event.type === 'response');
  const append = (record, event, extra) =>
    record.events.push({ ...structuredClone(event), seq: record.events.at(-1).seq + 1, ...extra });
  const reindex = (record, at, index) => {
    requests(record)[at].index = index;
    responses(record).find((event) => event.requestSeq === requests(record)[at].seq).index = index;
  };
  const turnIs = (turn) => (record) => {
    for (const event of [...requests(record), ...responses(record)]) event.turn = turn;
  };
  const rows = [
    ['no side evidence', 'unsupported', undefined, () => {}, () => ({})],
    ['a Table mismatch', 'blocked', undefined, (r) => (requests(r)[0].operations[0].expected.reason = 'other')],
    [
      'malformed learned cache evidence',
      'unsupported',
      undefined,
      () => {},
      (side) => {
        Object.values(side)[0][0].learned = { models: { synthetic: { gap: 'invalid' } } };
        return side;
      },
    ],
    ['no first request', 'unsupported', 'first-request-missing', (r) => reindex(r, 0, 1)],
    ['a repeated index', 'unsupported', 'request-sequence-invalid', (r) => reindex(r, 1, 0)],
    ['a skipped index', 'unsupported', 'request-sequence-invalid', (r) => reindex(r, 1, 2)],
    ['a duplicate response', 'unsupported', 'request-response-invalid', (r) => append(r, responses(r).at(-1))],
    ['a missing response', 'unsupported', undefined, (r) => r.events.splice(r.events.indexOf(responses(r)[0]), 1)],
    ['unverified history', 'unsupported', 'history-unverified', (r) => delete r.events[0].historyVerified],
    ['a zero turn', 'unsupported', 'turn-invalid', turnIs(0)],
    ['a fractional turn', 'unsupported', 'turn-invalid', turnIs(1.5)],
  ];
  const accepted = rows.filter(([, status, reason, damage, sideOf = (side) => side]) => {
    const record = structuredClone(base);
    damage(record);
    const result = replayEffortFirst(record, sideOf(evidence(record)));
    return result.status !== status || result.rows !== undefined || (reason && result.reason !== reason);
  });
  assert.deepEqual(
    accepted.map(([name]) => name),
    [],
  );
});

test('integrated candidate keeps the current model where classic Auto switches for the same demand', async () => {
  const h = harness(JEV_KEY);
  h.model('claude-opus-5-6');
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
    await drain(h.step({ ...step, turnId, model: 'claude-opus-5-6', effort: 'medium', messageCount: i === 1 ? 1 : 3 }));
    await h.event('turn.complete', { turnId });
  }
  const record = traceOf(h);
  const table = replayTable(record);
  assert.deepEqual(table.mismatches, []);
  const classic = replayAuto(record, table.rows);
  const candidate = replayEffortFirst(record, evidence(record));
  assert.equal(candidate.status, 'ok');
  assert.deepEqual(classic[1].pair, { model: 'claude-haiku-5-5', effort: 'high' });
  assert.deepEqual(candidate.rows[1].pair, { model: 'claude-opus-5-6', effort: 'xhigh' });
});

test('candidate continuation uses its own 5.x first effort when Table started on a non-message model', async () => {
  const h = harness(JEV_KEY);
  h.model('claude-sonnet-5-6');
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
  await drain(h.step({ ...step, model: 'claude-sonnet-5-6' }));
  h.messages(async () => [user('Synthetic'), assistant('running', ['Bash']), toolResult('ok')]);
  await drain(h.step({ ...step, model: 'claude-sonnet-5-6', index: 1, messageCount: 3 }));
  h.messages(async () => [
    user('Synthetic'),
    assistant('running', ['Bash']),
    toolResult('ok'),
    assistant('fixing', ['Edit']),
    toolResult('ok'),
  ]);
  await drain(h.step({ ...step, model: 'claude-sonnet-5-6', index: 2, messageCount: 5 }));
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
  assert.deepEqual(held.rows[0].pair, { model: 'claude-opus-5-6', effort: 'medium' });
  assert.deepEqual(held.rows[2].pair, { model: 'claude-sonnet-5-6', effort: 'medium' });
  // Without per-message control, high on Opus is eligible; applying a hold after ranking would send an under-rated pair.
  const unheldSide = structuredClone(side);
  for (const entry of unheldSide[last.seq]) entry.effortPerMessage = false;
  const unheld = replayEffortFirst(record, unheldSide);
  assert.equal(unheld.status, 'ok');
  assert.deepEqual(unheld.rows[2].pair, { model: 'claude-opus-5-6', effort: 'high' });
  delete side[last.seq][0].effortPerMessage;
  const missing = replayEffortFirst(record, side);
  assert.equal(missing.status, 'unsupported');
  assert.equal(missing.rows, undefined);
});

test('an operation-free outage continuation blocks reassessment only for an excluded model', async (t) =>
  eachRow(
    [true, false],
    (excluded) =>
      `an operation-free outage continuation ${excluded ? 'blocks reassessment' : 'allows native pass-through'}`,
    async (excluded) => {
      t.mock.timers.reset();
      t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
      const h = harness(JEV_KEY);
      h.model('claude-opus-5-6');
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
          await drain(h.step({ ...step, turnId: id, index, model: 'claude-opus-5-6' }));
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
        assert.equal(result.rows.at(-1).pair.model, 'claude-opus-5-6');
      }
    },
  ));

test('a blocked catalog or mode change outlasts dwell and a pin', async () =>
  eachRow(
    [
      ['catalog', true],
      ['mode', false],
    ],
    ([change, pin]) => `blocked ${change} change outlasts dwell${pin ? ' and a pin' : ''}`,
    async ([change, pin]) => {
      const h = harness(JEV_KEY);
      const model = 'claude-opus-5-6';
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
    },
  ));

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
  assert.equal(result.rows[0].pair.model, 'claude-sonnet-5-6');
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
    h.model('claude-sonnet-5-6');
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
    await drain(h.step({ ...step, model: 'claude-sonnet-5-6', effort: 'medium' }));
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
  assert.deepEqual(result.rows[0].pair, { model: 'claude-sonnet-5-6', effort: 'high' });
  assert.equal(result.rows[1].reason, 'no-route-native');
  assert.deepEqual(result.rows[1].pair, { model: step.model, effort: 'high' });
});

test('first-use effort commands restore the manual pair', async () =>
  eachRow(
    [
      ['high', 'down', 'medium', false],
      ['medium', 'up', 'high', true],
    ],
    ([from, direction, , refused]) =>
      `first-use effort ${direction}${refused ? ' refused' : ''} restores ${from} after a manual prefix`,
    async ([from, direction, incoming, refused]) => {
      async function run(engine) {
        const h = harness(JEV_KEY);
        const model = 'claude-sonnet-5-6';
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
    },
  ));

test('a substituted first-use effort keeps the responding model fallback', async () =>
  eachRow(
    [['high', 'down', 'medium']],
    ([, direction]) => `a substituted first-use effort ${direction} preserves responding-model fallback authority`,
    async ([from, direction, incoming]) => {
      async function run(engine) {
        const h = harness(JEV_KEY);
        const model = 'claude-sonnet-5-6';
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
                model: 'claude-opus-5-6',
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
    },
  ));
