import assert from 'node:assert/strict';
import test from 'node:test';
import { isSelfRouted, loadConfig } from '../lib/config.mjs';
import { answering, band, CONFIG, drain, harness, JEV_KEY, step, switchModel } from './harness.mjs';
import { jevResponse } from './helpers.mjs';
import { eachRow } from './table.mjs';

const OWN = 'gateway-auto';
const HARD = jevResponse('high', { micro: 0, low: 0, medium: 0.1, high: 0.9, uncertain: 0 });
const router = (command, args) =>
  command.event('command.run', { command: 'router', origin: { kind: 'composer' }, args });

// A session launched on `model`, with `saved` as the mode a resume finds.
async function started({ model = OWN, saved, file = {} } = {}) {
  const h = harness(JEV_KEY);
  h.model(model);
  if (saved) h.preferences.set('mode:s1', saved);
  h.files.set(CONFIG, JSON.stringify({ selfRouted: [OWN, `${OWN}-*`], ...file }));
  answering(h, HARD, HARD, HARD);
  await h.event('session.start', { cwd: '/fixture' });
  return h;
}

async function turn(h, model, turnId = 't1') {
  await h.event('turn.start', { turnId, text: 'Redesign the storage engine.' });
  await drain(h.step({ ...step, turnId, model }));
  return h.requests.at(-1);
}

test('a selfRouted name matches exactly, by prefix before *, and with [1m]', () =>
  eachRow(
    [
      ['gateway-auto', true],
      ['gateway-auto[1m]', true],
      ['gateway-auto-quality', true],
      ['claude-sonnet-5-6', true],
      ['gateway-autos', false],
      ['claude-opus-5-6', false],
    ],
    ([id]) => id,
    ([id, expected]) =>
      assert.equal(isSelfRouted(['gateway-auto', 'gateway-auto-*', 'claude-sonnet-5-6[1m]'], id), expected),
  ));

test('selfRouted refuses a bare *, a * inside a name, and a models entry it names', () =>
  eachRow(
    [
      [{ selfRouted: 'gateway-auto' }, /selfRouted must list/],
      [{ selfRouted: ['*'] }, /selfRouted must list/],
      [{ selfRouted: ['gate*way'] }, /selfRouted must list/],
      [{ selfRouted: ['claude-opus-*'] }, /models\.opus\.id is listed in selfRouted/],
    ],
    ([userFile]) => JSON.stringify(userFile),
    ([userFile, error]) => assert.throws(() => loadConfig({ userFile }), error),
  ));

test('a self-routed model goes out as Claude Code built it, even when a resume saved routing on', async () => {
  await eachRow(
    ['table', 'auto'].map((engine) => [engine]),
    ([engine]) => engine,
    async ([engine]) => {
      const h = await started({ saved: 'auto', file: { routingEngine: engine } });
      const sent = await turn(h, OWN);
      assert.deepEqual([sent.model, sent.effort], [OWN, step.effort]);
      assert.equal(h.preferences.get('mode:s1'), 'auto', 'the saved choice stands');
      const { line, controls } = await band(h);
      assert.match(line, /routing off · model routes itself/);
      assert.ok(!controls.some((control) => control.key === 'band-auto'));
    },
  );
});

test('/router on is refused while a self-routed model is selected', async () => {
  const h = await started();
  assert.match((await router(h, 'on')).text, /routes itself/);
  assert.equal((await turn(h, OWN)).model, OWN);
});

test('leaving a self-routed model lets routing run again after /router on', async () => {
  const h = await started();
  await turn(h, OWN);
  await switchModel(h, 'claude-haiku-5-5');
  await router(h, 'on');
  assert.equal((await turn(h, 'claude-haiku-5-5', 't2')).model, 'claude-opus-5-6');
});

test('/router pin and /router effort name the self-routed model, not /router on', async () => {
  const h = await started();
  await eachRow(
    [['pin high'], ['effort up']],
    ([args]) => args,
    async ([args]) => assert.match((await router(h, args)).text, /routes itself/),
  );
});

test('a turn on a self-routed model after /clear leaves nothing saved as Manual', async () => {
  const h = await started({ model: 'claude-haiku-5-5' });
  await h.event('session.end', { reason: 'clear' });
  h.clear();
  h.model(OWN);
  await turn(h, OWN);
  h.model('claude-haiku-5-5');
  assert.equal((await turn(h, 'claude-haiku-5-5', 't2')).model, 'claude-opus-5-6');
  assert.equal(h.preferences.get('mode:s2'), 'auto');
});

test('a switch nobody chose, away from a self-routed launch, follows the start rule', async () => {
  const h = await started();
  await turn(h, OWN);
  h.model('claude-haiku-5-5');
  assert.equal((await turn(h, 'claude-haiku-5-5', 't2')).model, 'claude-opus-5-6');
});

test('a subagent keeps a self-routed model, whether the session or Claude Code gives it', async () => {
  const spawn = {
    tool_use_id: 'toolu_1',
    prompt: 'Find where the cache key is built.',
    description: 'Locate cache key',
    subagentType: 'general-purpose',
    provider: { plugin: 'engine', tier: 'core' },
    parentModel: 'claude-opus-5-6',
    permissionMode: 'default',
    background: false,
    fork: false,
  };
  await eachRow(
    [
      ['session on it', { model: OWN, saved: 'auto' }, {}, { parentModel: OWN }],
      [
        'family alias mapped to it',
        { model: 'claude-opus-5-6' },
        { CLAUDE_CODE_SUBAGENT_MODEL: 'haiku', ANTHROPIC_DEFAULT_HAIKU_MODEL: OWN },
        {},
      ],
      ['CLAUDE_CODE_SUBAGENT_MODEL', { model: 'claude-opus-5-6' }, { CLAUDE_CODE_SUBAGENT_MODEL: OWN }, {}],
    ],
    ([name]) => name,
    async ([, session, env, extra]) => {
      const h = await started(session);
      for (const [key, value] of Object.entries(env)) h.env.set(key, value);
      const input = { ...spawn, ...extra };
      const { sent } = await h.spawn(input);
      assert.deepEqual(sent, input);
    },
  );
});
