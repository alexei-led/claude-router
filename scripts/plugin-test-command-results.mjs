// This contract needs a real client: plugin test's mocked tool results cannot detect host format changes.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const commands = ['sh failed.sh', 'sh timed-out.sh', 'sh refused.sh'];
const ids = commands.map((_, i) => `toolu_command_fixture_${i}`);
const results = new Map();
const unexpected = [];
const server = createServer(async (req, res) => {
  const path = req.url.split('?')[0];
  if (path === '/v1/messages/count_tokens') {
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":100}');
    return;
  }
  if (req.method !== 'POST' || path !== '/v1/messages') {
    unexpected.push(`${req.method} ${req.url}`);
    res.writeHead(403).end();
    return;
  }

  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString());
  for (const { content } of body.messages) {
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (block.type === 'tool_result' && ids.includes(block.tool_use_id)) results.set(block.tool_use_id, block);
    }
  }
  const i = ids.findIndex((id) => !results.has(id));
  const usesTool = i !== -1;
  const usage = { input_tokens: 100, output_tokens: 1 };
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  send('message_start', {
    message: { id: `msg_fixture_${i}`, type: 'message', role: 'assistant', model: body.model, content: [], usage },
  });
  send('content_block_start', {
    index: 0,
    content_block: usesTool ? { type: 'tool_use', id: ids[i], name: 'Bash', input: {} } : { type: 'text', text: '' },
  });
  send('content_block_delta', {
    index: 0,
    delta: usesTool
      ? {
          type: 'input_json_delta',
          partial_json: JSON.stringify({ command: commands[i], description: 'Local command fixture', timeout: 500 }),
        }
      : { type: 'text_delta', text: 'Done' },
  });
  send('content_block_stop', { index: 0 });
  send('message_delta', { delta: { stop_reason: usesTool ? 'tool_use' : 'end_turn', stop_sequence: null }, usage });
  send('message_stop', {});
  res.end();
});
server.on('connect', (req, socket) => {
  unexpected.push(`CONNECT ${req.url}`);
  socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
});

const cwd = await mkdtemp(join(tmpdir(), 'router-command-results-'));
try {
  const home = join(cwd, 'home');
  const config = join(home, '.claude');
  await mkdir(config, { recursive: true });
  await writeFile(join(config, 'settings.json'), '{"disableDeepLinkRegistration":"disable"}');
  await writeFile(join(cwd, 'failed.sh'), 'printf "Fixture failed\\n" >&2\nexit 17\n');
  await writeFile(join(cwd, 'timed-out.sh'), 'sleep 3\n');
  await writeFile(join(cwd, 'refused.sh'), 'exit 19\n');
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const { stdout } = await promisify(execFile)(
    'claude',
    [
      '-p',
      '--model',
      'claude-sonnet-5-6',
      '--tools',
      'Bash',
      '--permission-mode',
      'dontAsk',
      '--allowedTools',
      commands
        .slice(0, 2)
        .map((s) => `Bash(${s})`)
        .join(','),
      '--strict-mcp-config',
      '--mcp-config',
      '{"mcpServers":{}}',
      '--no-session-persistence',
      '--output-format',
      'json',
      'Run the local command fixtures.',
    ],
    {
      cwd,
      timeout: 60_000,
      env: {
        PATH: process.env.PATH,
        HOME: home,
        TMPDIR: cwd,
        CLAUDE_CONFIG_DIR: config,
        ANTHROPIC_BASE_URL: base,
        ANTHROPIC_API_KEY: 'synthetic-loopback',
        HTTP_PROXY: base,
        HTTPS_PROXY: base,
        NO_PROXY: '127.0.0.1',
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
        CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1',
        CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL: '1',
        DISABLE_TELEMETRY: '1',
        DISABLE_ERROR_REPORTING: '1',
        DISABLE_AUTOUPDATER: '1',
        GIT_ALLOW_PROTOCOL: 'none',
      },
    },
  );
  assert.deepEqual(unexpected, [], 'the client must only use the loopback Messages API');
  const output = ids.map((id, i) => {
    const result = results.get(id);
    assert.equal(result?.is_error, true, commands[i]);
    return typeof result.content === 'string'
      ? result.content
      : result.content
          .filter((block) => block.type === 'text')
          .map((block) => block.text)
          .join('\n');
  });
  assert.match(output[0], /^Exit code 17(?:\r?\n|$)/);
  assert.match(output[1], /^Exit code /);
  assert.match(output[1], /timed out/);
  assert.doesNotMatch(output[2], /^Exit code /);
  assert.deepEqual(
    JSON.parse(stdout).permission_denials.map((denial) => denial.tool_use_id),
    [ids[2]],
  );
  console.log('plugin-test: Bash failure, timeout and refusal match the host result contract');
} finally {
  server.closeAllConnections();
  server.close();
  await rm(cwd, { recursive: true, force: true });
}
