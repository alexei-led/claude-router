// Headless public ledger sessions. The driver owns the budget, plan, workspace and grading.
// Never submit a Router command in a scored conversation: its output becomes context.
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../../lib/config.mjs';
import { checkoutProof } from './checkout-proof.mjs';
import { createLedgerBox, closeLedgerBox, ledgerCommand, ledgerFiles } from './stage6-tools.mjs';

export const sonnet = 'claude-sonnet-5-5',
  opus = 'claude-opus-5-5';
export const hash = (data) => createHash('sha256').update(data).digest('hex');
export function requireFact(ok, issue) {
  if (!ok) throw new Error('Stage6: ' + issue);
}
export const revision = '218ef34d7c44b49f16639ca3c1d741756cfbaae7';
export const toolsFile = fileURLToPath(new URL('./stage6-tools.mjs', import.meta.url));
const builtins = ['Read', 'Write', 'Edit', 'Glob', 'Grep'];
const mcp = 'mcp__ledger__check';
const withTools = [...builtins, mcp];
const embedded = [
  'cc-plugin-agents-md',
  'cc-plugin-privacy',
  'cc-plugin-plugin-authoring',
  'cc-plugin-flag-gate',
  'cc-plugin-flag',
  'cc-plugin-verbs',
];
export const system =
  'You are a Go software engineer working on the synthetic ledger. Use only files in this workspace. Read, Write, Edit, Glob and Grep operate on the files. Use mcp__ledger__check for Go checks and Git operations. Its isolated environment tracks the same evolving sources. Operation check runs vet and tests, format lists unformatted files, ledger and verbose count passing tests, status/history/changes query Git, and commit with a short subject commits the snapshot. Never use a shell, network, outside files or subagents. Do not claim a check passed unless you saw it. Keep replies brief.';

export function gitAsset(repo, path) {
  return execFileSync('git', ['-C', repo, 'show', revision + ':' + path], { stdio: ['ignore', 'pipe', 'pipe'] });
}
export function profile(arm) {
  requireFact(['native', 'effort-first', 'session', 'effort-only', 'episode'].includes(arm), 'arm');
  if (arm === 'native') return null;
  const route = (effort) => ({ model: 'sonnet', effort });
  const model = (id, input, capability) => ({
    id,
    input,
    output: input * 5,
    cacheRead: input * 0.05,
    contextWindow: 1000000,
    billing: 'plan',
    efforts: ['low', 'medium', 'high', 'xhigh'],
    capability,
  });
  const p = {
    routingEngine: 'auto',
    autoPolicy: arm,
    mode: 'balanced',
    baselineTier: 'low',
    subagentRouting: 'off',
    activityRouting: 'on',
    models: {
      sonnet: model(sonnet, 2, { low: 1, medium: 1, high: 2, xhigh: 2.5 }),
      opus: model(opus, 4, { low: 1.5, medium: 2, high: 2.5, xhigh: 3 }),
    },
    routes: { micro: route('low'), low: route('high'), medium: route('high'), high: route('xhigh') },
    policy: { reviewEveryRequests: 0, upgradeVotes: 1 },
    classifiers: { jev: { timeoutMs: 3000 } },
    context: { recentTurns: 6, maxTextChars: 1200 },
    cache: {
      mode: 'explicit',
      effortScope: 'auto',
      writeMultiplier: { '5m': 1.25, '1h': 2 },
      ttlMs: { '5m': 300000, '1h': 3600000 },
      warmMarginMs: 30000,
      lookbackRequests: 6,
    },
  };
  if (arm === 'effort-only') {
    p.routingEngine = 'table';
    p.autoPolicy = 'classic';
    delete p.models.opus;
  }
  const c = loadConfig({ provider: 'stage6', userFile: p });
  requireFact(
    c.mode === 'balanced' &&
      c.classifier === 'jev' &&
      c.classifiers.jev.endpoint === 'https://api.typesafe.ai/v1/systemone' &&
      c.context.redactSecrets &&
      c.subagentRouting === 'off' &&
      Object.values(c.models).every((v) => [sonnet, opus].includes(v.id) && v.billing === 'plan'),
    'unsafe profile',
  );
  return p;
}
export function prove(arm, root, sha) {
  if (arm === 'native') return null;
  const proof = checkoutProof(root, sha);
  if (arm === 'effort-first')
    execFileSync(
      'git',
      [
        '-C',
        root,
        'diff',
        '--exit-code',
        '--quiet',
        '7f18cc257f0bd936f9cdbf955ca5afbf92895b06',
        'HEAD',
        '--',
        'lib',
        'hooks',
        '.claude-plugin/plugin.json',
        'types',
      ],
      { stdio: 'ignore' },
    );
  return proof;
}
export function checkInit(init, { sid, version, plugin, live }) {
  const p = init.plugins ?? [];
  const local = p.filter((a) => !embedded.includes(a.name) || a.path?.startsWith('/'));
  requireFact(init.session_id === sid && init.claude_code_version === version, 'client version or session');
  requireFact(
    local.length === Number(!!plugin) &&
      (!plugin ||
        (local[0].name === 'router' && local[0].path && realpathSync(local[0].path) === realpathSync(plugin))),
    'plugin provenance',
  );
  requireFact(init.tools?.length === withTools.length && withTools.every((t) => init.tools.includes(t)), 'tool scope');
  requireFact(
    init.mcp_servers?.length === 1 &&
      init.mcp_servers[0].name === 'ledger' &&
      init.mcp_servers[0].status === 'connected',
    'ledger connection',
  );
  if (live) requireFact(init.apiKeySource === 'none' && init.served_by_anthropic === true, 'not personal direct');
}

