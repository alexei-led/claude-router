// Real Claude Code + production Mod against a loopback Messages API. No provider credentials or paid calls.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { loadConfig, resolveRoute } from '../../../lib/config.mjs';
import { canonicalModel } from '../../../lib/providers.mjs';
import { jevResponse } from '../../../test/helpers.mjs';
import { rehearse } from '../../adaptive/route-rehearsal.mjs';
import { observedRequests } from '../../adaptive/stage6-evidence.mjs';

const plugin = fileURLToPath(new URL('../../../', import.meta.url));
let active;
let serial = 0;
const verify = 'node --test checkpoint.test.mjs';
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (req.url.startsWith('http')) {
    res.writeHead(503).end('This loopback probe does not proxy external requests.');
    return;
  }
  const messages = req.url.startsWith('/v1/messages') && !req.url.includes('count_tokens');
  // A local command can enter the next request even though it made no inference call.
  if (active?.inspectHistory && req.method === 'POST' && (messages || req.url === '/advice')) {
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const history = JSON.stringify(messages ? body.messages : body.state);
    if (
      /\/router (decisions|report)|Router · this session|→ target .*? cap |Last recorded completed engine request:/.test(
        history,
      )
    )
      active.diagnosticSeen = true;
  }
  if (active?.admit && req.method === 'POST' && (req.url === '/advice' || messages)) {
    try {
      if (active.refused) throw new Error('stopped');
      active.admit(
        req.url === '/advice' ? 'classifier' : 'main',
        JSON.parse(Buffer.concat(chunks).toString()).model,
        Date.now(),
      );
    } catch {
      active.refused = true;
      res.writeHead(403, { 'x-should-retry': 'false' }).end('rehearsal stopped');
      return;
    }
  }
  if (req.method === 'POST' && req.url === '/advice' && active?.advice) {
    const choice = active.advice[active.adviceCalls++];
    res
      .writeHead(200, { 'content-type': 'application/json' })
      .end(
        JSON.stringify(
          active.answers?.[active.adviceCalls - 1] ??
            active.answer ??
            (active.reasoning
              ? jevResponse(choice, { [choice]: 1 }, 0, { code: 1 }, 'reason')
              : jevResponse(choice, { [choice]: 1 })),
        ),
      );
    return;
  }
  if (req.method !== 'POST' || !messages) {
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":100,"data":[]}');
    return;
  }
  const body = JSON.parse(Buffer.concat(chunks).toString());
  const afterTool = body.messages.some(
    (m) =>
      Array.isArray(m.content) && m.content.some((p) => p.type === 'tool_result' && p.tool_use_id === active.pending),
  );
  if (afterTool) active.pending = null;
  active.requests.push({
    model: body.model,
    effort: body.output_config?.effort ?? null,
    thinking: body.thinking?.type ?? null,
    afterTool,
  });
  const failure = active.failures?.get(body.model);
  if (failure) {
    const { status, type, message } = failure;
    res.writeHead(status, { 'content-type': 'application/json', 'x-should-retry': 'false' });
    res.end(JSON.stringify({ type: 'error', error: { type, message } }));
    return;
  }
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
      usage: {
        input_tokens: 100,
        cache_read_input_tokens: active.noCache ? 0 : 800,
        ...(active.provider === 'zai' ? {} : { cache_creation_input_tokens: 0 }),
        output_tokens: 1,
      },
    },
  });
  const tool = active.check ? 'Bash' : 'Read';
  // One extra check on the hard turn puts the ninth promoted request just before the next user turn.
  if ((!afterTool || (active.check && active.requests.length === 4)) && body.tools?.some((t) => t.name === tool)) {
    active.pending = `toolu_probe_${serial}`;
    send('content_block_start', {
      index: 0,
      content_block: { type: 'tool_use', id: active.pending, name: tool, input: {} },
    });
    send('content_block_delta', {
      index: 0,
      delta: {
        type: 'input_json_delta',
        partial_json: JSON.stringify(active.check ? { command: verify } : { file_path: active.file }),
      },
    });
  } else {
    send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
    send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'OK' } });
  }
  send('content_block_stop', { index: 0 });
  if (active.check && afterTool && !active.pending) {
    send('content_block_start', { index: 1, content_block: { type: 'text', text: '' } });
    send('content_block_delta', { index: 1, delta: { type: 'text_delta', text: ' done' } });
    send('content_block_stop', { index: 1 });
  }
  send('message_delta', {
    delta: { stop_reason: active.pending ? 'tool_use' : 'end_turn', stop_sequence: null },
    usage: { output_tokens: 8 },
  });
  send('message_stop', {});
  res.end();
});

