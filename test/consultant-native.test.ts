import { expect, mock, test } from 'claude-code/testing';
import { MIN_CLAUDE_CODE } from '../lib/config.mjs';
import { jevResponse, user } from './helpers.mjs';

test('the floor Mod attaches tool-less advice to the matching PostToolBatch occurrence', async ($, on) => {
  mock.store(on);
  mock.env(on, { HOME: '/fixture', CLAUDE_CONFIG_DIR: '/fixture/team', TYPESAFE_API_KEY: 'synthetic-key' });
  const state = new Map<string, { value: unknown; version: number }>();
  on('state.get', (_$, e) => ({ value: state.get(`${e.key}:${e.id ?? ''}`) ?? { value: undefined, version: 0 } }));
  on('state.set', (_$, e) => {
    const key = `${e.key}:${e.id ?? ''}`;
    const previous = state.get(key)?.version ?? 0;
    if (e.ifVersion !== undefined && e.ifVersion !== previous) return { value: { isSet: false, version: previous } };
    state.set(key, { value: e.value, version: previous + 1 });
    return { value: { isSet: true, version: previous + 1 } };
  });
  const config = {
    consultant: { enabled: true, when: ['failure'] },
    routes: { low: { model: 'sonnet', effort: 'high' } },
    policy: { reviewEveryRequests: 0 },
  };
  on('fs.exists', (_$, e) => ({ value: e.path === '/fixture/team/router.json' }));
  on('fs.stat', () => ({ value: { kind: 'file', size: 0, mtimeMs: 0, isLink: false } }));
  on('fs.read', () => ({ value: JSON.stringify(config) }));
  on('command.register', () => ({ value: { command: 'router' } }));
  const sonnet = 'claude-sonnet-5-6';
  const opus = 'claude-opus-5-6';
  on('session.id', () => ({ value: 'native-consult' }));
  on('session.model', () => ({ value: sonnet }));
  on('session.cwd', () => ({ value: '/fixture/project' }));
  on('session.version', () => ({ value: { version: MIN_CLAUDE_CODE } }));
  const messages: unknown[] = [user('Fix the synthetic failure.')];
  on('session.messages', () => ({ value: messages }));
  on('session.usage', () => ({ value: { context: { tokens: 150_000 }, rateLimits: [] } }));
  on('settings.read', () => ({ value: {} }));
  on('ui.log', () => ({ value: undefined }));
  on('ui.toast', () => ({ value: undefined }));
  on('http.fetch', () => ({
    value: { ok: true, status: 200, headers: {}, text: JSON.stringify(jevResponse('low', { low: 1 })) },
  }));
  on('session.start', (_$, e) => ({ cwd: e.cwd }));
  on('turn.start', (_$, e) => ({ turnId: e.turnId }));
  on('classic.PostToolBatch', () => ({ additionalContext: ['Other hook context.'] }));
  const command = 'npm test';
  const diagnostic = 'Exit code 1\nFixture red.';
  const second = 'toolu_native_second';
  const sent: string[] = [];
  on('turn.step', async function* (_$, e) {
    sent.push(e.model);
    if (e.index === 0) yield { kind: 'tool', id: second, name: 'Bash', input: { command }, index: 0 } as const;
    return {
      turnId: e.turnId,
      index: e.index,
      answer: 'ok',
      toolUses: [],
      stopReason: e.index === 0 ? 'tool_use' : 'end_turn',
      usage: {
        model: e.model,
        input_tokens: 100,
        cache_read_input_tokens: 149_900,
        cache_creation_input_tokens: 0,
        output_tokens: 200,
      },
    };
  });
  const completions: { model: string; prompt: string }[] = [];
  on('model.complete', (_$, e) => {
    completions.push({ model: e.model, prompt: e.prompt });
    return {
      value: {
        isAnswered: true as const,
        text: 'Check the fixture.',
        usage: { input_tokens: 2000, output_tokens: 6600, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      },
    };
  });
  const request = async (index: number) => {
    const stream = $.turn.step({ turnId: 'native-turn', index, model: sonnet, effort: 'high', messageCount: 1 });
    let next = await stream.next();
    while (!next.done) next = await stream.next();
  };
  await $.session.start({ cwd: '/fixture/project', surface: null, isInteractive: false });
  await $.turn.start({ turnId: 'native-turn', text: 'Fix the synthetic failure.' });
  await request(0);
  const tool = (id: string, name: string, input: object) => ({
    role: 'assistant',
    content: [{ type: 'tool_use', id, name, input }],
  });
  const result = (id: string, content: string, is_error: boolean) => ({
    role: 'user',
    content: [{ type: 'tool_result', tool_use_id: id, content, is_error }],
  });
  messages.push(
    tool('toolu_native_first', 'Bash', { command }),
    result('toolu_native_first', diagnostic, true),
    tool('toolu_native_edit', 'Edit', { file_path: '/fixture/project/test.mjs' }),
    result('toolu_native_edit', 'done', false),
    tool(second, 'Bash', { command }),
    result(second, diagnostic, true),
  );
  const below = await $.classic.PostToolBatch({
    session_id: 'native-consult',
    tool_calls: [{ tool_use_id: second, tool_name: 'Bash', tool_response: diagnostic, tool_input: { command } }],
  });
  expect(completions.length).toBe(1);
  expect(completions[0]?.model).toBe(opus);
  expect(completions[0]?.prompt).toContain('Fixture red.');
  expect(below.additionalContext?.[0]).toBe('Other hook context.');
  expect(below.additionalContext?.[1]).toContain('Check the fixture.');
  await request(1);
  expect(sent).toEqual([sonnet, sonnet]);
});
