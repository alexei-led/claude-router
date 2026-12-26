import assert from 'node:assert/strict';
import test from 'node:test';
import { replayAuto, replayTable } from '../lib/replay.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, step, traceOf } from './harness.mjs';
import { assistant, jevResponse, toolResult, user } from './helpers.mjs';
import { eachRow } from './table.mjs';

const MODELS = {
  haiku: { capability: { low: 0, medium: 0.5, high: 1, xhigh: 1.5, max: 1.5 } },
  sonnet: { capability: { low: 1, medium: 1.5, high: 2, xhigh: 2, max: 2 } },
  opus: { capability: { low: 2, medium: 2.5, high: 3, xhigh: 3, max: 3 } },
  fable: { capability: { low: 3, medium: 3, high: 3, xhigh: 3, max: 3 } },
};

test('a replaced equal-length history cannot reuse a successful-check downgrade checkpoint', async () => {
  const run = async (replace) => {
    const h = harness(JEV_KEY);
    h.files.set(
      CONFIG,
      JSON.stringify({
        routingEngine: 'shadow',
        activityRouting: 'off',
        models: MODELS,
        policy: { reviewEveryRequests: 0, minDwellRequests: 0, downgradeVotes: 1 },
      }),
    );
    answering(h, jevResponse('high', { high: 1 }));
    await h.event('session.start', { cwd: '/fixture' });
    const first = [user('branch A')];
    h.messages(async () => first);
    await h.submit({ text: 'branch A', origin: { kind: 'composer' }, wait: false }, () =>
      h.event('turn.start', { turnId: 't1', text: 'branch A' }),
    );
    await drain(h.step({ ...step, turnId: 't1', messageCount: 1 }));
    h.messages(async () => [...first, { role: 'assistant', content: [{ type: 'text', text: 'done' }] }]);
    await h.event('turn.complete', { turnId: 't1' });

    answering(h, jevResponse('low', { low: 1 }, 1));
    const prefix = replace ? [user('unrelated branch B')] : first;
    const messages = [
      ...prefix,
      { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'npm test' } }] },
      toolResult('passed'),
      user('continue'),
    ];
    h.messages(async () => messages);
    await h.submit({ text: 'continue', origin: { kind: 'composer' }, wait: false }, () =>
      h.event('turn.start', { turnId: 't2', text: 'continue' }),
    );
    await drain(h.step({ ...step, turnId: 't2', messageCount: messages.length }));
    await h.event('turn.complete', { turnId: 't2' });
    const record = traceOf(h);
    const table = replayTable(record);
    assert.deepEqual(table.mismatches, []);
    assert.equal(JSON.stringify(record).includes('checkpointPrefix'), false);
    assert.equal(replayAuto(record, table.rows).at(-1).pair.model, h.requests.at(-1).model);
    return h;
  };
  const replaced = await run(true);
  const appendOnly = await run(false);
  assert.equal(replaced.loop().decision.reason, 'downgrade-held');
  assert.equal(appendOnly.loop().decision.reason, 'downgrade');
});

