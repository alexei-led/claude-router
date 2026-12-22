// Research probe: real `claude -p` against a loopback Messages API that records every request body.
// Free: the API key is synthetic, the only network peer is 127.0.0.1, nothing is billed.
//   node experiments/fork-effort-check/capture.mjs <scenario> [--out dir]
// Scenarios are in SCENARIOS below. Each prints a summary of every request; --out keeps the full bodies as JSON.
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const mod = fileURLToPath(new URL('./mod', import.meta.url));
// Synthetic credentials only. 'oauth' is the subscription-like path (a setup-token style OAuth token).
const AUTH = {
  'api-key': { ANTHROPIC_API_KEY: 'synthetic-loopback-only' },
  token: { ANTHROPIC_AUTH_TOKEN: 'synthetic-loopback-only' },
  oauth: { CLAUDE_CODE_OAUTH_TOKEN: 'synthetic-loopback-only' },
};
// Where the client thinks the API is. 'loopback': ANTHROPIC_BASE_URL is a local URL (a gateway). 'firstparty-http': the base URL names
// api.anthropic.com over plain HTTP through the local proxy. 'unset': no ANTHROPIC_BASE_URL; HTTPS goes to api.anthropic.com through the
// local proxy and a throwaway CA, which is what a plan login or a plain API key does.
let tlsCa = '';
const BASE = {
  loopback: (port) => ({ ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}` }),
  'firstparty-http': (port) => ({
    ANTHROPIC_BASE_URL: 'http://api.anthropic.com',
    HTTP_PROXY: `http://127.0.0.1:${port}`,
    NO_PROXY: '',
  }),
  // Request shape only: Bedrock answers in a binary event stream that this server does not speak, so the turn itself fails.
  bedrock: (port) => ({
    CLAUDE_CODE_USE_BEDROCK: '1',
    CLAUDE_CODE_SKIP_BEDROCK_AUTH: '1',
    AWS_REGION: 'us-east-1',
    ANTHROPIC_BEDROCK_BASE_URL: `http://127.0.0.1:${port}`,
  }),
  unset: (port) => ({ HTTPS_PROXY: `http://127.0.0.1:${port}`, NODE_EXTRA_CA_CERTS: tlsCa, SSL_CERT_FILE: tlsCa, NO_PROXY: '' }),
};
const MODEL = process.env.PROBE_MODEL ?? 'claude-opus-5-6';