async function runSession(
  dir,
  url,
  { model, prompts, settings, nativeFallback, effort = 'low', expectedExitCode = 0, events, native = false },
) {
  const home = join(dir, 'home');
  const config = join(home, '.claude');
  const tools = nativeFallback ? '' : active.check ? 'Bash' : 'Read';
  const env = {
    PATH: process.env.PATH,
    HOME: home,
    USER: process.env.USER,
    TMPDIR: tmpdir(),
    LANG: 'en_US.UTF-8',
    CLAUDE_CONFIG_DIR: config,
    ANTHROPIC_BASE_URL: url,
    ANTHROPIC_AUTH_TOKEN: 'synthetic-loopback-only',
    ANTHROPIC_API_KEY: 'synthetic-loopback-only',
    ANTHROPIC_DEFAULT_OPUS_MODEL: model,
    ...(nativeFallback ? {} : { ANTHROPIC_DEFAULT_SONNET_MODEL: model, ANTHROPIC_DEFAULT_HAIKU_MODEL: model }),
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: '1',
    DISABLE_TELEMETRY: '1',
    DISABLE_ERROR_REPORTING: '1',
    HTTP_PROXY: url,
    HTTPS_PROXY: url,
    ALL_PROXY: url,
    NO_PROXY: '127.0.0.1,localhost',
  };
  const child = spawn(
    process.env.CLAUDE_NATIVE_BIN ?? 'claude',
    [
      '--setting-sources',
      'user',
      '--settings',
      JSON.stringify(settings),
      ...(native ? [] : ['--plugin-dir', plugin]),
      '--tools',
      tools,
      ...(tools ? ['--allowedTools', active.check ? `Bash(${verify})` : tools] : []),
      '--strict-mcp-config',
      '--mcp-config',
      '{"mcpServers":{}}',
      '--no-session-persistence',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--verbose',
      ...(active.check ? ['--include-partial-messages'] : []),
      '--model',
      model,
      ...(nativeFallback ? ['--fallback-model', nativeFallback] : []),
      '--effort',
      effort,
      '-p',
    ],
    { cwd: dir, env, stdio: ['pipe', 'pipe', 'pipe'] },
  );
  const results = [];
  let stderr = '';
  child.stderr.on('data', (d) => {
    if (stderr.length < 5000) stderr += d;
  });
  const send = () => {
    const prompt = prompts.shift();
    if (prompt) child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: prompt } })}\n`);
    else child.stdin.end();
  };
  createInterface({ input: child.stdout }).on('line', (line) => {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    events?.push(event);
    if (event.type !== 'result') return;
    results.push(event);
    if (event.is_error) child.stdin.end();
    else send();
  });
  const deadline = setTimeout(() => child.kill('SIGKILL'), 30000);
  send();
  const code = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  clearTimeout(deadline);
  assert.equal(code, expectedExitCode, events ? 'loopback session failed' : stderr);
  return results;
}

async function runCase(root, url, { provider, profile, expectedHigh }) {
  const preset = loadConfig({ provider });
  // With no routed effort the engine may retain the CLI's low; the router does not claim to control it.
  const highEffort = resolveRoute(preset, 'high').effort ?? 'low';
  const microEffort = resolveRoute(preset, 'micro').effort ?? 'low';
  const dir = join(root, provider + (profile ? '-configured' : '-missing'));
  const config = join(dir, 'home', '.claude');
  await mkdir(config, { recursive: true });
  const file = join(dir, 'probe.txt');
  await writeFile(file, 'Synthetic provider acceptance fixture.\n');
  const profilePath = join(config, `${provider}-router.json`);
  if (profile) await writeFile(profilePath, profile);
  const local = '{ "mode": "cost" }\n';
  const localPath = join(dir, '.claude', `${provider}-router.local.json`);
  if (expectedHigh) {
    await mkdir(join(dir, '.claude'));
    await writeFile(localPath, local);
  }
  // A valid default file must never be used for a missing provider file.
  await writeFile(join(config, 'router.json'), '{}');
  const model = preset.models[preset.routes.micro.model].id;
  active = { provider, requests: [], file };
  const prompts = expectedHigh
    ? [
        '/router',
        '/router activities off',
        '/router pin high',
        'Read the fixture, then reply OK.',
        '/router pin micro',
        'Read the fixture, then reply OK.',
        '/router',
      ]
    : ['/router', 'Read the fixture, then reply OK.'];
  const results = await runSession(dir, url, {
    model,
    prompts,
    settings: { env: { CLAUDE_ROUTER_PROVIDER: provider } },
  });
  assert.ok(results.length > 0 && results.every((r) => !r.is_error), 'native session failed');
  if (expectedHigh) {
    assert.match(results[0].result, new RegExp(`${provider}-router.json`));
    assert.match(results[0].result, /Mode: cost \(project local\)/);
    assert.match(results[1].result, /Saved: activity routing on → off/);
    assert.equal(await readFile(profilePath, 'utf8'), profile);
    assert.equal(await readFile(localPath, 'utf8'), local);
    assert.match(results.at(-1).result, /Observed cache: 800 read, 0 written tokens/);
    assert.deepEqual(
      active.requests.map((r) => [r.model, r.effort, r.afterTool]),
      [
        [expectedHigh, highEffort, false],
        [expectedHigh, highEffort, true],
        [canonicalModel(model), microEffort, false],
        [canonicalModel(model), microEffort, true],
      ],
    );
  } else {
    assert.match(results[0].result, /Routing unavailable/);
    assert.deepEqual(
      active.requests.map((r) => [r.model, r.effort]),
      [
        [model.replace('[1m]', ''), 'low'],
        [model.replace('[1m]', ''), 'low'],
      ],
    );
  }
  return { provider, configured: Boolean(profile), requests: active.requests, passed: true };
}

// A fixed classifier script isolates the effect of the policy on the actual Messages requests.
async function runAuto(root, url, autoPolicy, reasoning = false) {
  const dir = join(root, reasoning ? `${autoPolicy}-reasoning` : autoPolicy);
  const config = join(dir, 'home', '.claude');
  await mkdir(config, { recursive: true });
  const profile = {
    routingEngine: 'auto',
    autoPolicy,
    activityRouting: reasoning ? 'on' : 'off',
    classifiers: { jev: { endpoint: `${url}/advice`, keyOption: null } },
    models: reasoning ? {} : { haiku: { capability: { high: 3 } } },
    policy: { reviewEveryRequests: 0, upgradeVotes: 1 },
  };
  await writeFile(join(config, 'router.json'), JSON.stringify(profile));
  const file = join(dir, 'probe.txt');
  await writeFile(file, 'Synthetic Auto fixture.\n');
  active = { requests: [], file, advice: ['medium', 'high'], adviceCalls: 0, reasoning };
  const model = 'claude-opus-5-6';
  const results = await runSession(dir, url, {
    model,
    effort: 'medium',
    settings: {},
    prompts: ['Read the fixture, then reply OK.', 'Read the fixture again, then reply OK.', '/router report'],
  });
  assert.equal(results.length, 3);
  assert.match(results.at(-1).result, /Priced replies: 4\b/);
  assert.match(results.at(-1).result, /Recent decisions: 4 of 4 replies priced/);
  assert.ok(results.every((r) => !r.is_error));
  assert.equal(active.adviceCalls, 2, 'one classifier call per user turn, none on tool continuations');
  const first = reasoning && autoPolicy === 'goal-first' ? 'xhigh' : 'medium';
  const [next, effort] = autoPolicy === 'classic' ? ['claude-haiku-5-5', 'high'] : [model, 'xhigh'];
  assert.deepEqual(
    active.requests.map((r) => [r.model, r.effort, r.afterTool]),
    [
      [model, first, false],
      [model, first, true],
      [next, effort, false],
      [next, effort, true],
    ],
  );
  return { autoPolicy, reasoning, requests: active.requests, passed: true };
}

// Same prompts and ratings, fresh homes. Only the native arm has no plugin at all.
// The two policy arms here share this checkout; a release comparison needs a separately verified binary.
async function runDiscovery(root, url, arm, split = false) {
  const dir = join(root, `discovery-${arm}-${split}`);
  const config = join(dir, 'home', '.claude');
  const model = 'claude-sonnet-5-6';
  const native = arm === 'native';
  await mkdir(config, { recursive: true });
  if (!native)
    await writeFile(
      join(config, 'router.json'),
      JSON.stringify({
        routingEngine: 'auto',
        autoPolicy: arm,
        classifiers: { jev: { endpoint: `${url}/advice`, keyOption: null } },
        models: { sonnet: { capability: { low: 1, medium: 1.5, high: 2, xhigh: 2.5 } } },
        policy: { reviewEveryRequests: 0 },
        subagentRouting: 'off',
      }),
    );
  const file = join(dir, 'solution.go');
  await writeFile(file, 'package checkpoint\n');
  active = { requests: [], file, advice: ['low', 'medium', 'medium', 'high'], adviceCalls: 0, inspectHistory: true };
  if (split) active.answers = [jevResponse('low', { low: 0.55, micro: 0.4, medium: 0.05 })];
  const prompts = ['Inspect the starter.', 'Implement the change.', 'Check the result.', 'Explain the trade-off.'];
  // Collect route evidence only after the last user turn.
  if (!native) prompts.push('/router decisions', '/router report');
  const events = [];
  const results = await runSession(dir, url, {
    model,
    effort: 'xhigh',
    prompts,
    native,
    settings: { availableModels: ['sonnet', 'opus'] },
    events,
  });
  assert.ok(!active.diagnosticSeen, 'routing diagnostics entered the conversation');
  const init = events.find((e) => e.subtype === 'init');
  assert.equal(init.plugins.filter((p) => p.name === 'router').length, native ? 0 : 1);
  assert.ok(results.every((r) => !r.is_error && r.session_id === init.session_id));
  assert.equal(results.length, native ? 4 : 6);
  assert.equal(active.adviceCalls, native ? 0 : 4);
  if (!native) {
    assert.ok(results.at(-2).result.includes(`${arm} · demand`));
    assert.match(results.at(-1).result, /Recent decisions: 8 of 8 replies priced/);
  }
  const expected =
    arm === 'episode' || (arm === 'session' && !split)
      ? ['low', 'high', 'high', 'high']
      : ['xhigh', 'xhigh', 'xhigh', 'xhigh'];
  assert.deepEqual(
    active.requests.map((r) => [r.model, r.effort, r.afterTool]),
    expected.flatMap((e) => [
      [model, e, false],
      [model, e, true],
    ]),
  );
  return { scenario: 'discovery', arm, split, requests: active.requests, passed: true };
}

// Exercise the user's actual opt-in. The first high prompt may take one
// intermediate effort; the next high prompt must not begin another trial.
async function runEffortStep(root, url, rated) {
  const dir = join(root, rated ? 'effort-step' : 'standard-auto');
  const config = join(dir, 'home', '.claude');
  await mkdir(config, { recursive: true });
  await writeFile(
    join(config, 'router.json'),
    JSON.stringify({
      classifiers: { jev: { endpoint: `${url}/advice`, keyOption: null } },
      ...(rated ? { models: { sonnet: { capability: { low: 1, high: 2, xhigh: 2.5 } } } } : {}),
      policy: { reviewEveryRequests: 0, upgradeVotes: 1 },
    }),
  );
  const file = join(dir, 'probe.txt');
  await writeFile(file, 'Local routing test.\n');
  const advice = ['low', 'high', 'high'];
  active = {
    requests: [],
    file,
    advice,
    adviceCalls: 0,
    inspectHistory: true,
    answers: advice.map((t) => jevResponse(t, { [t]: 1 }, 1, { code: 1 }, 'produce')),
  };
  const sonnet = 'claude-sonnet-5-6',
    opus = 'claude-opus-5-6';
  const results = await runSession(dir, url, {
    model: sonnet,
    effort: 'xhigh',
    settings: { availableModels: [sonnet, opus] },
    prompts: [
      '/router engine auto',
      'Inspect the fixture.',
      'Implement the change.',
      'Complete the harder change.',
      '/router decisions',
      '/router engine table',
    ],
  });
  assert.equal(results.length, 6);
  assert.ok(results.every((r) => !r.is_error));
  assert.match(results[0].result, /Saved: routing engine table → auto/);
  assert.match(results.at(-1).result, /Saved: routing engine auto → table/);
  assert.equal(active.adviceCalls, 3);
  assert.ok(!active.diagnosticSeen);
  assert.equal(results.at(-2).result.includes('effort-step'), rated);
  const expected = [
    [sonnet, 'low'],
    [rated ? sonnet : opus, 'xhigh'],
    [opus, 'xhigh'],
  ];
  assert.deepEqual(
    active.requests.map((r) => [r.model, r.effort]),
    expected.flatMap((pair) => [pair, pair]),
    results.at(-2).result,
  );
  return { scenario: 'select Auto', rated, requests: active.requests, passed: true };
}

// Only the local scripted server can request this fixed check of a static test fixture.
async function runExcursion(root, url, arm, cache) {
  const dir = join(root, `return-${arm}-${cache}`);
  const config = join(dir, 'home', '.claude');
  await mkdir(config, { recursive: true });
  await writeFile(join(dir, 'checkpoint.test.mjs'), "import assert from 'node:assert/strict'; assert.equal(1+1,2);\n");
  await writeFile(
    join(config, 'router.json'),
    JSON.stringify({
      routingEngine: 'auto',
      autoPolicy: arm,
      classifiers: { jev: { endpoint: `${url}/advice`, keyOption: null } },
      models: {
        haiku: { capability: {} },
        fable: { capability: {} },
        sonnet: { capability: { low: 1, high: 2 } },
        opus: { capability: { low: 1.5, medium: 2, xhigh: 3 } },
      },
      cache: { mode: cache },
      policy: { upgradeVotes: 1, reviewEveryRequests: 0 },
    }),
  );
  const advice = ['low', 'high', 'low', 'low', 'low', 'low'];
  active = {
    requests: [],
    advice,
    adviceCalls: 0,
    check: true,
    noCache: cache === 'disabled',
    inspectHistory: true,
    answers: advice.map((t) => jevResponse(t, { [t]: 1 }, 1, { code: 1 }, t === 'high' ? 'reason' : 'produce')),
  };
  const model = 'claude-sonnet-5-6',
    opus = 'claude-opus-5-6';
  const events = [];
  const results = await runSession(dir, url, {
    model,
    events,
    settings: { availableModels: [model, opus] },
    prompts: [...advice.map((_, i) => `Check milestone ${i + 1}.`), '/router decisions'],
  });
  assert.ok(!active.diagnosticSeen && results.every((r) => !r.is_error && !r.permission_denials?.length));
  assert.equal(active.adviceCalls, advice.length);
  const checked = events
    .filter((e) => e.type === 'user')
    .flatMap((e) => e.message.content)
    .filter((b) => b.type === 'tool_result' && !b.is_error);
  assert.equal(checked.length, advice.length + 1);
  assert.deepEqual(
    observedRequests(events, arm, true, { sonnet: model, opus }).map((row) => row.model),
    active.requests.map((row) => row.model),
  );
  const returns = arm === 'episode' && cache === 'disabled';
  assert.deepEqual(
    active.requests.map((r) => r.model),
    [model, model, ...Array(9).fill(opus), ...(returns ? [model, model] : [opus, opus])],
    results.at(-1).result,
  );
  assert.equal(results.at(-1).result.includes('episode-return'), returns);
  return { scenario: 'verified excursion', arm, cache, requests: active.requests, passed: true };
}

// This checks the real native handoff only. The Router's hold and next route require StopFailure delivery, which
// the isolated CLI did not provide (docs/evaluation.md, "Compatibility checks"); test/failover-native.test.ts supplies that event explicitly.
async function runNativeFallback(root, url) {
  const dir = join(root, 'native-fallback');
  const config = join(dir, 'home', '.claude');
  await mkdir(config, { recursive: true });
  const model = 'claude-sol-fixture';
  const nativeFallback = 'claude-sonnet-5-6';
  await writeFile(join(config, 'router.json'), JSON.stringify({ models: { opus: { id: model } } }));
  const spendCap = "You've hit your individual spend limit";
  active = {
    requests: [],
    failures: new Map([
      [model, { status: 404, type: 'not_found_error', message: 'Model is unavailable' }],
      [nativeFallback, { status: 429, type: 'rate_limit_error', message: spendCap }],
    ]),
  };
  const [status, turn] = await runSession(dir, url, {
    model,
    nativeFallback,
    prompts: ['/router', 'Try the synthetic task.'],
    settings: { availableModels: [model, nativeFallback] },
    expectedExitCode: 1,
  });
  assert.match(status?.result ?? '', /Router — routing on/);
  assert.equal(turn?.is_error, true);
  assert.ok(turn.result?.includes(spendCap), 'the terminal error must come from Sonnet');
  const requestModels = active.requests.map((request) => request.model);
  assert.equal(requestModels.at(-1), nativeFallback);
  assert.ok(requestModels.length >= 2 && requestModels.slice(0, -1).every((id) => id === model));
  return { scenario: 'native fallback to a spend-capped model', requestModels, passed: true };
}

const root = await mkdtemp(join(tmpdir(), 'router-provider-acceptance-'));
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
try {
  const url = `http://127.0.0.1:${server.address().port}`;
  if (process.argv[2] === '--rehearse') {
    const result = await rehearse({
      root,
      url,
      plugin,
      commit: process.argv[3],
      session: (dir, next, options) => {
        active = next;
        return runSession(dir, url, options);
      },
    });
    console.log(JSON.stringify(result));
  } else {
    const reports = [];
    for (const rated of [true, false]) reports.push(await runEffortStep(root, url, rated));
    for (const [arm, cache] of [
      ['episode', 'disabled'],
      ['session', 'disabled'],
      ['episode', 'explicit'],
    ])
      reports.push(await runExcursion(root, url, arm, cache));
    for (const arm of ['session', 'episode']) reports.push(await runDiscovery(root, url, arm, true));
    for (const arm of ['native', 'effort-first', 'session']) reports.push(await runDiscovery(root, url, arm));
    for (const policy of ['classic', 'effort-first']) reports.push(await runAuto(root, url, policy));
    for (const policy of ['effort-first', 'goal-first']) reports.push(await runAuto(root, url, policy, true));
    for (const scenario of [
      { provider: 'deepseek', profile: '{}', expectedHigh: 'deepseek-flash' },
      { provider: 'zai', profile: '{}', expectedHigh: 'glm-5.4' },
      { provider: 'minimax', profile: '{}', expectedHigh: 'MiniMax-M4' },
      { provider: 'mimo', profile: '{}', expectedHigh: 'mimo-v2.6-pro' },
      { provider: 'kimi', profile: '{}', expectedHigh: 'kimi-k3.1-pro' },
      ...['minimax', 'mimo', 'kimi'].map((provider) => ({ provider, profile: null })),
      { provider: 'deepseek', profile: null },
      { provider: 'zai', profile: '{"routes":{"high":{"model":"opus"}}}' },
    ])
      reports.push(await runCase(root, url, scenario));
    reports.push(await runNativeFallback(root, url));
    console.log(
      JSON.stringify(
        {
          scope:
            'Production Mod, isolated homes, synthetic auth, loopback only; tool continuations cross models and effort levels; project-local settings load and project overrides save without rewriting either router file.',
          reports,
        },
        null,
        2,
      ),
    );
  }
} finally {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await rm(root, { recursive: true, force: true });
}
