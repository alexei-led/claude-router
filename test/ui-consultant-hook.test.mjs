// The pane and the band callbacks as the real hooks bind them.
import assert from 'node:assert/strict';
import test from 'node:test';
import { lineId } from '../lib/route-line.mjs';
import { byKey, CONFIG, controls, drain, harness, JEV_KEY, step, texts } from './harness.mjs';
import { jevResponse, user } from './helpers.mjs';

const SONNET = 'claude-sonnet-5-5';
const OPUS = 'claude-opus-5-5';
const TURN = 'hard-turn';
const ADVICE = 'Check that the import path clears the cache.';
const COLUMNS = 96;

async function warmConsultant(complete) {
  const h = harness(JEV_KEY);
  h.model(SONNET);
  h.usage({ context: { tokens: 150_000 }, rateLimits: [] });
  h.files.set(
    CONFIG,
    JSON.stringify({
      routingEngine: 'table',
      policy: { upgradeVotes: 1, upgradeBase: 0.5, upgradeSlope: 0, reviewEveryRequests: 0 },
      consultant: { enabled: true, switchWhen: 'never', timeoutSeconds: 7 },
      routes: { micro: { model: 'sonnet', effort: 'low' }, low: { model: 'sonnet', effort: 'high' } },
    }),
  );
  let tier = 'low';
  h.http(async () => ({
    ok: true,
    status: 200,
    headers: {},
    text: JSON.stringify(jevResponse(tier, { [tier]: 1 }, 0, { code: 1 }, 'produce')),
  }));
  h.$.model = { complete };
  await h.event('session.start', { cwd: '/fixture/project', surface: 'terminal', isInteractive: true });
  const messages = [user('Warm-up task')];
  h.messages(async () => messages);
  const reply = (turnId) =>
    drain(
      h.step({ ...step, turnId, model: SONNET, effort: 'low' }, (req) => ({
        usage: {
          model: req.model,
          input_tokens: 100,
          cache_read_input_tokens: 149_900,
          cache_creation_input_tokens: 0,
          output_tokens: 200,
        },
      })),
    );
  await h.event('turn.start', { turnId: 'warm', text: 'Warm-up task' });
  await reply('warm');
  await h.event('turn.complete', { turnId: 'warm', isAborted: false });
  const submit = async () => {
    tier = 'high';
    let received;
    await h.submit({ text: 'Do the hard work', origin: { kind: 'composer' } }, async (event) => {
      received = event;
      messages.push(user(event.text));
      await h.event('turn.start', { turnId: TURN, text: event.text });
    });
    await reply(TURN);
    await h.event('turn.complete', { turnId: TURN, isAborted: false });
    return received;
  };
  return { h, submit };
}

for (const outcome of ['advice', 'skip', 'failure', 'newer prompt']) {
  test(`the waiting row updates and stops ticking after ${outcome}`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 21) });
    const started = Promise.withResolvers();
    const answered = Promise.withResolvers();
    t.after(() => answered.resolve({ isAnswered: false }));
    const { h, submit } = await warmConsultant((_request, { signal }) => {
      signal.addEventListener('abort', () => answered.resolve({ isAnswered: false }), { once: true });
      started.resolve();
      return answered.promise;
    });
    const submitted = submit();
    await Promise.race([started.promise, submitted.then(() => assert.fail('the consultation did not start'))]);
    const band = h.mountComponent(
      'AbovePrompt',
      { bodyColumns: COLUMNS },
      { surface: 'terminal', next: async () => null },
    );
    const elapsed = async () => /hard prompt ·\s*(\d+ s)/.exec(texts(await band()).join(' '))?.[1];
    assert.equal(await elapsed(), '0 s');

    let storeCalls = 0;
    for (const [name, call] of Object.entries(h.$.store)) {
      h.$.store[name] = (...args) => {
        storeCalls++;
        return call(...args);
      };
    }
    for (const seconds of [1, 2]) {
      t.mock.timers.tick(1_000);
      const before = storeCalls;
      await h.advanceClock(1_000);
      assert.equal(storeCalls, before, 'refreshing the band must not touch the store');
      assert.equal(await elapsed(), `${seconds} s`);
    }

    if (outcome === 'skip') await byKey(await band(), 'consultant-skip').props.onPress();
    else if (outcome === 'newer prompt') await h.submit({ text: 'A different prompt', origin: { kind: 'composer' } });
    else if (outcome === 'failure') answered.resolve({ isAnswered: false, reason: 'api-error' });
    else answered.resolve({ isAnswered: true, text: ADVICE, usage: { input_tokens: 2_000, output_tokens: 6_600 } });

    const received = await submitted;
    assert.equal(h.requests.at(-1).model, outcome === 'advice' ? SONNET : OPUS);
    if (outcome === 'advice') assert.ok(received.context.at(-1).includes(ADVICE));
    else assert.deepEqual(received.context ?? [], []);
    if (outcome === 'skip' || outcome === 'newer prompt')
      assert.ok(texts(await h.render()).some((line) => line.includes('skipped by you')));
    assert.equal(await elapsed(), undefined);
    t.mock.timers.tick(2_000);
    assert.equal(await h.advanceClock(2_000), 0);
  });
}

test('a completed Table consultation opens the same advice in Now and on the placed route line', async () => {
  const { h, submit } = await warmConsultant(async () => ({
    isAnswered: true,
    text: ADVICE,
    usage: { input_tokens: 2_000, output_tokens: 6_600 },
  }));
  await submit();
  const placed = h.mountComponent(
    'Placed',
    { plugin: h.$.plugin.name, id: lineId(TURN) },
    { surface: 'desktop', viewport: { columns: COLUMNS } },
  );
  const now = await h.render();
  const advice = controls(now).find(({ key }) => key?.startsWith('consultant-advice:'));
  assert.ok(advice);
  const { key } = advice;
  assert.notEqual(key, `consultant-advice:${TURN}`);
  assert.ok(!texts(now).includes(ADVICE));
  await byKey(await placed(), key).props.onPress();
  assert.ok(texts(await placed()).includes(ADVICE));
  const open = await h.render();
  assert.ok(texts(open).includes(ADVICE));
  await byKey(open, key).props.onPress();
  assert.ok(!texts(await placed()).includes(ADVICE));
});