// ---- fake API ---------------------------------------------------------------------------------------------------
let captured = [];
let serial = 0;
let toolFile = '';
let pendingTool = null;
const handle = async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString();
  const path = req.url.replace(/^https?:\/\/[^/]+/, '');
  if (req.method !== 'POST' || !(path.startsWith('/v1/messages') || path.startsWith('/model/')) || path.includes('count_tokens')) {
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":100,"data":[]}');
    return;
  }
  const body = JSON.parse(raw);
  const headers = { ...req.headers };
  for (const k of ['authorization', 'x-api-key']) if (headers[k]) headers[k] = '<redacted>';
  const afterTool = body.messages.some(
    (m) => Array.isArray(m.content) && m.content.some((p) => p.type === 'tool_result' && p.tool_use_id === pendingTool),
  );
  if (afterTool) pendingTool = null;
  captured.push({ n: captured.length, url: req.url, host: req.headers.host, headers, body });
  const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  send('message_start', {
    message: {
      id: `msg_probe_${++serial}`,
      type: 'message',
      role: 'assistant',
      model: body.model,
      content: [],
      stop_reason: null,
      usage: { input_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 1 },
    },
  });
  const wantsTool =
    toolFile && !afterTool && body.tools?.some((t) => t.name === 'Read') && !JSON.stringify(body.messages).includes('PROBE-FORK-PROMPT');
  if (wantsTool) {
    pendingTool = `toolu_probe_${serial}`;
    send('content_block_start', { index: 0, content_block: { type: 'tool_use', id: pendingTool, name: 'Read', input: {} } });
    send('content_block_delta', {
      index: 0,
      delta: { type: 'input_json_delta', partial_json: JSON.stringify({ file_path: toolFile }) },
    });
  } else {
    send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
    send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'OK' } });
  }
  send('content_block_stop', { index: 0 });
  send('message_delta', { delta: { stop_reason: wantsTool ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 8 } });
  send('message_stop', {});
  res.end();
};
const server = createServer(handle);
// Only api.anthropic.com:443 is answered, by the TLS server below; any other CONNECT target is refused, so nothing leaves the machine
// when a proxy variable is honored.
let tlsPort = 0;
server.on('connect', (req, socket, head) => {
  if (req.url !== 'api.anthropic.com:443' || !tlsPort) {
    socket.end('HTTP/1.1 503 Refused by the probe\r\n\r\n');
    return;
  }
  const upstream = connect(tlsPort, '127.0.0.1', () => {
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  upstream.on('error', () => socket.destroy());
  socket.on('error', () => upstream.destroy());
});
// A throwaway CA and a leaf for api.anthropic.com make the HTTPS path testable with ANTHROPIC_BASE_URL unset.
async function startTls(dir) {
  const run = (...a) => execFileSync('openssl', a, { stdio: 'ignore' });
  const f = (n) => join(dir, n);
  run('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', f('ca.key'), '-out', f('ca.pem'), '-days', '2', '-subj', '/CN=probe-ca');
  run('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', f('leaf.key'), '-out', f('leaf.csr'), '-subj', '/CN=api.anthropic.com');
  await writeFile(f('ext'), 'subjectAltName=DNS:api.anthropic.com\n');
  run('x509', '-req', '-in', f('leaf.csr'), '-CA', f('ca.pem'), '-CAkey', f('ca.key'), '-CAcreateserial', '-out', f('leaf.pem'), '-days', '2', '-extfile', f('ext'));
  const tls = createTlsServer({ key: await readFile(f('leaf.key')), cert: await readFile(f('leaf.pem')) }, handle);
  await new Promise((r) => tls.listen(0, '127.0.0.1', r));
  tlsPort = tls.address().port;
  return { ca: f('ca.pem'), close: () => tls.close() };
}

// ---- one claude -p session --------------------------------------------------------------------------------------
async function session({ prompts, env = {}, args = [], tool = false, withMod = true }) {
  const dir = await mkdtemp(join(tmpdir(), 'fork-effort-'));
  const home = join(dir, 'home');
  await mkdir(join(home, '.claude'), { recursive: true });
  toolFile = join(dir, 'probe.txt');
  await writeFile(toolFile, 'fixture\n');
  if (!tool) toolFile = '';
  captured = [];
  const port = server.address().port;
  const child = spawn(
    process.env.CLAUDE_NATIVE_BIN ?? 'claude',
    [
      '--setting-sources', 'user',
      ...(withMod ? ['--plugin-dir', mod] : []),
      '--tools', tool ? 'Read' : '',
      ...(tool ? ['--allowedTools', 'Read'] : []),
      '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
      '--no-session-persistence',
      '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
      '--model', MODEL,
      ...args,
      '-p',
    ],
    {
      cwd: dir,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        PATH: process.env.PATH,
        HOME: home,
        USER: process.env.USER,
        TMPDIR: tmpdir(),
        LANG: 'en_US.UTF-8',
        CLAUDE_CONFIG_DIR: join(home, '.claude'),
        ...BASE[process.env.PROBE_BASE ?? 'loopback'](port),
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
        DISABLE_TELEMETRY: '1',
        DISABLE_ERROR_REPORTING: '1',
        ...AUTH[process.env.PROBE_AUTH ?? 'api-key'],
        ...JSON.parse(process.env.PROBE_EXTRA ?? '{}'),
        ...env,
      },
    },
  );
  const results = [];
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d));
  const queue = [...prompts];
  const next = () => {
    const p = queue.shift();
    if (p) child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: p } })}\n`);
    else child.stdin.end();
  };
  createInterface({ input: child.stdout }).on('line', (line) => {
    try {
      const ev = JSON.parse(line);
      if (ev.type === 'result') {
        results.push(ev.result);
        next();
      }
    } catch {}
  });
  const timer = setTimeout(() => child.kill('SIGTERM'), 60000);
  next();
  const code = await new Promise((r) => child.once('close', r));
  clearTimeout(timer);
  return { code, stderr: stderr.slice(0, 2000), results, requests: captured };
}

// ---- summaries --------------------------------------------------------------------------------------------------
const marks = (blocks, where) =>
  (Array.isArray(blocks) ? blocks : [])
    .map((b, i) => (b?.cache_control ? `${where}[${i}]:${JSON.stringify(b.cache_control)}` : null))
    .filter(Boolean);
export function summarize(r) {
  const b = r.body;
  const msgMarks = b.messages.flatMap((m, i) => marks(m.content, `messages[${i}](${m.role})`));
  const sysRows = b.messages
    .map((m, i) => ({ i, m }))
    .filter(({ m }) => m.role === 'system' || (Array.isArray(m.content) && m.content.length === 0))
    .map(({ i, m }) => `messages[${i}]:${JSON.stringify(m).slice(0, 160)}`);
  const last = b.messages.at(-1);
  const lastText = JSON.stringify(last?.content).slice(0, 90);
  return {
    n: r.n,
    model: b.model,
    effort: b.output_config?.effort ?? null,
    output_config: b.output_config ?? null,
    thinking: b.thinking ?? null,
    max_tokens: b.max_tokens,
    betas: (r.headers['anthropic-beta'] ?? '').split(',').filter((x) => /effort|output-config|per-turn|mid-conv|cache|ttl/.test(x)),
    rowEfforts: b.messages.flatMap((m, i) => (m.output_config ? [`messages[${i}]=${m.output_config.effort}`] : [])),
    top_keys: Object.keys(b).join(','),
    tools: (b.tools ?? []).length,
    toolMarks: marks(b.tools, 'tools'),
    systemMarks: marks(b.system, 'system'),
    msgMarks,
    sysRows,
    nMessages: b.messages.length,
    last: lastText,
  };
}
const show = (label, out) => {
  console.log(`\n=== ${label} (exit ${out.code}) ===`);
  if (out.code !== 0) console.log(out.stderr);
  console.log('results:', JSON.stringify(out.results).slice(0, 600));
  for (const r of out.requests) {
    const s = summarize(r);
    if (process.env.BRIEF) {
      const { n, model, effort, rowEfforts, betas, thinking, max_tokens, tools, nMessages } = s;
      console.log(JSON.stringify({ n, model, top: effort, rowEfforts, thinking: thinking?.type, max_tokens, tools, nMessages, betas }));
    } else console.log(JSON.stringify(s));
  }
};

// ---- scenarios --------------------------------------------------------------------------------------------------
const J = JSON.stringify;
const SCENARIOS = {
  // B1: effort changed between turns by `--effort` start value and /effort command, then by turn.step rewrites.
  'between-turns-cli': () => session({ prompts: ['hello one', '/effort high', 'hello two', '/effort low', 'hello three'], args: ['--effort', 'medium'], withMod: false }),
  'between-turns-step': () => session({ prompts: ['hello one', 'hello two', 'hello three'], env: { PROBE_EFFORTS: J(['low', 'high', 'medium']) } }),
  // B2: inside a tool loop: step 0 low, step 1 high, step 2 max.
  'tool-loop': () => session({ tool: true, prompts: ['read the file'], env: { PROBE_EFFORTS: J(['low', 'high', 'max']) } }),
  'tool-loop-then-turn': () => session({ tool: true, prompts: ['read the file', 'again'], env: { PROBE_EFFORTS: J(['low', 'high', 'max', 'medium']) } }),
  // B3: a fork after one and two turns, with and without effort.
  'fork-plain': () => session({ prompts: ['hello one', '/fp', 'hello two'], env: { PROBE_EFFORTS: J(['medium']) } }),
  'fork-first': () => session({ prompts: ['/fp'] }),
  'fork-effort-same': () => session({ prompts: ['hello one', '/fp medium', 'hello two'], args: ['--effort', 'medium'] }),
  'fork-effort-other': () => session({ prompts: ['hello one', '/fp low', 'hello two'], args: ['--effort', 'medium'] }),
  'fork-after-tool': () => session({ tool: true, prompts: ['read the file', '/fp'], args: ['--effort', 'medium'] }),
};

const [name, ...rest] = process.argv.slice(2);
const outDir = rest[rest.indexOf('--out') + 1];
if (!SCENARIOS[name]) {
  console.error(`usage: capture.mjs <${Object.keys(SCENARIOS).join('|')}> [--out dir]`);
  process.exit(2);
}
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const certDir = await mkdtemp(join(tmpdir(), 'fork-effort-ca-'));
const tls = process.env.PROBE_BASE === 'unset' ? await startTls(certDir) : null;
tlsCa = tls?.ca ?? '';
try {
  const out = await SCENARIOS[name]();
  show(name, out);
  if (rest.includes('--out')) {
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, `${name}.json`), J(out.requests, null, 1));
  }
} finally {
  tls?.close();
  server.close();
}
