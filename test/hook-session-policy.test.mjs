import assert from 'node:assert/strict';
import test from 'node:test';
import { replayEffortFirst, replayTable } from '../lib/replay.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, press, start, step, texts, traceOf } from './harness.mjs';
import { assistant, jevResponse, T0, user } from './helpers.mjs';
import { eachRow } from './table.mjs';

const native = 'claude-opus-5-6';
const sonnet = 'claude-sonnet-5-6';
const incoming = { ...step, model: native, effort: 'xhigh' };
const low = jevResponse('low', { low: 1 }, 0, { code: 1 }, 'produce');
const medium = jevResponse('medium', { medium: 1 }, 1, { code: 1 }, 'produce');
const command = (h, args) => h.event('command.run', { command: 'router', args });
function make(patch = {}, prior = null) {
  const h = harness(JEV_KEY, prior?.preferences, prior?.state);
  h.model(native);
  h.files.set(
    CONFIG,
    JSON.stringify({ routingEngine: 'auto', autoPolicy: 'session', policy: { reviewEveryRequests: 0 }, ...patch }),
  );
  answering(h, low, medium);
  return h;
}
async function flow(patch = {}) {
  const h = make(patch);
  await start(h);
  h.messages(async () => [user('One edit.')]);
  await drain(h.step(incoming));
  await h.event('turn.complete', { turnId: 't1' });
  await h.event('turn.start', { turnId: 'next', text: 'Implement.' });
  h.messages(async () => [user('One edit.'), assistant('done'), user('Implement.')]);
  await drain(h.step({ ...incoming, turnId: 'next', messageCount: 3 }));
  await h.event('turn.complete', { turnId: 'next' });
  return h;
}

function side(record) {
  return Object.fromEntries(
    record.events
      .filter((e) => e.type === 'request')
      .map((e) => [e.seq, e.operations.map(() => ({ effortPerMessage: true, learned: { models: {} } }))]),
  );
}

test('the committed startup fit enables exactly one early correction, in the hook and replay', async () => {
  const h = await flow();
  assert.deepEqual(
    h.requests.map((r) => [r.model, r.effort]),
    [
      [sonnet, 'low'],
      [sonnet, 'high'],
    ],
  );
  assert.equal(h.loop().discovery, false);
  assert.equal(h.loop().decision.auto.policy, 'session');
  assert.match((await command(h, 'decisions')).text, /session · demand/);
  const record = traceOf(await flow({ routingEngine: 'shadow' }));
  assert.deepEqual(replayTable(record).mismatches, []);
  const replay = replayEffortFirst(record, side(record), 'session');
  assert.equal(replay.status, 'ok', replay.reason);
  assert.deepEqual(
    replay.rows.map((r) => r.pair),
    h.requests.map(({ model, effort }) => ({ model, effort })),
  );
  const old = traceOf(await flow({ routingEngine: 'shadow', autoPolicy: 'classic' }));
  assert.equal(replayEffortFirst(old, side(old), 'session').reason, 'session-catalog-missing');
});

test('a weak second prompt consumes the correction even though the route stays', async () => {
  const h = make();
  answering(h, low, low, medium);
  await start(h);
  await drain(h.step(incoming));
  assert.equal(h.loop().discovery, true);
  for (const turnId of ['again', 'last']) {
    await h.event('turn.start', { turnId, text: 'Next' });
    await drain(h.step({ ...incoming, turnId }));
    assert.equal(h.loop().discovery, false);
  }
  assert.equal(h.requests.at(-1).effort, 'low');
});
test('Cost refuses an excluded native model when nothing cheaper is allowed', () =>
  eachRow(
    [native, 'opus', 'claude-fable-5-2[1m]', 'fable'],
    (model) => `Cost refuses excluded native ${model} when no cheaper model is allowed`,
    async (model) => {
      const h = make({ mode: 'cost' });
      h.settings({ availableModels: ['opus', 'fable'] });
      await start(h);
      const result = await drain(h.step({ ...incoming, model }));
      assert.equal(h.requests.length, 0);
      assert.match(result.answer, /No eligible model/);
      await command(h, 'off');
      await h.event('turn.start', { turnId: 'manual', text: 'Manual.' });
      await drain(h.step({ ...incoming, model, turnId: 'manual' }));
      assert.equal(h.requests.at(-1).model, model);
    },
  ));
