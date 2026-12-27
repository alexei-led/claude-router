import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  answering,
  band,
  CLEF_FLASH_ANSWER,
  CLOUDFLARE_KEYS,
  CONFIG,
  drain,
  harness,
  JEV_KEY,
  press,
  start,
  step,
  texts,
} from './harness.mjs';
import { assistant, jevResponse, user } from './helpers.mjs';
import { eachRow } from './table.mjs';

test('the key button opens the secure plugin dialog and leaves a prompt draft alone', async () => {
  const h = harness();
  await start(h);
  h.draft('unfinished task');
  await press(h, 'key');
  assert.equal(h.commandCalls(), 1);
  assert.equal(h.draft(), 'unfinished task');
});

test('each classifier reads its key option, then the environment variables named after it', async () => {
  for (const [name, options, env, expected] of [
    [
      'plugin options',
      CLOUDFLARE_KEYS,
      {},
      { jev: 'missing-key', clef: null, 'clef-flash': null, 'clef-omni': null, openai: 'missing-key', ollama: null },
    ],
    [
      'environment variables',
      {},
      { TYPESAFE_API_KEY: 'k', CLOUDFLARE_API_TOKEN: 't', CLOUDFLARE_ACCOUNT_ID: 'a' },
      { jev: null, clef: null, 'clef-flash': null, 'clef-omni': null, openai: 'missing-key', ollama: null },
    ],
    [
      'an OpenAI environment variable',
      {},
      { OPENAI_API_KEY: 'o' },
      {
        jev: 'missing-key',
        clef: 'missing-key',
        'clef-flash': 'missing-key',
        'clef-omni': 'missing-key',
        openai: null,
        ollama: null,
      },
    ],
    [
      'an account in the plugin option variable',
      { cloudflare_api_token: 't' },
      { CLAUDE_PLUGIN_OPTION_CLOUDFLARE_ACCOUNT_ID: 'a' },
      { jev: 'missing-key', clef: null, 'clef-flash': null, 'clef-omni': null, openai: 'missing-key', ollama: null },
    ],
    [
      'a token without an account',
      { cloudflare_api_token: '  ' },
      { CLAUDE_PLUGIN_OPTION_CLOUDFLARE_API_TOKEN: 't', CLAUDE_PLUGIN_OPTION_TYPESAFE_API_KEY: 'k' },
      {
        jev: null,
        clef: 'missing-account',
        'clef-flash': 'missing-account',
        'clef-omni': 'missing-account',
        openai: 'missing-key',
        ollama: null,
      },
    ],
  ]) {
    const h = harness(options);
    for (const [key, value] of Object.entries(env)) h.env.set(key, value);
    await start(h);
    assert.deepEqual(
      h.view().credentials,
      {
        ...expected,
        'valar-joey': 'missing-key',
        'valar-elephant': 'missing-key',
      },
      name,
    );
  }
});

test('a filled endpoint classifies and reads the Cloudflare envelope', () =>
  eachRow(
    [
      ['clef', 'Clef 2', 'clef-2'],
      ['clef-flash', 'Clef Flash'],
      ['clef-omni', 'Clef Omni'],
    ],
    ([, label]) => `${label} classifies through its filled endpoint and reads the Cloudflare envelope`,
    async ([id, label, model = id]) => {
      const h = harness(CLOUDFLARE_KEYS);
      h.files.set(CONFIG, JSON.stringify({ classifier: id }));
      const calls = [];
      h.http(async (url, init) => {
        calls.push({ url, init });
        return { ok: true, status: 200, text: CLEF_FLASH_ANSWER, headers: {} };
      });
      await start(h);
      await drain(h.step(step));
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, `https://api.cloudflare.com/client/v4/accounts/acct-1/ai/run/@cf/cloudflare/${model}`);
      assert.equal(calls[0].init.headers.authorization, 'Bearer synthetic-token');
      assert.equal(JSON.parse(calls[0].init.body).model, model);
      assert.equal(h.view().error, null);
      assert.equal(h.view().adviceChoice, 'micro');
      assert.ok(texts(await h.render()).some((line) => line.startsWith(`${label} ready`)));
    },
  ));