test('an observed route switch records the branch prefix beyond the first prompt', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ activityRouting: 'on', routingEngine: 'shadow' }));
  answering(h, jevResponse('medium', { medium: 1 }, 0, { ops: 0.9, code: 0.1 }, 'execute'));
  await h.event('session.start', { cwd: '/fixture' });
  const prompt = user('Run the worker brief.');
  h.messages(async () => [prompt]);
  await h.submit({ text: 'Run the worker brief.', origin: { kind: 'composer' }, wait: false }, () =>
    h.event('turn.start', { turnId: 'switch', text: 'Run the worker brief.' }),
  );
  await drain(h.step({ ...step, turnId: 'switch' }));
  const result = (id, content) => ({
    role: 'user',
    content: [{ type: 'tool_result', tool_use_id: id, content, is_error: false }],
  });
  const firstBranch = [
    prompt,
    { role: 'assistant', content: [{ type: 'tool_use', id: 'b', name: 'Bash', input: { command: 'ls' } }] },
    result('b', 'ok'),
    { role: 'assistant', content: [{ type: 'tool_use', id: 'e', name: 'Edit', input: {} }] },
    result('e', 'ok'),
  ];
  h.messages(async () => firstBranch);
  await drain(h.step({ ...step, turnId: 'switch', index: 1, messageCount: firstBranch.length }));
  await h.event('turn.complete', { turnId: 'switch' });
  const switched = traceOf(h)
    .events.flatMap((event) => event.operations ?? [])
    .find((op) => op.kind === 'observed');
  assert.equal(switched?.taskProgress?.cursorDomain, 'normalized');
  assert.equal(JSON.stringify(traceOf(h)).includes('checkpointPrefix'), false);

  const replacement = [
    prompt,
    { role: 'assistant', content: [{ type: 'tool_use', id: 'x', name: 'Edit', input: {} }] },
    result('x', 'different'),
    { role: 'assistant', content: [{ type: 'tool_use', id: 'c', name: 'Bash', input: { command: 'npm test' } }] },
    result('c', 'passed'),
    user('Continue.'),
  ];
  answering(h, jevResponse('low', { low: 1 }, 1));
  h.messages(async () => replacement);
  await h.submit({ text: 'Continue.', origin: { kind: 'composer' }, wait: false }, () =>
    h.event('turn.start', { turnId: 'replacement', text: 'Continue.' }),
  );
  await drain(h.step({ ...step, turnId: 'replacement', messageCount: replacement.length }));
  assert.equal(h.loop().generation, 1);
  await h.event('turn.complete', { turnId: 'replacement' });
  const record = traceOf(h);
  const table = replayTable(record);
  assert.deepEqual(table.mismatches, []);
  assert.equal(table.rows.at(-1).generation, 1);
  assert.equal(replayAuto(record, table.rows).at(-1).generation, 1);
});

test('Auto rechecks the cold-write cap and votes on history replacement', async () =>
  eachRow(
    [false, true],
    (replace) => `Auto rechecks the cold-write cap and votes on history replacement (replace=${replace})`,
    async (replace) => {
      const h = harness(JEV_KEY);
      h.files.set(
        CONFIG,
        JSON.stringify({
          routingEngine: 'auto',
          activityRouting: 'off',
          models: {
            opus: { billing: 'credits', input: 1, capability: { xhigh: 3 } },
            haiku: { capability: { medium: 1 } },
          },
          policy: { reviewEveryRequests: 0, cashCapUsd: 0.1 },
        }),
      );
      h.settings({ availableModels: ['opus', 'haiku'] });
      answering(h, jevResponse('high', { high: 1 }));
      await h.event('session.start', { cwd: '/fixture' });
      let messages = [user('A')];
      h.messages(async () => messages);
      await h.event('turn.start', { turnId: 'first', text: 'A' });
      await drain(h.step({ ...step, turnId: 'first' }));
      await h.event('turn.complete', { turnId: 'first' });
      assert.equal(h.requests[0].model, 'claude-opus-5-6');
      const generation = h.loop().generation;
      h.usage({ context: { tokens: 200000, breakdown: { totalTokens: 200000 } }, rateLimits: [] });
      messages = [user(replace ? 'B' : 'A'), assistant('reply'), user('Next')];
      await h.event('turn.start', { turnId: 'next', text: 'Next' });
      await drain(h.step({ ...step, turnId: 'next', messageCount: messages.length }));
      assert.equal(h.requests[1].model, replace ? step.model : 'claude-opus-5-6');
      assert.equal(h.loop().decision.auto.outcome, replace ? 'cash-capped' : 'meets-demand');
      assert.equal(h.loop().generation, generation + Number(replace));
      assert.deepEqual(h.loop().auto.state.votes, replace ? [3] : [3, 3]);
      assert.equal(h.loop().hasRoutedDecision, true);
    },
  ));
