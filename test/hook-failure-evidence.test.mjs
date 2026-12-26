import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractFacts } from '../lib/facts.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, texts } from './harness.mjs';
import { jevResponse, user } from './helpers.mjs';
import { eachRow } from './table.mjs';

const sonnet = 'claude-sonnet-5-6';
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

test('Table holds at high when escalation is exhausted and can move down after the hold expires', async () => {
  const h = harness(JEV_KEY);
  const opus = 'claude-opus-5-6';
  const worker = { model: 'opus', effort: 'xhigh' };
  h.model(opus);
  h.settings({ availableModels: ['opus', 'haiku'] });
  h.files.set(
    CONFIG,
    JSON.stringify({
      routingEngine: 'table',
      activityRouting: 'off',
      baselineTier: 'high',
      routes: { medium: worker, high: worker },
      policy: { reviewEveryRequests: 0 },
    }),
  );
  answering(h, jevResponse('high', { high: 1 }), jevResponse('low', { low: 1 }, 0));
  const messages = [];
  h.messages(async () => structuredClone(messages));
  await h.event('session.start', { cwd: '/fixture' });
  const turn = async (turnId) => {
    messages.push(user(turnId));
    await h.event('turn.start', { turnId, text: turnId });
    await drain(h.step({ turnId, index: 0, model: opus, effort: 'xhigh', messageCount: messages.length }));
    await h.event('turn.complete', { turnId });
    return h.requests.at(-1).model;
  };

  assert.equal(await turn('start'), opus);
  assert.equal(h.loop().decision.tier, 'high');
  assert.equal(await turn('first low vote'), opus);
  const command = { command: 'npm test' };
  const failure = 'Exit code 1\nerror: test_login failed';
  record(messages, 'Bash', command, failure);
  record(messages, 'Edit', edit, 'Edited', false);
  record(messages, 'Bash', command, failure);
  assert.equal(await turn('second low vote with a fresh repeated failure'), opus);
  const listing = await h.event('command.run', { command: 'router', args: 'decisions' });
  assert.match(listing.text, /\(escalation-exhausted\)/);
  assert.ok(texts(await h.render()).includes('= no stronger route'));
  assert.equal(await turn('first held turn'), opus);
  assert.ok(texts(await h.render()).includes('= staying: no stronger route'));
  assert.equal(await turn('second held turn'), opus);
  assert.equal(await turn('first low vote after hold'), opus);
  assert.equal(await turn('second low vote after hold'), 'claude-haiku-5-5');
});

test('a tool result counts toward escalation only when it failed', () =>
  eachRow(
    [
      ['Don’t Ask refusal', 'Bash', dontAsk, false],
      ['Bash approval prompt', 'Bash', 'This command requires approval', false],
      [
        'PreToolUse hook rejection',
        'Bash',
        '<tool_use_error>PreToolUse:Bash hook error: Fixture</tool_use_error>',
        false,
      ],
      [
        'PostToolUse hook error',
        'Bash',
        '<tool_use_error>PostToolUse:Bash hook error: Fixture</tool_use_error>',
        false,
      ],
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
    ],
    ([label, , , counts]) => `${label}: counts toward escalation = ${counts}`,
    ([, tool, output, counts, isError]) => {
      const messages = [];
      const input = tool === 'Edit' ? edit : { command: 'npm test' };
      record(messages, tool, input, output, isError);
      record(messages, 'Edit', edit, 'Edited', false);
      record(messages, tool, input, output, isError);
      const { failure } = extractFacts({ messages }, {}, { recentTurns: 4, maxTextChars: 1200 });
      assert.equal(failure !== null, counts);
    },
  ));