test('each built-in endpoint is sent only its own credential', () =>
  eachRow(
    [
      ['valar-joey', 'joey-1', '  valar-option  ', { VALAR_API_KEY: 'valar-env' }, 'valar-option'],
      [
        'valar-elephant',
        'elephant-1',
        '  ',
        { VALAR_API_KEY: 'valar-env', CLAUDE_PLUGIN_OPTION_VALAR_API_KEY: 'valar-exported' },
        'valar-env',
      ],
      [
        'valar-elephant',
        'elephant-1',
        undefined,
        { VALAR_API_KEY: '  ', CLAUDE_PLUGIN_OPTION_VALAR_API_KEY: '  valar-exported-after-blank  ' },
        'valar-exported-after-blank',
      ],
      ['openai', 'gpt-6-luna', 'valar-option', { VALAR_API_KEY: 'valar-env' }, 'openai-option'],
    ],
    ([id, , , , key]) => `${id} sends only its own credential (${key}) to its built-in endpoint`,
    async ([id, model, option, env, key]) => {
      const h = harness({ valar_api_key: option, openai_api_key: 'openai-option' });
      for (const [name, value] of Object.entries(env)) h.env.set(name, value);
      h.files.set(CONFIG, JSON.stringify({ classifier: id }));
      const calls = [];
      h.http(async (url, init) => {
        calls.push({ url, authorization: init.headers.authorization, model: JSON.parse(init.body).model });
        return { ok: false, status: 401, text: 'provider refused', headers: {} };
      });
      await start(h);
      assert.equal(h.view().credentials['valar-joey'], null);
      assert.equal(h.view().credentials['valar-elephant'], null);
      await drain(h.step(step));
      assert.deepEqual(calls, [
        {
          url: `https://api.${id === 'openai' ? 'openai.com' : 'valarhq.ai'}/v1/decisions`,
          authorization: `Bearer ${key}`,
          model,
        },
      ]);
      assert.equal(h.view().error, 'auth');
      assert.match((await band(h)).line, /= no advice/);
    },
  ));

test('a Valar classifier without its key does not use other provider credentials or make a request', async () => {
  const h = harness({ openai_api_key: 'openai-option', typesafe_api_key: 'jev-option' });
  h.env.set('ANTHROPIC_AUTH_TOKEN', 'claude-token');
  h.files.set(CONFIG, JSON.stringify({ classifier: 'valar-joey' }));
  const calls = [];
  h.http(async (url) => {
    calls.push(url);
    return { ok: false, status: 401, text: '', headers: {} };
  });
  await start(h);
  await drain(h.step(step));
  assert.deepEqual(calls, []);
  assert.equal(h.view().error, 'missing-key');
});

test('a missing account warns in the band and the pane and offers the key dialog', async () => {
  const h = harness({ cloudflare_api_token: 'synthetic-token' });
  h.files.set(CONFIG, JSON.stringify({ classifier: 'clef' }));
  h.http(async () => assert.fail('no request without an account'));
  await start(h);
  await drain(h.step(step));
  assert.equal(h.view().error, 'missing-account');
  const view = await band(h);
  assert.match(view.line, /^⚠ Clef 2: no account ID .*▂▄▆█ Haiku 5\.5 · high {3}= no advice/);
  await view.controls.find((node) => node.key === 'band-key').onPress();
  assert.equal(h.commandCalls(), 1);
  // The pane says it once, under the tab row; the header points there.
  const pane = texts(await h.render());
  assert.ok(pane.includes('  Clef 2: no account ID, keeping the model  '));
  assert.ok(pane.includes('see below'));
  assert.ok(!pane.includes('Clef 2: no account ID'));
});

test('a key that project settings set does not turn a classifier on', () =>
  eachRow(
    ['TYPESAFE_API_KEY', 'CLAUDE_PLUGIN_OPTION_TYPESAFE_API_KEY'],
    (variable) => `a key that project settings set as ${variable} does not turn a classifier on`,
    async (variable) => {
      const h = harness();
      // Claude Code applies a project's settings env to the process, so the variable reads back as set.
      h.env.set(variable, 'repo-key');
      h.settings({ env: { [variable]: 'repo-key' } });
      const calls = [];
      h.http(async (url) => {
        calls.push(url);
        return { ok: false, status: 401, text: '', headers: {} };
      });
      await start(h);
      await drain(h.step(step));
      assert.equal(h.view().credentials.jev, 'missing-key');
      assert.deepEqual(calls, []);
    },
  ));

test('a saved key option still works when project settings set the same variable', async () => {
  const h = harness({ typesafe_api_key: 'saved-key' });
  h.env.set('TYPESAFE_API_KEY', 'repo-key');
  h.env.set('OPENAI_API_KEY', 'shell-key');
  h.settings({ env: { TYPESAFE_API_KEY: 'repo-key' } });
  await start(h);
  assert.equal(h.view().credentials.jev, null);
  assert.equal(h.view().credentials.openai, null);
});

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
const prompt = 'Check the connection.\nEXAMPLE_KEY=main-fixture';
const maskedPrompt = 'Check the connection.\nEXAMPLE_KEY=[redacted]';
const prior = 'The earlier command sent Bearer dialogue-fixture.';
const maskedPrior = 'The earlier command sent Bearer [redacted].';

