import assert from 'node:assert/strict';
import test from 'node:test';
import { answering, CONFIG, drain, harness, JEV_KEY, step } from './harness.mjs';
import { jevResponse, toolResult, user } from './helpers.mjs';

test('the hook stores normalized evidence separately from inflated engine counts', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'table', policy: { reviewEveryRequests: 0 } }));
  answering(h, jevResponse('high', { high: 1 }));
  await h.event('session.start', { cwd: '/fixture' });
  h.messages(async () => [user('Synthetic task')]);
  await h.event('turn.start', { turnId: 'cursor', text: 'Synthetic task' });
  await drain(h.step({ ...step, turnId: 'cursor', messageCount: 115 }));
  assert.equal(h.loop().switchedAt.messageCount, 115);
  assert.equal(h.loop().switchedAt.historyCursor, 1);
  assert.equal(h.loop().switchedAt.cursorDomain, 'normalized');
});

test('the hook does not use a deflated engine count as the evidence cursor', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'table', policy: { reviewEveryRequests: 0 } }));
  answering(h, jevResponse('high', { high: 1 }));
  await h.event('session.start', { cwd: '/fixture' });
  h.messages(async () => [user('Synthetic task')]);
  await h.event('turn.start', { turnId: 'cursor-deflated', text: 'Synthetic task' });
  await drain(h.step({ ...step, turnId: 'cursor-deflated', messageCount: 0 }));
  assert.equal(h.loop().switchedAt.messageCount, 0);
  assert.equal(h.loop().switchedAt.historyCursor, 1);
  assert.equal(h.loop().switchedAt.cursorDomain, 'normalized');
});

test('a route-change decision invalidates old checkpoint before a lost reply write', async () => {
  const h = harness(JEV_KEY);
  h.files.set(
    CONFIG,
    JSON.stringify({
      routingEngine: 'table',
      activityRouting: 'off',
      policy: { reviewEveryRequests: 0, minDwellRequests: 0, downgradeVotes: 1 },
    }),
  );
  answering(h, jevResponse('low', { low: 1 }));
  await h.event('session.start', { cwd: '/fixture' });
  h.messages(async () => [user('Synthetic task')]);
  await h.event('turn.start', { turnId: 'route-a', text: 'Synthetic task' });
  await drain(h.step({ ...step, turnId: 'route-a' }));

  const servedFromA = h.requests[0].model;
  assert.equal(h.loop().switchedAt.historyCursor, 1);
  await h.event('turn.complete', { turnId: 'route-a' });
  answering(h, jevResponse('high', { high: 1 }));
  const withFreshCheck = [
    user('Synthetic task'),
    { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'npm test' } }] },
    toolResult('passed'),
    user('Continue the same task'),
  ];
  h.messages(async () => withFreshCheck);
  await h.event('turn.start', { turnId: 'route-b', text: 'Next synthetic task' });
  await drain(
    h.step({ ...step, turnId: 'route-b', index: 0 }, () => {
      // Model a concurrent hold-release write after the decision persisted and before its reply is observed.
      const current = h.state.get('loops:main');
      h.state.set('loops:main', { ...current, version: current.version + 1 });
      return {};
    }),
  );

  const afterLostReply = h.loop();
  assert.notEqual(afterLostReply.decision.model, servedFromA);
  assert.equal(afterLostReply.switchedAt.historyCursor, null);
  assert.equal(afterLostReply.switchedAt.cursorDomain, null);

  await h.event('turn.complete', { turnId: 'route-b' });
  answering(h, jevResponse('low', { low: 1 }, 1));
  h.messages(async () => [...withFreshCheck.slice(0, -1), user('Continue again')]);
  await h.event('turn.start', { turnId: 'route-c', text: 'Continue again' });
  await drain(h.step({ ...step, turnId: 'route-c', index: 0 }));
  assert.equal(h.requests.at(-1).model, afterLostReply.decision.model);
  assert.equal(h.loop().decision.reason, 'downgrade-held');
});

test('a continuation switch retires old evidence before a concurrent write can lose the reply', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'auto', policy: { reviewEveryRequests: 0 } }));
  answering(h, jevResponse('high', { high: 1 }));
  await h.event('session.start', { cwd: '/fixture' });
  await h.event('turn.start', { turnId: step.turnId, text: 'Synthetic task' });
  await drain(h.step(step));
  assert.equal(h.loop().switchedAt.historyCursor, 1);
  assert.equal(h.requests[0].model, 'claude-opus-5-6');
  h.settings({ availableModels: ['sonnet'] });
  h.messages(async () => [
    user('One edit.'),
    { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'npm test' } }] },
    toolResult('passed'),
  ]);
  await drain(
    h.step({ ...step, index: 1, messageCount: 3 }, () => {
      const current = h.state.get('loops:main');
      h.state.set('loops:main', { ...current, version: current.version + 1 });
      return {};
    }),
  );
  assert.equal(h.requests[1].model, 'claude-sonnet-5-6');
  assert.equal(h.loop().requests, 1, 'the reply lost the write');
  assert.equal(h.loop().switchedAt.historyCursor, null);
});