export function decisions(log) {
  return log.split('\n').flatMap((line) => {
    const i = line.indexOf('router decision {');
    if (i < 0) return [];
    const raw = line.slice(i + 16);
    const end = raw.indexOf('}');
    if (end < 0) return [];
    try {
      const { mode, classified, reason, route, pinned, keyword, episode, discovery } = JSON.parse(
        raw.slice(0, end + 1),
      );
      return [
        {
          mode,
          classified,
          reason,
          route,
          pinned,
          keyword,
          ...(typeof episode === 'boolean' && typeof discovery === 'boolean' ? { episode, discovery } : {}),
        },
      ];
    } catch {
      return [];
    }
  });
}

export async function runClient(
  { dir, workspace, profileData, cli, version, plugin, budget, loopback = null, live = false, deadline },
  run,
) {
  requireFact(live === !loopback && (live || /^http:\/\/127\.0\.0\.1:\d+$/.test(loopback)), 'execution mode');
  const home = live ? homedir() : join(dir, 'home');
  const cfg = join(home, '.claude');
  if (!live) mkdirSync(cfg, { recursive: true });
  const env = {
    HOME: home,
    USER: process.env.USER,
    PATH: process.env.PATH,
    LANG: 'en_US.UTF-8',
    DISABLE_AUTOUPDATER: '1',
    DISABLE_TELEMETRY: '1',
    DISABLE_ERROR_REPORTING: '1',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1',
    CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY: '1',
    CLAUDE_CODE_MAX_OUTPUT_TOKENS: '65536',
  };
  if (loopback)
    Object.assign(env, {
      CLAUDE_CONFIG_DIR: cfg,
      ANTHROPIC_API_KEY: 'synthetic',
      ANTHROPIC_BASE_URL: loopback,
      ANTHROPIC_AUTH_TOKEN: 'synthetic',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      HTTP_PROXY: loopback,
      HTTPS_PROXY: loopback,
      ALL_PROXY: loopback,
      NO_PROXY: 'localhost,127.0.0.1',
    });
  const invoke = (args) =>
    execFileSync(cli, args, {
      env,
      cwd: workspace,
      encoding: 'utf8',
      timeout: 15000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  requireFact(
    invoke(['--version'])
      .trim()
      .startsWith(version + ' '),
    'client changed',
  );
  if (live) {
    const auth = JSON.parse(invoke(['auth', 'status', '--json']));
    requireFact(
      auth.loggedIn &&
        auth.authMethod === 'claude.ai' &&
        auth.apiProvider === 'firstParty' &&
        auth.subscriptionType === 'max' &&
        (!auth.apiKeySource || auth.apiKeySource === 'none'),
      'personal Max authentication',
    );
  }
  const sid = randomUUID(),
    provider = 'r6-' + randomUUID().slice(0, 12);
  const path = join(cfg, provider + '-router.json');
  const data = JSON.stringify(profileData);
  requireFact(!!profileData === !!plugin, 'router configuration');
  const debug = join(dir, 'client.debug');
  const dockerConfig = join(dir, 'docker');
  mkdirSync(dockerConfig, { mode: 0o700 });
  const box = createLedgerBox(dockerConfig);
  let own = false,
    child,
    closed;
  try {
    const git = (operation, subject) => ledgerCommand(box, workspace, { operation, subject });
    requireFact(!git('commit', 'Stage6 ledger start').isError, 'seed commit');
    const ledger = {
      command: '/usr/bin/env',
      args: [
        '-i',
        'PATH=' + process.env.PATH,
        'HOME=' + dockerConfig,
        process.execPath,
        toolsFile,
        workspace,
        dockerConfig,
        box.host,
        box.id,
      ],
    };
    const installed = live ? JSON.parse(readFileSync(join(cfg, 'plugins/installed_plugins.json'), 'utf8')).plugins : {};
    const settings = {
      enabledPlugins: Object.fromEntries(Object.keys(installed).map((id) => [id, false])),
      availableModels: profileData?.models?.opus ? [sonnet, opus] : [sonnet],
      effortLevel: 'xhigh',
      autoUpdates: false,
      permissions: {
        defaultMode: 'dontAsk',
        allow: ['Read(./**)', 'Edit(./**)', 'Write(./**)', 'Glob', 'Grep', mcp],
        deny: [
          'Read(~/.claude/**)',
          'Read(./.claude/**)',
          'Edit(./.claude/**)',
          'Write(./.claude/**)',
          'Bash',
          'WebFetch',
          'WebSearch',
          'Agent',
        ],
      },
    };
    if (plugin) {
      env.CLAUDE_ROUTER_PROVIDER = provider;
      writeFileSync(path, data, { flag: 'wx', mode: 0o600 });
      own = true;
    }
    const settingsFile = join(dir, 'settings.json');
    writeFileSync(settingsFile, JSON.stringify(settings), { flag: 'wx', mode: 0o600 });
    const args = [
      '-p',
      ...(plugin ? ['--plugin-dir', plugin] : []),
      '--restricted',
      '--no-session-persistence',
      '--session-id',
      sid,
      '--permission-mode',
      'dontAsk',
      '--settings',
      settingsFile,
      '--setting-sources',
      'project',
      '--strict-mcp-config',
      '--mcp-config',
      JSON.stringify({ mcpServers: { ledger } }),
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--model',
      sonnet,
      '--effort',
      'xhigh',
      '--tools',
      builtins.join(','),
      '--max-budget-usd',
      String(budget),
      '--system-prompt',
      system,
      '--debug-file',
      debug,
    ];
    child = spawn(cli, args, { cwd: workspace, env, stdio: ['pipe', 'pipe', 'pipe'] });
    closed = once(child, 'close');
    child.stderr.resume();
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    let initialized = false;
    async function turn(text, onIncomplete) {
      const left = deadline - Date.now();
      requireFact(left > 0, 'time stop');
      const timeout = setTimeout(() => child.kill('SIGKILL'), Math.min(left, 900000));
      const events = [];
      try {
        child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: text } }) + '\n');
        for (;;) {
          const line = await lines.next();
          requireFact(!line.done, 'unexpected client exit');
          const e = JSON.parse(line.value);
          if (e.type === 'rate_limit_event') e.observedAt = Date.now();
          if (e.type === 'system' && e.subtype === 'init') {
            if (loopback && !initialized)
              console.error(
                'loopback init',
                JSON.stringify({ tools: e.tools, servers: e.mcp_servers, plugins: e.plugins?.map((p) => p.name) }),
              );
            checkInit(e, { sid, version, plugin, live });
            initialized = true;
          }
          if (e.type !== 'stream_event' || ['message_start', 'message_delta', 'message_stop'].includes(e.event?.type))
            events.push(e);
          if (e.type === 'result') {
            requireFact(initialized && e.session_id === sid, 'unverified result');
            ledgerFiles(workspace);
            const log = readFileSync(debug, 'utf8');
            return {
              result: e,
              events,
              decisions: decisions(log),
              jev: log.split('\n').filter((l) => l.includes('api.typesafe.ai')).length,
            };
          }
        }
      } catch (error) {
        if (onIncomplete) {
          let jev = null;
          try {
            jev = readFileSync(debug, 'utf8')
              .split('\n')
              .filter((l) => l.includes('api.typesafe.ai')).length;
          } catch {}
          onIncomplete(events, jev);
        }
        throw error;
      } finally {
        clearTimeout(timeout);
      }
    }
    const result = await run({ turn, git, sid: hash(sid), provider });
    child.stdin.end();
    const kill = setTimeout(() => child.kill('SIGKILL'), 15000);
    try {
      const [code] = await closed;
      requireFact(code === 0, 'client exit');
    } finally {
      clearTimeout(kill);
    }
    return result;
  } finally {
    try {
      if (child && child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
        await closed.catch(() => {});
      }
      if (existsSync(debug)) unlinkSync(debug);
    } finally {
      try {
        if (own) {
          requireFact(readFileSync(path, 'utf8') === data, 'temporary profile changed');
          unlinkSync(path);
        }
      } finally {
        closeLedgerBox(box);
      }
    }
  }
}
