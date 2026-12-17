import assert from 'node:assert/strict';
import test from 'node:test';
import { answering, CONFIG, drain, harness, JEV_KEY, step } from './harness.mjs';
import { jevResponse, user } from './helpers.mjs';

// Extra answers model possible annotations, not classifier inputs or a proposed policy.
async function observe(text, extra = {}, route = 'low') {
  const h = harness(JEV_KEY);
  h.messages(async () => [user(text)]);
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'auto', policy: { reviewEveryRequests: 0 } }));
  const response = jevResponse(route, { [route]: 1 }, 0, { code: 1 }, 'produce');
  Object.assign(response.answers, extra);
  const calls = answering(h, response);
  await h.event('session.start', { cwd: '/fixture' });
  await h.event('turn.start', { turnId: 't1', text });
  await drain(h.step(step));
  return {
    request: h.requests[0],
    calls,
    decision: h.loop().decision,
    demand: h.loop().auto.state.demand,
    advice: h.loop().auto.advice,
  };
}

function served(result) {
  return {
    request: result.request,
    reason: result.decision.reason,
    route: result.decision.route,
    demand: result.demand,
    advice: result.advice,
  };
}

for (const [field, value] of [
  ['operation', 'describe'],
  ['operation', 'apply'],
  ['operation', 'design'],
  ['operation', 'unknown'],
  ['difficultyDuration', 'one-request'],
  ['difficultyDuration', 'bounded'],
  ['difficultyDuration', 'unknown'],
  ['remainingWork', 'one-request'],
  ['remainingWork', 'bounded'],
  ['remainingWork', 'unknown'],
  ['operation', 'invalid'],
  ['difficultyDuration', -1],
  ['remainingWork', null],
]) {
  test(`synthetic ${field}=${value} does not change existing advice or serving`, async () => {
    const baseline = await observe('Design a synthetic lock.');
    const annotated = await observe('Design a synthetic lock.', { [field]: value });
    assert.equal(baseline.calls.length, 1);
    assert.deepEqual(annotated.calls, baseline.calls);
    assert.deepEqual(served(annotated), served(baseline));
  });
}

test('the same topic with describe and design actions keeps the route when existing advice is fixed', async () => {
  const describe = await observe('Describe the synthetic lock.');
  const design = await observe('Design the synthetic lock.');
  assert.equal(describe.calls.length, 1);
  assert.equal(design.calls.length, 1);
  assert.notDeepEqual(design.calls, describe.calls);
  assert.deepEqual(served(design), served(describe));
});

test('a topic change alone keeps the route when existing advice is fixed', async () => {
  const lock = await observe('Describe the synthetic lock.');
  const queue = await observe('Describe the synthetic queue.');
  assert.equal(lock.calls.length, 1);
  assert.equal(queue.calls.length, 1);
  assert.notDeepEqual(queue.calls, lock.calls);
  assert.deepEqual(served(queue), served(lock));
});

test('an unknown signal cannot override an uncertain existing answer', async () => {
  const baseline = await observe('Synthetic task.', {}, 'uncertain');
  const annotated = await observe('Synthetic task.', { operation: 'unknown' }, 'uncertain');
  assert.equal(baseline.calls.length, 1);
  assert.deepEqual(annotated.calls, baseline.calls);
  assert.deepEqual(served(annotated), served(baseline));
});
