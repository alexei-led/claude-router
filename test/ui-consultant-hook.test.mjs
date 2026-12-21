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

test('pressing Skip aborts only the consultant and the original route runs', async () => {
  const started = Promise.withResolvers();
  const { h, submit } = await warmConsultant((_request, { signal }) => {
    started.resolve();
    return new Promise((resolve) =>
      signal.addEventListener('abort', () => resolve({ isAnswered: false }), { once: true }),
    );
  });
  const submitted = submit();
  await Promise.race([started.promise, submitted.then(() => assert.fail('the consultation did not start'))]);
  const band = await h.component(
    'AbovePrompt',
    { bodyColumns: COLUMNS },
    { surface: 'terminal', next: async () => null },
  );
  await byKey(band, 'consultant-skip').props.onPress();
  const received = await submitted;
  assert.deepEqual(received.context ?? [], []);
  assert.equal(h.requests.at(-1).model, OPUS);
  const now = await h.render();
  assert.ok(texts(now).some((text) => text.includes('skipped by you')));
});

test('a completed Table consultation opens the same advice in Now and on the placed route line', async () => {
  const { h, submit } = await warmConsultant(async () => ({
    isAnswered: true,
    text: ADVICE,
    usage: { input_tokens: 2_000, output_tokens: 6_600 },
  }));
  await submit();
  const placed = () =>
    h.component(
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
