import assert from 'node:assert/strict';
import test from 'node:test';
import { initialAutoState, proposeAutoRoute } from '../lib/auto-engine.mjs';
import { loadConfig } from '../lib/config.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, step } from './harness.mjs';
import { advice, jevResponse, T0, user } from './helpers.mjs';
import { eachRow } from './table.mjs';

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

test('synthetic signal fields do not change existing advice or serving', async () =>
  eachRow(
    [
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
    ],
    ([field, value]) => `synthetic ${field}=${value} does not change existing advice or serving`,
    async ([field, value]) => {
      const baseline = await observe('Design a synthetic lock.');
      const annotated = await observe('Design a synthetic lock.', { [field]: value });
      assert.equal(baseline.calls.length, 1);
      assert.deepEqual(annotated.calls, baseline.calls);
      assert.deepEqual(served(annotated), served(baseline));
    },
  ));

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

test('synthetic operation floors change shadow startup decisions but can both help and harm', () => {
  const base = loadConfig({});
  const model = (id, capability, input) => ({
    id,
    input,
    output: input * 2,
    cacheRead: input / 10,
    contextWindow: 100_000,
    efforts: [],
    billing: 'plan',
    capability: { default: capability },
  });
  const config = {
    ...base,
    cache: { ...base.cache, mode: 'disabled' },
    models: { simple: model('simple', 1, 1), strong: model('strong', 3, 3) },
  };
  const facts = {
    contextTokens: 1000,
    historyMeasured: true,
    models: {},
    effort: null,
    downAllowed: true,
    dwellAllowed: true,
    lastRequest: { tokens: 1000, outputTokens: 0 },
  };
  const input = {
    config,
    facts,
    now: T0,
    mode: 'balanced',
    startup: true,
    incumbent: { model: 'simple', effort: null },
    advice: advice('low', { low: 1 }),
  };
  // Labels and minima are deliberately synthetic, not classifier accuracy or real task grades.
  const cases = [
    { task: 'describe', signal: 'describe', required: 1 },
    { task: 'design', signal: 'design', required: 3 },
    { task: 'describe', signal: 'design', required: 1 }, // opposing label
    { task: 'design', signal: 'unknown', required: 3 },
  ];
  const counts = { changed: 0, baselineMiss: 0, projectedMiss: 0, falseEscalation: 0 };
  for (const item of cases) {
    const project = ({ signal }) =>
      proposeAutoRoute({ ...input, state: initialAutoState({ demand: signal === 'design' ? 3 : 1, routedDemand: 1 }) });
    const baseline = project({ signal: 'unknown' });
    const projected = project(item);
    assert.deepEqual(
      project({ ...item, signal: 'unknown' }).move,
      baseline.move,
      'unknown must use the baseline floor',
    );
    const capacity = (decision) => config.models[decision.move.route.model].capability.default;
    const before = capacity(baseline);
    const after = capacity(projected);
    counts.changed += Number(baseline.move.route.model !== projected.move.route.model);
    counts.baselineMiss += Number(before < item.required);
    counts.projectedMiss += Number(after < item.required);
    counts.falseEscalation += Number(before >= item.required && after > before);
    for (const signal of ['describe', 'apply', 'unknown', 'invalid'])
      assert.deepEqual(project({ signal }).move, baseline.move, signal);
    assert.equal(project({ signal: 'design' }).move.route.model, 'strong');
  }
  assert.deepEqual(counts, { changed: 2, baselineMiss: 2, projectedMiss: 1, falseEscalation: 1 });
});