test('a Cost pin above the ceiling is refused visibly, not silently weakened', async () => {
  const h = make({ mode: 'cost' });
  await start(h);
  await command(h, 'pin high');
  const result = await drain(h.step(incoming));
  assert.equal(h.requests.length, 0);
  assert.match(result.answer, /Cost cannot satisfy/);
  assert.equal(h.view().pendingPin, null);
});
test('an unanswered or substituted reply never opens discovery', async () => {
  for (const response of [{ usage: null, stopReason: null }, { usage: { model: native } }]) {
    const h = make();
    await start(h);
    await drain(h.step(incoming, response));
    assert.notEqual(h.loop().discovery, true);
  }
});
test('three successful comparable replies display an observed median without changing the route', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  const h = make();
  answering(h, low);
  await start(h);
  for (const [index, ms] of [120, 400, 180].entries()) {
    await drain(
      h.step({ ...incoming, index }, () => {
        t.mock.timers.tick(ms);
        return {};
      }),
    );
  }
  assert.deepEqual(
    h.requests.map((r) => r.effort),
    ['low', 'low', 'low'],
  );
  await press(h, 'route-details');
  const pane = async () => texts(await h.render()).join(' ');
  assert.match(await pane(), /180 ms median/);
  assert.match(await pane(), /speed unknown/);
  assert.doesNotMatch(JSON.stringify([...h.state.values()]), /medianMs|elapsedMs/);
  await press(h, 'tab-usage');
  await press(h, 'delete-history');
  await press(h, 'delete-confirm');
  await press(h, 'tab-now');
  assert.doesNotMatch(await pane(), /180 ms median/);
});

test('a mixed-provider catalog does not acquire an implicit Claude preference', async () => {
  const h = make({
    models: {
      other: {
        id: 'gateway-model',
        billing: 'credits',
        contextWindow: 1000000,
        input: 3,
        output: 8,
        cacheRead: 0.1,
        efforts: ['low'],
        capability: { low: 0 },
      },
    },
  });
  await start(h);
  assert.equal(h.view().phase, 'ready');
  await drain(h.step(incoming));
  assert.notEqual(h.loop().decision.auto?.targetReason, 'session');
  assert.notEqual(h.loop().discovery, true);
});

test('a failed first reservation cannot enable fast correction', async () => {
  const h = make();
  await start(h);
  const { set } = h.$.state;
  let rejected = false;
  h.$.state.set = async (ref, value, options) => {
    if (!rejected && ref.id === 'main' && options?.ifVersion != null) {
      rejected = true;
      return { isSet: false, version: 100 };
    }
    return set(ref, value, options);
  };
  await drain(h.step(incoming));
  assert.equal(rejected, true);
  assert.notEqual(h.loop()?.discovery, true);
});

test('a session reload keeps actual history and does not renew the early opportunity', async () => {
  const h = await flow();
  const next = make({}, h);
  await next.event('session.start', { cwd: '/fixture' });
  await next.event('turn.start', { turnId: 'third', text: 'Again' });
  await drain(next.step({ ...incoming, turnId: 'third', messageCount: 5 }));
  assert.notEqual(next.loop().discovery, true);
  assert.notEqual(next.loop().decision.auto?.targetReason, 'session');
});

test('Cost prohibits max even on native pass-through with a blocked candidate', async () => {
  const h = make({
    mode: 'cost',
    models: { sonnet: { efforts: ['max'], capability: { max: 3 } } },
    activities: Object.fromEntries(
      ['code', 'plan', 'debug', 'review'].map((a) => [a, { low: { model: 'sonnet', effort: 'max' } }]),
    ),
  });
  h.model(sonnet);
  h.settings({ availableModels: ['sonnet'] });
  await start(h);
  assert.equal(h.view().phase, 'ready');
  const result = await drain(h.step({ ...incoming, model: sonnet, effort: 'max' }));
  assert.equal(h.requests.length, 0);
  assert.match(result.answer, /No eligible model/);
});

test('the startup snapshot marks its provisional prior without prompt text', async () => {
  const h = make();
  await start(h);
  await drain(h.step(incoming));
  const snapshot = h.view().routeSnapshot;
  assert.equal(snapshot.targetReason, 'session');
  assert.ok(snapshot.candidates.find((row) => row.target)?.provisional);
  assert.doesNotMatch(JSON.stringify(snapshot), /One edit|TYPESAFE|solution.go/);
});