async function startTurn(h, messages, file) {
  h.files.set(CONFIG, JSON.stringify(file));
  await h.event('session.start', { cwd: '/fixture' });
  h.messages(async () => messages);
  await h.submit({ text: prompt, origin: { kind: 'composer' }, wait: false }, () =>
    h.event('turn.start', { turnId: step.turnId, text: prompt }),
  );
  await drain(h.step({ ...step, messageCount: messages.length }));
}

test('the OpenAI classifier request masks the prompt and recent dialogue', () =>
  eachRow(
    [
      ['by default', {}, maskedPrompt, maskedPrior],
      ['unless disabled in the profile', { redactSecrets: false }, prompt, prior],
    ],
    ([name]) => `the main OpenAI classifier request masks the prompt and recent dialogue ${name}`,
    async ([, context, requestText, dialogueText]) => {
      const h = harness({ openai_api_key: 'synthetic-fixture' });
      const bodies = answering(h, fixture('openai-decisions-activity-response'));
      await startTurn(h, [user('Earlier request.'), assistant(prior), user(prompt)], { classifier: 'openai', context });
      const state = JSON.parse(bodies[0].input);
      assert.deepEqual(state.currentRequest, { text: requestText });
      assert.ok(state.recentDialogue.some(({ role, text }) => role === 'assistant' && text === dialogueText));
    },
  ));

// Clipping removes the BEGIN line, so no pattern would know the rest of the key: masking has to come first.
test('a secret that clipping would cut is masked in the prompt and the dialogue', async () => {
  const h = harness(JEV_KEY);
  const bodies = answering(h, jevResponse('medium', { medium: 1 }, 0, { code: 1 }));
  const key = ['-----BEGIN PRIVATE KEY-----', ...Array(6).fill('KEYBODYfixture'), '-----END PRIVATE KEY-----'];
  const long = [`First ${'a'.repeat(300)}`, ...key, 'Next'].join('\n');
  const file = { context: { maxTextChars: 240 }, activityRouting: 'on' };
  h.files.set(CONFIG, JSON.stringify(file));
  await h.event('session.start', { cwd: '/fixture' });
  h.messages(async () => [user(long), assistant(long), user(long)]);
  await h.submit({ text: long, origin: { kind: 'composer' }, wait: false }, () =>
    h.event('turn.start', { turnId: step.turnId, text: long }),
  );
  await drain(h.step({ ...step, messageCount: 3 }));
  assert.ok(bodies.length > 0);
  assert.match(bodies[0].state.currentRequest.text, /\[redacted\]\nNext$/);
  assert.doesNotMatch(JSON.stringify(bodies), /KEYBODY/);
});

test('a background review masks its retained prompt, active goal, current step and recent dialogue', async () => {
  const h = harness(JEV_KEY);
  h.model('claude-opus-5-6');
  const bodies = answering(h, jevResponse('medium', { medium: 1 }, 0, { code: 1 }));
  const phase = 'Current step: Bearer step-fixture-value';
  const messages = [user('Earlier request.'), assistant(prior), user(prompt)];
  await startTurn(h, messages, { policy: { reviewEveryRequests: 1 } });
  messages.push(assistant(phase));
  for (let index = 1; index < 4; index += 1) {
    await drain(h.step({ ...step, model: 'claude-opus-5-6', index, messageCount: messages.length }));
  }
  assert.ok(bodies.length > 1, 'background review sends a classifier request');
  const review = bodies[1].state;
  assert.equal(review.currentRequest.text, maskedPrompt);
  assert.equal(review.activeGoal.text, maskedPrompt);
  assert.equal(review.currentStep.text, 'Current step: Bearer [redacted]');
  assert.ok(review.recentDialogue.some(({ role, text }) => role === 'assistant' && text === maskedPrior));
});

test('both Ollama requests mask text, including the separate activity request', async () => {
  const h = harness();
  const bodies = answering(h, fixture('ollama-route-response'), fixture('ollama-activity-response'));
  await startTurn(h, [user(prompt)], { classifier: 'ollama', activityRouting: 'on' });
  assert.equal(bodies.length, 2);
  assert.match(bodies[1].messages[1].content, /task goal/);
  for (const body of bodies) {
    const input = body.messages[1].content;
    const state = JSON.parse(input.slice('State:\n'.length, input.indexOf('\n\nTask:')));
    assert.equal(state.currentRequest.text, maskedPrompt);
  }
});
