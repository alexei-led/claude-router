import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { answering, CONFIG, drain, harness, JEV_KEY, step } from './harness.mjs';
import { assistant, jevResponse, user } from './helpers.mjs';
import { eachRow } from './table.mjs';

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
