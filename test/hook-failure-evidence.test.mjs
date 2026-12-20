import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractFacts } from '../lib/facts.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY } from './harness.mjs';
import { jevResponse, user } from './helpers.mjs';

const sonnet = 'claude-sonnet-5-5';
const dontAsk =
  "Permission to use Bash has been denied because Claude Code is running in don't ask mode. IMPORTANT: You *may* attempt a different approved action.";
const edit = { file_path: '/fixture/source.mjs' };

function record(messages, name, input, content, isError = true) {
  const id = `fixture-${messages.length}`;
  messages.push(
    { role: 'assistant', content: [{ type: 'tool_use', name, input, id }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] },
  );
}

test('Auto stays on Sonnet after two Don’t Ask refusals with an edit between', async () => {
  const h = harness(JEV_KEY);
  h.model(sonnet);
  h.settings({ availableModels: ['sonnet', 'opus'] });
  const worker = { model: 'sonnet', effort: 'high' };
  h.files.set(
    CONFIG,
    JSON.stringify({
      routingEngine: 'auto',
      baselineTier: 'medium',
      activityRouting: 'off',
      routes: { micro: worker, low: worker, medium: worker, high: { model: 'opus', effort: 'xhigh' } },
      models: {
        sonnet: { efforts: ['high'], capability: { high: 2 } },
        opus: { efforts: ['xhigh'], capability: { xhigh: 3 } },
      },
      policy: { reviewEveryRequests: 0 },
    }),
  );
  answering(h, jevResponse('medium', { medium: 1 }));
  const messages = [];
  h.messages(async () => structuredClone(messages));
  await h.event('session.start', { cwd: '/fixture' });
  const step = async (turnId, index) => {
    await drain(h.step({ turnId, index, model: sonnet, effort: 'high', messageCount: messages.length }));
    return h.requests.at(-1).model;
  };
  const start = async (turnId) => {
    const text = 'Continue fixing the fixture.';
    messages.push(user(text));
    await h.event('turn.start', { turnId, text });
    return step(turnId, 0);
  };
  assert.equal(await start('t1'), sonnet);
  record(messages, 'Bash', { command: 'npm test' }, dontAsk);
  await step('t1', 1);
  record(messages, 'Edit', edit, 'Edited', false);
  await step('t1', 2);
  record(messages, 'Bash', { command: 'npm run lint' }, dontAsk);
  await h.event('turn.complete', { turnId: 't1' });
  assert.equal(await start('t2'), sonnet);
});

for (const [label, tool, output, counts, isError] of [
  ['Don’t Ask refusal', 'Bash', dontAsk, false],
  ['Bash approval prompt', 'Bash', 'This command requires approval', false],
  ['PreToolUse hook rejection', 'Bash', '<tool_use_error>PreToolUse:Bash hook error: Fixture</tool_use_error>', false],
  ['PostToolUse hook error', 'Bash', '<tool_use_error>PostToolUse:Bash hook error: Fixture</tool_use_error>', false],
  ['stopped command', 'Bash', '[Request interrupted by user for tool use]', false],
  ['unread file', 'Edit', 'File has not been read yet. Read it first before writing to it.', false],
  ['stale file', 'Edit', 'File has been modified since read, either by the user or by a linter.', false],
  ['missing replacement text', 'Edit', 'String to replace not found in file', false],
  ['exit code after another line', 'Bash', 'Fixture error\nExit code 1', false],
  ['whitespace before the exit code', 'Bash', ' Exit code 1', false],
  ['nonzero exit', 'Bash', 'Exit code 1', true],
  ['command output quoting a refusal', 'Bash', `Exit code 1\n${dontAsk}`, true],
  ['timeout', 'Bash', 'Exit code 143\nCommand timed out after 500ms', true],
  ['killed command', 'Bash', 'Exit code 143\nFixture started', true],
  ['PowerShell exit', 'PowerShell', 'Exit code 1', true],
  ['exit-prefixed error from any tool', 'Read', 'Exit code 1', true],
  ['successful tool result that prints an exit code', 'Bash', 'Exit code 1', false, false],
]) {
  test(`${label}: counts toward escalation = ${counts}`, () => {
    const messages = [];
    const input = tool === 'Edit' ? edit : { command: 'npm test' };
    record(messages, tool, input, output, isError);
    record(messages, 'Edit', edit, 'Edited', false);
    record(messages, tool, input, output, isError);
    const { failure } = extractFacts({ messages }, {}, { recentTurns: 4, maxTextChars: 1200 });
    assert.equal(failure !== null, counts);
  });
}
