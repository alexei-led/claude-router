import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadConfig } from '../lib/config.mjs';
import { consultSummary } from '../lib/consultant.mjs';
import { periodCost } from '../lib/costs.mjs';
import { RETAIN_MS } from '../lib/decisions.mjs';
import { emptyUsage, summarize } from '../lib/usage.mjs';
import { byKey, CONFIG, controls, drain, harness, JEV_KEY, press, step, switchModel, texts } from './harness.mjs';
import { jevResponse, user } from './helpers.mjs';

const SONNET = 'claude-sonnet-5-5';
const OPUS = 'claude-opus-5-5';
const PROMPT = 'Do the hard work, fixture-prompt-canary.';
const ADVICE = 'Plan, risks and checks, fixture-advice-canary.';
const START = { cwd: '/fixture/project', surface: null, isInteractive: false };
const READY = { isAnswered: true, text: ADVICE, usage: { input_tokens: 2_000, output_tokens: 6_600 } };
const answer = (tier) => ({
  ok: true,
  status: 200,
  headers: {},
  text: JSON.stringify(jevResponse(tier, { [tier]: 1 }, 0, { code: 1 }, 'produce')),
});
const routeStep = (turnId, index = 0) => ({ ...step, model: SONNET, effort: 'low', turnId, index });

async function setup({
  enabled = true,
  engine = 'table',
  rule = 'never',
  tokens = 150_000,
  result = READY,
  preferences,
  state,
  models,
  reviewEveryRequests = 0,
  consultant,
  model = SONNET,
  symlinkedProject = false,
  activities,
  autoPolicy,
  version,
  policy = {},
} = {}) {
  const h = harness(JEV_KEY, preferences, state);
  h.model(model);
  if (version) h.version(version);
  if (symlinkedProject) {
    const stat = h.$.fs.stat;
    h.$.session.root = async () => '/alias/project';
    h.$.fs.stat = async (path, opts) =>
      path === '/alias/project' ? { kind: 'dir', isLink: true, realPath: '/fixture/project' } : stat(path, opts);
  }
  const cfg = {
    routingEngine: engine,
    ...(autoPolicy ? { autoPolicy } : {}),
    policy: { upgradeVotes: 1, upgradeBase: 0.5, upgradeSlope: 0, reviewEveryRequests, ...policy },
    consultant: { enabled, switchWhen: rule, timeoutSeconds: 7, ...consultant },
    ...(models ? { models } : {}),
    ...(activities ? { activities } : {}),
    routes: { micro: { model: 'sonnet', effort: 'low' }, low: { model: 'sonnet', effort: 'high' } },
  };
  h.files.set(CONFIG, JSON.stringify(cfg));
  h.usage({ context: { tokens }, rateLimits: [] });
  const calls = { advice: 0, completions: [], logs: [], classifierBodies: [] };
  let nextTier = 'low';
  h.http(async (_url, init) => {
    calls.advice++;
    calls.classifierBodies.push(JSON.parse(init.body));
    return answer(nextTier);
  });
  h.$.model = {
    complete: async (request, options) => {
      calls.completions.push(request);
      return typeof result === 'function' ? result(request, options, h) : result;
    },
  };
  h.$.ui.log = (line) => calls.logs.push(line);
  await h.event('session.start', START);
  const messages = [user('Warm-up task')];
  h.messages(async () => messages);
  async function main(turnId = 't1', text = PROMPT, opts = {}) {
    let received;
    nextTier = 'high';
    await h.submit(
      { text, origin: { kind: 'composer' }, ...(opts.input ?? {}) },
      async (e) => {
        received = e;
        const rewritten = opts.rewrite ?? e.text;
        messages.push(user(rewritten));
        if (!opts.drop) await h.event('turn.start', { turnId, text: rewritten });
      },
      opts.answer,
      opts,
    );
    if (opts.drop) return received;
    await drain(
      h.step({ ...routeStep(turnId), model }, (request) => ({
        usage: {
          model: request.model,
          input_tokens: 100,
          cache_read_input_tokens: tokens - 100,
          cache_creation_input_tokens: 0,
          output_tokens: 200,
        },
      })),
    );
    return received;
  }
  async function warm() {
    await h.event('turn.start', { turnId: 'warm', text: 'Warm-up task' });
    await drain(
      h.step({ ...routeStep('warm'), model }, (request) => ({
        usage: {
          model: request.model,
          input_tokens: 100,
          cache_read_input_tokens: tokens - 100,
          cache_creation_input_tokens: 0,
          output_tokens: 200,
        },
      })),
    );
    await h.event('turn.complete', { turnId: 'warm', isAborted: false });
  }
  return {
    h,
    calls,
    messages,
    warm,
    main,
    cfg,
    setTier: (tier) => {
      nextTier = tier;
    },
  };
}

const rows = (h) => h.preferences.get('decisions:v1:s1')?.rows.filter((row) => row.kind === 'consult') ?? [];
const totals = (h) => consultSummary(h.preferences.get('consults:v1:s1'));

test('opt-out submits the unchanged prompt with no early transcript, classifier, or completion', async () => {
  const { h, calls } = await setup({ enabled: false });
  let reads = 0;
  h.messages(async () => {
    reads++;
    return [];
  });
  const e = { text: PROMPT, origin: { kind: 'composer' }, context: ['existing context'] };
  await h.submit(e, (received) => assert.deepEqual(received, e));
  assert.deepEqual([reads, calls.advice, calls.completions.length], [0, 0, 0]);
  assert.deepEqual(
    await h.event('classic.PostToolBatch', {
      session_id: 's1',
      tool_calls: [{ tool_use_id: 'a', tool_name: 'Bash', tool_response: 'Exit code 1' }],
    }),
    { session_id: 's1', tool_calls: [{ tool_use_id: 'a', tool_name: 'Bash', tool_response: 'Exit code 1' }] },
  );
  assert.equal(reads, 0);
});

for (const engine of ['table', 'auto']) {
  test(`${engine} attaches advice before a hard prompt, keeps the current model at raised effort and classifies once`, async () => {
    const { h, main, warm, calls } = await setup({ engine });
    await warm();
    assert.equal(h.requests.at(-1).model, SONNET);
    const received = await main();
    assert.equal(calls.completions.length, 1, JSON.stringify({ route: h.loop().decision, rows: rows(h) }));
    assert.equal(calls.completions[0].model, OPUS);
    assert.equal(Object.hasOwn(calls.completions[0], 'tools'), false);
    assert.match(received.context.at(-1), /Unchecked advice from a consultant \(claude-opus-5-5\)/);
    assert.match(received.context.at(-1), /fixture-advice-canary/);
    assert.equal(h.requests.at(-1).model, SONNET);
    assert.equal(h.requests.at(-1).effort, 'high');
    assert.equal(calls.advice, 2);
    await h.event('turn.complete', { turnId: 't1', isAborted: false });
    assert.equal(rows(h).at(-1).outcome, 'advice');
    assert.equal(rows(h).at(-1).followup, 'held');
    const start = h.preferences.get('decisions:v1:s1').rows.findLast((row) => row.kind === 'start');
    assert.equal(start.turnId, rows(h).at(-1).turnId);
    assert.equal(totals(h).held, 1);
    assert.ok(totals(h).avoidedUsd > totals(h).usd);
    assert.doesNotMatch(JSON.stringify([...h.preferences]), /fixture-prompt-canary|fixture-advice-canary/);
    assert.doesNotMatch(calls.logs.join('\n'), /fixture-prompt-canary|fixture-advice-canary/);
  });
}

test('file evidence cannot substitute a slash path for a successful POSIX backslash read', async () => {
  const { h, warm, main, messages, calls } = await setup({ symlinkedProject: true });
  await warm();
  const root = '/fixture/project/';
  const files = {
    [`${root}test.mjs`]: 'safe source',
    [`${root}.env.local`]: 'should not even be read',
    [`${root}settings.json`]: 'API_TOKEN=not-for-a-consultant',
    [`${root}binary`]: '\x00binary',
    [`${root}link.mjs`]: 'linked outside',
    [`${root}denied.mjs`]: 'denied-read fixture',
    [`${root}failed.mjs`]: 'failed-edit fixture',
    [`${root}pending.mjs`]: 'unanswered fixture',
    [`${root}src\\literal.mjs`]: 'approved literal fixture',
    [`${root}src/literal.mjs`]: 'unapproved namesake fixture',
    '/outside.mjs': 'outside this project',
  };
  for (const [path, contents] of Object.entries(files)) {
    h.files.set(path, contents);
    if (path.endsWith('/src/literal.mjs')) continue;
    const failed = path.endsWith('failed.mjs');
    const denied = path.endsWith('denied.mjs');
    messages.push(tool(path, failed ? 'Edit' : 'Read', { file_path: path.replace(root, '/alias/project/') }));
    if (!path.endsWith('pending.mjs'))
      messages.push(
        result(
          path,
          denied ? 'The user rejected this tool use.' : failed ? 'Edit could not match' : 'done',
          denied || failed,
        ),
      );
  }
  h.links.add(`${root}link.mjs`);
  const stat = h.$.fs.stat;
  const read = h.$.fs.read;
  const reads = [];
  h.$.fs.stat = async (path, opts) => {
    const info = await stat(path, opts);
    return { ...info, size: Buffer.byteLength(files[path] ?? ''), mtimeMs: 0 };
  };
  h.$.fs.read = async (path, opts) => {
    reads.push([path, opts?.length]);
    return read(path);
  };
  await main();
  const packet = JSON.parse(calls.completions.at(-1).prompt);
  assert.deepEqual(packet.files, [{ path: 'test.mjs', text: 'safe source' }]);
  assert.ok(reads.some(([path, size]) => path === `${root}test.mjs` && size === 11));
  assert.ok(
    !reads.some(([path]) =>
      ['.env.local', 'link.mjs', 'outside.mjs', 'denied.mjs', 'failed.mjs', 'pending.mjs', 'literal.mjs'].some((name) =>
        path.endsWith(name),
      ),
    ),
  );
  assert.doesNotMatch(JSON.stringify([...h.preferences]), /test\.mjs|not-for-a-consultant|safe source/);
});

test('an interactive session without a surface does not make a paid call', async () => {
  const { h, warm, main, calls } = await setup();
  await h.event('session.attach', { surface: 'terminal' });
  h.surfaces([]);
  await warm();
  assert.equal((await main()).context, undefined);
  assert.equal(calls.completions.length, 0);
  assert.equal(rows(h).at(-1).outcome, 'skipped:unavailable');
});

test('when a cache write is cheaper, the original hard route stands', async () => {
  const { h, main, warm, calls } = await setup({ tokens: 2_000 });
  await warm();
  const received = await main();
  assert.equal(received.context, undefined);
  assert.equal(calls.completions.length, 0);
  assert.equal(calls.advice, 2);
  assert.equal(h.requests.at(-1).model, OPUS);
  assert.equal(rows(h).at(-1).outcome, 'skipped:cheaper');
});

test('an incumbent that no longer fits the known context does not consult', async () => {
  const { h, warm, main, calls } = await setup({ models: { sonnet: { contextWindow: 200_000 } } });
  await warm();
  assert.equal(h.requests.at(-1).model, SONNET);
  h.usage({ context: { tokens: 210_000, breakdown: { totalTokens: 210_000 } }, rateLimits: [] });
  await main();
  assert.equal(calls.completions.length, 0);
  assert.equal(h.requests.at(-1).model, OPUS);
});

test('an incumbent removed during consultation cannot replace the selected route', async () => {
  const { h, warm, main, calls } = await setup({
    result: (_req, _opts, h) => {
      h.settings({ availableModels: ['opus'] });
      return READY;
    },
  });
  await warm();
  await main();
  assert.equal(calls.completions.length, 1);
  assert.equal(h.requests.at(-1).model, OPUS);
  await h.event('turn.complete', { turnId: 't1', isAborted: false });
  assert.equal(rows(h).at(-1).followup, 'switched');
});

test('a hard consultation without a first request settles as unseen', async () => {
  const { h, warm, setTier, messages } = await setup();
  await warm();
  setTier('high');
  await h.submit({ text: PROMPT, origin: { kind: 'composer' } }, async (e) => {
    assert.ok(e.context?.length);
    messages.push(user(e.text));
    await h.event('turn.start', { turnId: 'no-step', text: e.text });
  });
  await h.event('turn.complete', { turnId: 'no-step', isAborted: true });
  assert.equal(rows(h).at(-1).followup, 'unseen');
  assert.equal(totals(h).held, 0);
});

const heldAccount = () => ({
  kind: 'balance',
  error: 'billing_error',
  since: Date.now(),
  until: Date.now() + 60_000,
  streak: 1,
});

test('a hold written between turns blocks the early adviser', async () => {
  const { h, warm, main, calls } = await setup({ models: { opus: { account: 'adviser-fixture' } } });
  await warm();
  h.preferences.set('holds/adviser-fixture', heldAccount());
  await main();
  assert.equal(calls.completions.length, 0);
});

test('the early classifier does not receive a goal from replaced history', async () => {
  const { h, main, messages, calls } = await setup();
  await h.submit({ text: 'Warm-up task', origin: { kind: 'composer' } }, () =>
    h.event('turn.start', { turnId: 'warm', text: 'Warm-up task' }),
  );
  await drain(h.step(routeStep('warm')));
  await h.event('turn.complete', { turnId: 'warm', isAborted: false });
  messages.splice(0, messages.length, user('Different restored conversation.'), user('More context.'));
  await main();
  assert.ok(!calls.classifierBodies.slice(1).some((body) => body.state?.activeGoal?.text === 'Warm-up task'));
});

test('restoring the incumbent after a one-turn pin is not a consultable upgrade', async () => {
  const { h, warm, main, setTier, calls } = await setup({ model: OPUS });
  setTier('high');
  await warm();
  assert.equal(h.requests.at(-1).model, OPUS);
  await h.event('command.run', { command: 'router', args: 'pin micro' });
  await main('pinned');
  assert.equal(h.requests.at(-1).model, SONNET);
  await h.event('turn.complete', { turnId: 'pinned', isAborted: false });
  await main('restored');
  assert.equal(calls.completions.length, 0);
  assert.equal(h.requests.at(-1).model, OPUS);
});

test('the completion caps an explicit adviser to its supported effort', async () => {
  const { h, warm, main, calls } = await setup({
    consultant: { model: 'haiku', effort: 'max' },
    models: { haiku: { efforts: ['low', 'high'] } },
  });
  await warm();
  await main();
  assert.equal(calls.completions[0]?.effort, 'high');
  await press(h, 'tab-policy');
  assert.match(texts(await h.render()).join(' '), /asks Haiku 5\.5 · high/);
});

test('Auto does not send a packet to an explicitly forbidden adviser', async () => {
  const { h, warm, main, calls } = await setup({
    engine: 'auto',
    consultant: { model: 'fable' },
    models: { fable: { autoUse: { balanced: 'never' } } },
  });
  await warm();
  await main();
  assert.equal(calls.completions.length, 0);
  assert.equal(rows(h).at(-1).outcome, 'skipped:unavailable');
});

test('Policy excludes an adviser banned by the session Auto mode', async () => {
  const { h, warm } = await setup({
    engine: 'auto',
    consultant: { model: 'fable' },
    models: { fable: { autoUse: { cost: 'never' } } },
  });
  await warm();
  await press(h, 'tab-policy');
  assert.match(texts(await h.render()).join(' '), /asks Fable/);
  await h.event('command.run', { command: 'router', args: 'mode cost' });
  assert.doesNotMatch(texts(await h.render()).join(' '), /asks Fable/);
});

test('Auto can consult at the ceiling when every stronger model is excluded', async () => {
  const { h, warm, main, calls, setTier } = await setup({
    engine: 'auto',
    model: OPUS,
    consultant: { model: 'sonnet' },
    models: { fable: { autoUse: { balanced: 'never' } } },
  });
  setTier('high');
  await warm();
  assert.equal(h.requests.at(-1).model, OPUS);
  await main();
  assert.equal(calls.completions.at(-1)?.model, SONNET);
  assert.equal(h.requests.at(-1).model, OPUS);
});

test('Auto never consults to install an incumbent effort above the cash cap', async () => {
  const { h, warm, main, calls } = await setup({
    engine: 'auto',
    policy: { cashCapUsd: 0.1 },
    models: { sonnet: { billing: 'credits', cache: { effortScope: 'separate' } } },
  });
  h.settings({ availableModels: ['sonnet', 'opus'] });
  await h.event('command.run', { command: 'router', args: 'off' });
  await warm();
  assert.equal(h.requests.at(-1).effort, 'low');
  await h.event('command.run', { command: 'router', args: 'on' });
  await main();
  assert.equal(calls.completions.length, 0);
  assert.equal(h.requests.at(-1).model, OPUS);
});

test('Table never consults to install an incumbent effort above the cash cap', async () => {
  const { h, warm, main, calls } = await setup({
    policy: { cashCapUsd: 0.1 },
    models: { sonnet: { billing: 'credits', cache: { effortScope: 'separate' } } },
  });
  h.settings({ availableModels: ['sonnet', 'opus'] });
  await h.event('command.run', { command: 'router', args: 'off' });
  await warm();
  assert.equal(h.requests.at(-1).effort, 'low');
  await h.event('command.run', { command: 'router', args: 'on' });
  await main();
  assert.equal(calls.completions.length, 0);
  assert.equal(h.requests.at(-1).model, OPUS);
});

test('an enabled profile with no comparable strengths explains the unavailable consultation once', async () => {
  const { h, warm, main, calls } = await setup({
    model: 'fixture-sonnet',
    models: { sonnet: { id: 'fixture-sonnet' }, opus: { id: 'fixture-opus' } },
  });
  assert.match(h.view().notice ?? '', /strength/);
  await warm();
  await main();
  assert.equal(calls.completions.length, 0);
  const skips = calls.logs.filter((line) => line.startsWith('router consult ') && line.includes('missing-strength'));
  assert.equal(skips.length, 1);
  assert.match(skips[0], /skipped:unavailable/);
  assert.doesNotMatch(skips[0], /fixture-prompt-canary/);
});

test('a temporary Table hold stand-in is not the conversation incumbent', async () => {
  const { h, warm, main, calls, setTier } = await setup({ model: OPUS, models: { opus: { account: 'opus-fixture' } } });
  setTier('high');
  await warm();
  h.preferences.set('holds/opus-fixture', heldAccount());
  await main('stand-in');
  assert.equal(h.loop().decision.reason, 'model-held');
  assert.notEqual(h.requests.at(-1).model, OPUS);
  await h.event('turn.complete', { turnId: 'stand-in', isAborted: false });
  h.preferences.delete('holds/opus-fixture');
  await main('after-hold');
  assert.equal(calls.completions.length, 0);
  assert.equal(h.requests.at(-1).model, OPUS);
});

test('valid long main and adviser IDs survive a resume', async () => {
  const model = `fixture/sonnet-${'s'.repeat(85)}`;
  const adviser = `fixture/opus-${'o'.repeat(85)}`;
  const models = { sonnet: { id: model, strength: 2 }, opus: { id: adviser, strength: 3 } };
  const first = await setup({ model, models });
  await first.warm();
  await first.main();
  assert.equal(first.calls.completions.at(-1)?.model, adviser);
  const second = await setup({ model, models, preferences: first.h.preferences, state: new Map(first.h.state) });
  await second.h.event('turn.complete', { turnId: 't1', isAborted: true });
  const row = rows(second.h).at(-1);
  assert.equal(row.model, adviser);
  assert.equal(row.mainModel, model);
  assert.equal(row.followup, 'held');
});

test('a disabled-cache incumbent retains older attempts after a ledger write', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 21) });
  const { h, warm, main, calls } = await setup({
    rule: 'cost',
    tokens: 70_000,
    models: { sonnet: { cache: { mode: 'disabled' } } },
  });
  await warm();
  await main();
  await h.event('turn.complete', { turnId: 't1', isAborted: false });
  t.mock.timers.tick(3_700_000);
  await main('second');
  assert.equal(calls.completions.length, 2);
  await h.event('turn.complete', { turnId: 'second', isAborted: false });
  await main('third');
  assert.equal(calls.completions.length, 2);
  assert.equal(rows(h).at(-1).outcome, 'skipped:frequent');
});

test('a disabled-cache incumbent counts advice since the last move, not an inherited TTL', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 21) });
  const { h, warm, main, calls } = await setup({
    rule: 'cost',
    tokens: 42_000,
    models: { sonnet: { cache: { mode: 'disabled' } } },
  });
  await warm();
  await main();
  await h.event('turn.complete', { turnId: 't1', isAborted: false });
  assert.equal(calls.completions.length, 1);
  t.mock.timers.tick(3_700_000);
  await main('after-ttl');
  assert.equal(calls.completions.length, 1);
  assert.equal(rows(h).at(-1).outcome, 'skipped:frequent');
});

test('a disabled consultant with no history cannot break the main session report', async () => {
  const h = harness(JEV_KEY);
  const get = h.$.store.get;
  let attempted = 0;
  h.$.store.get = async (key) => {
    if (key.startsWith('consults:v1:')) {
      attempted++;
      throw new Error('consultation record is unavailable');
    }
    return get(key);
  };
  await h.event('session.start', START);
  const report = await h.event('command.run', { command: 'router', args: 'report' });
  assert.match(report.text, /Priced replies:/);
  assert.equal(attempted, 0);
});

test('Delete history in another session clears cached disabled consultation totals', async () => {
  const first = await setup();
  await first.warm();
  await first.main();
  await first.h.event('turn.complete', { turnId: 't1', isAborted: false });
  const { h } = await setup({ enabled: false, preferences: first.h.preferences });
  assert.equal(consultSummary(h.view().consultStore).asked, 1);
  h.preferences.set('savings:reset:v1', Date.now() + 100);
  for (const key of h.preferences.keys()) if (key.startsWith('consults:v1:')) h.preferences.delete(key);
  await h.event('command.run', { command: 'router', args: '' });
  assert.equal(consultSummary(h.view().consultStore).asked, 0);
  assert.equal(consultSummary(h.view().consultSession).asked, 0);
});

test('a disabled resume report reads its consultation history before the startup refresh', async () => {
  const first = await setup();
  await first.warm();
  await first.main();
  await first.h.event('turn.complete', { turnId: 't1', isAborted: false });
  first.h.preferences.delete('decisions:v1:s1');
  const resumed = harness(JEV_KEY, first.h.preferences);
  resumed.files.set(CONFIG, '{"consultant":{"enabled":false}}');
  resumed.holdTimers();
  await resumed.event('session.start', START);
  const result = await resumed.event('command.run', { command: 'router', args: 'report' });
  assert.match(result.text, /Consultant: 1 asked · 1 advice/);
});

test('a later Manual reply cannot settle a pending consultation from a different turn', async () => {
  const first = await setup();
  await first.warm();
  await first.main();
  const memory = first.h.state.get('loops:main').value;
  // The original dispatch evidence was lost, but the older turn decision and the pending ledger survive.
  delete memory.lastRequest.turnId;
  delete memory.consultDispatches;
  memory.lastRequest.at = rows(first.h).at(-1).at - 1;
  const { h } = await setup({ preferences: first.h.preferences, state: new Map(first.h.state) });
  await h.event('command.run', { command: 'router', args: 'off' });
  await h.event('turn.start', { turnId: 'manual-new', text: 'Unrelated manual turn' });
  await drain(h.step({ ...routeStep('manual-new'), model: OPUS }));
  await h.event('turn.complete', { turnId: 'manual-new', isAborted: false });
  assert.equal(rows(h).at(-1).followup, 'unseen');
  assert.equal(h.loop().lastRequest.turnId, 'manual-new');
});

test('an observed hard turn is still held after an unrelated Manual reply', async () => {
  const { h, warm, main } = await setup();
  await warm();
  await main();
  await h.event('command.run', { command: 'router', args: 'off' });
  await h.event('turn.start', { turnId: 'other-manual', text: 'Other manual work' });
  await drain(h.step({ ...routeStep('other-manual'), model: OPUS }));
  await h.event('turn.complete', { turnId: 't1', isAborted: false });
  assert.equal(rows(h).at(-1).followup, 'held');
});

test('an observed consultation survives reload followed by an unrelated reply', async () => {
  const first = await setup();
  await first.warm();
  await first.main();
  assert.equal(first.h.loop().lastRequest.turnId, 't1');
  const { h } = await setup({ preferences: first.h.preferences, state: new Map(first.h.state) });
  await h.event('command.run', { command: 'router', args: 'off' });
  await h.event('turn.start', { turnId: 'later-manual', text: 'Unrelated work' });
  await drain(h.step({ ...routeStep('later-manual'), model: OPUS }));
  assert.equal(h.loop().lastRequest.turnId, 'later-manual');
  await h.event('turn.complete', { turnId: 'later-manual', isAborted: false });
  assert.equal(rows(h).at(-1).followup, 'held');
  assert.ok(totals(h).avoidedUsd > 0);
});

test('a failed optional consultation ledger read does not fail the main report', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, '{"consultant":{"enabled":true}}');
  const get = h.$.store.get;
  let attempted = 0;
  h.$.store.get = (key) => {
    if (key.startsWith('consults:v1:')) {
      attempted++;
      return Promise.reject(new Error('consultation ledger unavailable'));
    }
    return get(key);
  };
  await h.event('session.start', START);
  const before = attempted;
  const report = await h.event('command.run', { command: 'router', args: 'report' });
  assert.ok(attempted > before);
  assert.match(report.text, /Priced replies:/);
  assert.doesNotMatch(report.text, /^Consultant:/m);
});

test('a counted consultation fills the configured window; the next hard prompt switches', async () => {
  const { h, main, warm, calls } = await setup({ rule: { count: 1, minutes: 5 } });
  await warm();
  await main();
  await h.event('turn.complete', { turnId: 't1', isAborted: false });
  assert.equal((await main('t2')).context, undefined);
  assert.equal(h.requests.at(-1).model, OPUS);
  assert.equal(calls.completions.length, 1);
  assert.equal(rows(h).at(-1).outcome, 'skipped:frequent');
});

test('Auto still considers stronger routing on the next hard prompt after advice', async () => {
  const { h, warm, main, calls } = await setup({ engine: 'auto', rule: { count: 1, minutes: 5 } });
  h.settings({ availableModels: ['sonnet', 'opus'] });
  await warm();
  await main();
  assert.equal(h.requests.at(-1).model, SONNET);
  assert.equal(calls.completions.length, 1);
  await h.event('turn.complete', { turnId: 't1', isAborted: false });
  await main('next-hard');
  assert.equal(h.requests.at(-1).model, OPUS);
  assert.equal(calls.completions.length, 1);
  assert.equal(rows(h).at(-1).outcome, 'skipped:frequent');
});

test('a completion timeout releases the original prompt on its original route', async () => {
  const { h, main, warm, calls } = await setup({ result: { isAnswered: false, reason: 'timeout' } });
  await warm();
  assert.equal((await main()).context, undefined);
  assert.equal(h.requests.at(-1).model, OPUS);
  assert.equal(calls.completions[0].timeoutMs, 7_000);
  assert.equal(rows(h).at(-1).outcome, 'failed:timeout');
});

test('an explicit pin bypasses consultation and is consumed by the first request', async () => {
  const { h, main, warm, calls } = await setup();
  await warm();
  await h.event('command.run', { command: 'router', args: 'pin high' });
  assert.equal((await main()).context, undefined);
  assert.equal(h.requests.at(-1).model, OPUS);
  assert.equal(calls.completions.length, 0);
});

test('a user model choice bypasses consultation', async () => {
  const { h, main, warm, calls } = await setup();
  await warm();
  await switchModel(h, OPUS);
  assert.equal((await main()).context, undefined);
  assert.equal(calls.completions.length, 0);
});

test('pending follow-up survives a reload without restoring advice text', async () => {
  const { h, main, warm } = await setup();
  await warm();
  await main();
  assert.equal(rows(h).at(-1).followup, 'pending');
  const resumed = await setup({ preferences: h.preferences, state: new Map(h.state) });
  await resumed.h.event('turn.complete', { turnId: 't1', isAborted: false });
  assert.equal(rows(resumed.h).at(-1).followup, 'held');
  assert.equal(totals(resumed.h).advice, 1);
  assert.equal(totals(resumed.h).held, 1);
  const result = await resumed.h.event('command.run', { command: 'router', args: 'report' });
  assert.match(result.text, /Consultant: 1 asked · 1 advice · 1 held/);
  assert.doesNotMatch(result.text, /fixture-advice-canary/);
});

test('a mid-turn review cannot upgrade a hard turn on the same demand', async () => {
  const { h, main, warm, calls } = await setup({ reviewEveryRequests: 1 });
  await warm();
  await main();
  for (let i = 1; i <= 4; i++) await drain(h.step(routeStep('t1', i)));
  assert.ok(calls.advice > 2, 'the review actually ran');
  assert.ok(h.requests.slice(1).every((request) => request.model === SONNET));
});

test('accepted advice follows the submission even when the next hook rewrites the prompt', async () => {
  const { h, main, warm, calls } = await setup();
  await warm();
  await main('rewritten', PROMPT, { rewrite: 'Edited downstream.' });
  assert.equal(h.requests.at(-1).model, SONNET);
  assert.equal(calls.advice, 2);
  await h.event('turn.complete', { turnId: 'rewritten', isAborted: true });
  assert.equal(rows(h).at(-1).followup, 'held');
  assert.equal(rows(h).at(-1).turnId, 'rewritten');
});

test('stripped context is recorded as unattached and cannot keep the old model', async () => {
  const { h, main, warm } = await setup();
  await warm();
  await main('stripped', PROMPT, { answer: { text: PROMPT, context: [] } });
  assert.equal(h.requests.at(-1).model, OPUS);
  assert.equal(rows(h).at(-1).outcome, 'failed:unattached');
  assert.equal(totals(h).advice, 0);
});

test('a dropped prompt leaves no pending advice', async () => {
  const { h, main, warm } = await setup();
  await warm();
  await main('dropped', PROMPT, { drop: true, answer: { drop: 'blocked downstream' } });
  assert.equal(rows(h).at(-1).outcome, 'failed:unattached');
  assert.equal(rows(h).at(-1).followup, null);
});

test('a later completion settles an old pending row after a reload', async () => {
  const first = await setup();
  await first.warm();
  await first.main();
  const next = await setup({ preferences: first.h.preferences, state: new Map(first.h.state) });
  await next.h.event('turn.complete', { turnId: 'later', isAborted: false });
  assert.notEqual(rows(next.h).at(-1).followup, 'pending');
});

test('the cost window counts more than sixty decision rows can hold', async () => {
  const { h, main, warm, calls } = await setup({ tokens: 24_000, rule: 'cost' });
  await warm();
  await main();
  await h.event('turn.complete', { turnId: 't1', isAborted: false });
  const record = h.preferences.get('decisions:v1:s1');
  record.rows = Array.from({ length: 60 }, () => ({ at: Date.now(), kind: 'end', requests: 1, priced: 1 }));
  const restored = await setup({ tokens: 24_000, rule: 'cost', preferences: h.preferences, state: new Map(h.state) });
  await restored.main('after');
  assert.equal(calls.completions.length, 1);
  assert.equal(restored.calls.completions.length, 0);
  assert.equal(rows(restored.h).at(-1).outcome, 'skipped:frequent');
});

test('file evidence preflight stops reading files once it consumes the hook budget', async () => {
  const { h, main, warm, messages, calls } = await setup();
  await warm();
  let remainingMs = 10_000;
  let reads = 0;
  const stat = h.$.fs.stat;
  const read = h.$.fs.read;
  for (const id of ['one', 'two', 'three']) {
    const path = `/fixture/project/${id}.mjs`;
    h.files.set(path, 'fixture');
    messages.push(tool(id, 'Read', { file_path: path }), result(id, 'read'));
  }
  h.$.fs.stat = async (path, opts) => ({ ...(await stat(path, opts)), size: 7, mtimeMs: 0 });
  h.$.fs.read = async (path) => {
    reads++;
    remainingMs = 1;
    return read(path);
  };
  await main('packet-budget', PROMPT, {
    budget: {
      get remainingMs() {
        return remainingMs;
      },
    },
  });
  assert.equal(reads, 1);
  assert.equal(calls.completions.length, 0);
  assert.equal(rows(h).at(-1).outcome, 'skipped:budget');
});

test('the completion is not sent when packet preflight spends the remaining hook budget', async () => {
  const { h, main, warm, calls } = await setup();
  await warm();
  let remainingMs = 10_000;
  const old = h.$.settings.read;
  h.$.settings.read = async () => {
    remainingMs = 10;
    return old();
  };
  await main('tight', PROMPT, {
    budget: {
      get remainingMs() {
        return remainingMs;
      },
    },
  });
  assert.equal(calls.completions.length, 0);
  assert.equal(rows(h).at(-1).outcome, 'skipped:budget');
});

test('shadow never consults even when a hard prompt would move', async () => {
  const { h, main, warm, calls } = await setup({ engine: 'shadow' });
  await warm();
  await main();
  assert.equal(calls.advice, 2);
  assert.equal(calls.completions.length, 0);
  assert.equal(h.requests.at(-1).model, OPUS);
});

test('the consultant gets no image or secret from the current user prompt', async () => {
  const { main, warm, calls } = await setup();
  await warm();
  const prompt = 'Fix this.\nAPI_TOKEN=private-fixture-value';
  const e = await main('image', prompt, { input: { attachments: [{ type: 'image', id: 'image-fixture-id' }] } });
  assert.equal(e.text, prompt);
  assert.match(calls.completions[0].prompt, /Images are not sent/);
  assert.doesNotMatch(calls.completions[0].prompt, /private-fixture-value|image-fixture-id/);
});

test('an explicit adviser can answer a hard prompt on the strongest configured model, without avoided writes', async () => {
  const { h, main, warm, calls, setTier } = await setup({
    model: OPUS,
    consultant: { model: 'sonnet', switchWhen: 'cost' },
    models: { fable: { strength: 0 } },
  });
  setTier('high');
  await warm();
  await main();
  await h.event('turn.complete', { turnId: 't1', isAborted: false });
  assert.equal(calls.completions.length, 1);
  assert.equal(calls.completions[0].model, SONNET);
  assert.match(JSON.parse(calls.completions[0].prompt).note, /no stronger route is available/i);
  assert.equal(totals(h).avoidedUsd, 0);
});

for (const [label, outcome, reply] of [
  ['empty replies', 'failed:empty', { isAnswered: true, text: ' ' }],
  ['API errors', 'failed:error', { isAnswered: false, reason: 'api-error' }],
]) {
  test(`${label} leave the main route unchanged`, async () => {
    const { h, main, warm } = await setup({ result: reply });
    await warm();
    await main();
    assert.equal(h.requests.at(-1).model, OPUS);
    assert.equal(rows(h).at(-1).outcome, outcome);
  });
}

async function waitingConsult(t, kind) {
  let waiting;
  let release;
  let canceled = false;
  const began = new Promise((done) => {
    waiting = done;
  });
  const fixture = await setup({
    result: (_req, { signal }) =>
      new Promise((done) => {
        release = done;
        signal.addEventListener(
          'abort',
          () => {
            canceled = true;
            done({ isAnswered: false, reason: 'aborted' });
          },
          { once: true },
        );
        waiting();
      }),
  });
  t.after(() => release?.(READY));
  await fixture.warm();
  const controller = new AbortController();
  const pending = fixture.main('waiting', PROMPT, { signal: controller.signal, drop: true });
  await began;
  if (kind === 'esc') controller.abort();
  else await fixture.h.submit({ text: 'A different prompt', origin: { kind: 'composer' } });
  return { pending, canceled, ...fixture };
}

test('a later user prompt cancels only the consultation waiting on the first prompt', async (t) => {
  const { h, pending, canceled } = await waitingConsult(t, 'second');
  assert.equal(canceled, true);
  const received = await pending;
  assert.equal(received.context, undefined);
  assert.equal(rows(h).at(-1).outcome, 'skipped:user');
});

test('Esc distinguishes stopping the whole prompt from a consultation timeout', async (t) => {
  const { h, pending } = await waitingConsult(t, 'esc');
  await pending;
  assert.equal(rows(h).at(-1).outcome, 'failed:stopped');
});

test('consultant spend raises both the total and the unrouted difference', () => {
  const usage = summarize(emptyUsage(), { from: null, to: null });
  const cost = periodCost(loadConfig(), { summary: usage, agents: null, consult: { asked: 1, usd: 0.13 } });
  assert.equal(cost.consultUsd, 0.13);
  assert.equal(cost.totalUsd, 0.13);
  assert.equal(cost.diffUsd, 0.13);
});

function tool(id, name, input) {
  return { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] };
}
function result(id, text, is_error = false) {
  return { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error, content: text }] };
}

async function repeatedFailureSetup({
  diagnostic = 'Exit code 1\nFixture red.',
  prompt = 'Fix the test.',
  startedManual = false,
  primeCredits = false,
  ...options
} = {}) {
  const fixture = await setup({ models: { sonnet: { efforts: ['high'] } }, ...options });
  const { h, messages, setTier } = fixture;
  const current = options.model ?? SONNET;
  if (current === OPUS) setTier('high');
  h.settings({ availableModels: ['sonnet', 'opus'] });
  const command = 'npm test';
  const batch = (id) =>
    h.event('classic.PostToolBatch', {
      session_id: 's1',
      tool_calls: [{ tool_use_id: id, tool_name: 'Bash', tool_response: diagnostic }],
    });
  const emit = (id) => ({
    stopReason: 'tool_use',
    chunks: [{ kind: 'tool', id, name: 'Bash', input: { command } }],
    usage: {
      model: current,
      input_tokens: primeCredits ? 100 : 150_000,
      output_tokens: 200,
      cache_read_input_tokens: primeCredits ? 149_900 : 0,
      cache_creation_input_tokens: 0,
    },
  });
  const fail = (id, failedCommand = command) =>
    messages.push(tool(id, 'Bash', { command: failedCommand }), result(id, diagnostic, true));
  const run = (turnId, index, id) =>
    drain(h.step({ ...routeStep(turnId, index), model: current, effort: 'high' }, id ? emit(id) : {}));
  if (primeCredits) {
    h.settings({ availableModels: ['sonnet'] });
    await h.event('command.run', { command: 'router', args: 'off' });
    await h.event('turn.start', { turnId: 'prime-credits', text: 'Prime the warm effort cache.' });
    await drain(
      h.step(
        { ...routeStep('prime-credits'), effort: 'high' },
        {
          usage: {
            model: SONNET,
            input_tokens: 100,
            output_tokens: 200,
            cache_read_input_tokens: 149_900,
            cache_creation_input_tokens: 0,
          },
        },
      ),
    );
    await h.event('turn.complete', { turnId: 'prime-credits', isAborted: false });
    await h.event('command.run', { command: 'router', args: 'on' });
  }
  if (startedManual) await h.event('command.run', { command: 'router', args: 'off' });
  messages.push(user(prompt));
  await h.event('turn.start', { turnId: 't1', text: prompt });
  if (startedManual) await h.event('command.run', { command: 'router', args: 'on' });
  await run('t1', 0, 'second');
  if (primeCredits) h.settings({ availableModels: ['sonnet', 'opus'] });
  fail('first');
  messages.push(tool('edit', 'Edit', { file_path: '/fixture/project/src/example.js' }), result('edit', 'ok'));
  fail('second');
  return { ...fixture, batch, run, fail };
}

test('a failure turn that began in Manual never sends the clipped prompt fallback', async () => {
  const password = 'synthetic-fruit-garden';
  const tailLength = Math.floor((loadConfig().context.maxTextChars - ' […] '.length) / 2);
  const prompt = `${'a'.repeat(700)}\nPASSWORD=${password}\n${'x'.repeat(tailLength - password.length - 1)}`;
  const f = await repeatedFailureSetup({ prompt, startedManual: true });
  assert.ok((await f.batch('second')).additionalContext?.length);
  assert.equal(f.calls.completions.length, 1);
  assert.doesNotMatch(f.calls.completions[0].prompt, new RegExp(password));
});

test('failure evidence masks a password before taking the diagnostic tail', async () => {
  const secret = 'synthetic-fluffy-panda';
  const tail = `${secret}\n${'x'.repeat(loadConfig().context.maxTextChars - secret.length - 1)}`;
  const f = await repeatedFailureSetup({ diagnostic: `Exit code 1\nPASSWORD=${tail}` });
  assert.ok((await f.batch('second')).additionalContext?.length);
  assert.equal(f.calls.completions.length, 1);
  assert.ok(!f.calls.completions[0].prompt.includes(secret), 'a clipped password must not enter the packet');
});

test('a failure consultation at the ceiling does not claim the engine would escalate', async () => {
  const f = await repeatedFailureSetup({ model: OPUS, consultant: { model: 'sonnet' } });
  assert.equal(f.h.requests[0].model, OPUS);
  assert.ok((await f.batch('second')).additionalContext?.length);
  assert.match(JSON.parse(f.calls.completions[0].prompt).note, /no stronger route is available/i);
});

test('an Auto failure continuation rechecks the cash cap after cache expiry', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 21) });
  const f = await repeatedFailureSetup({
    engine: 'auto',
    primeCredits: true,
    policy: { cashCapUsd: 0.1 },
    models: { sonnet: { billing: 'credits', efforts: ['high'] } },
    result: () => {
      t.mock.timers.tick(310_000);
      return READY;
    },
  });
  assert.equal(f.h.requests.at(-1).model, SONNET);
  assert.ok((await f.batch('second')).additionalContext);
  assert.equal(f.calls.completions.length, 1);
  await f.run('t1', 1);
  assert.equal(f.h.requests.at(-1).model, OPUS);
});

test('a superseded paid failure attempt cannot be bought again for the same diagnostic', async (t) => {
  const started = Promise.withResolvers();
  const answer = Promise.withResolvers();
  let asked = 0;
  t.after(() => answer.resolve(READY));
  const f = await repeatedFailureSetup({
    result: (_req, { signal }) => {
      if (asked++) return READY;
      signal.addEventListener('abort', () => answer.resolve({ isAnswered: false, reason: 'aborted' }), { once: true });
      started.resolve();
      return answer.promise;
    },
  });
  const first = f.batch('second');
  await Promise.race([started.promise, first.then(() => assert.fail('consultation never started'))]);
  await f.h.submit({ text: 'New work', turnId: 't1', origin: { kind: 'composer' } });
  assert.equal((await first).additionalContext, undefined);
  assert.equal(rows(f.h).at(-1).outcome, 'skipped:user');
  await f.run('t1', 1, 'third');
  f.fail('third');
  await f.batch('third');
  assert.equal(f.calls.completions.length, 1);
});

test('a matching diagnostic beyond the failure window does not settle old advice as switched', async () => {
  const f = await repeatedFailureSetup();
  assert.ok((await f.batch('second')).additionalContext);
  await f.run('t1', 1);
  await f.h.event('turn.complete', { turnId: 't1', isAborted: false });
  assert.equal(rows(f.h).at(-1).followup, 'pending');
  f.messages.push(...Array.from({ length: 42 }, (_, i) => user(`Later message ${i}`)));
  f.fail('fresh-first');
  f.messages.push(
    tool('fresh-edit', 'Edit', { file_path: '/fixture/project/src/example.js' }),
    result('fresh-edit', 'ok'),
  );
  f.fail('fresh-repeat');
  f.messages.push(user('Fix the newly repeated failure.'));
  await f.h.event('turn.start', { turnId: 't2', text: 'Fix the newly repeated failure.' });
  await f.run('t2', 0);
  assert.equal(f.h.requests.at(-1).model, OPUS);
  await f.h.event('turn.complete', { turnId: 't2', isAborted: false });
  assert.equal(rows(f.h).at(-1).followup, 'held');
});

test('a queued composer prompt cancels a failure consultation before advice can attach', async (t) => {
  const started = Promise.withResolvers();
  const answer = Promise.withResolvers();
  let canceled = false;
  t.after(() => answer.resolve(READY));
  const f = await repeatedFailureSetup({
    result: (_req, { signal }) => {
      signal.addEventListener(
        'abort',
        () => {
          canceled = true;
          answer.resolve({ isAnswered: false, reason: 'aborted' });
        },
        { once: true },
      );
      started.resolve();
      return answer.promise;
    },
  });
  const batch = f.batch('second');
  await Promise.race([started.promise, batch.then(() => assert.fail('consultation never started'))]);
  await f.h.submit({ text: 'New work', turnId: 't1', origin: { kind: 'composer' } });
  assert.ok(canceled);
  assert.equal((await batch).additionalContext, undefined);
  assert.equal(rows(f.h).at(-1).outcome, 'skipped:user');
});

for (const phase of ['preflight', 'persistence']) {
  test(`a newer prompt during failure consultation ${phase} prevents advice attachment`, async () => {
    const f = await repeatedFailureSetup();
    const queued = () => f.h.submit({ text: 'New task', turnId: 't1', origin: { kind: 'composer' } });
    let intervened = false;
    if (phase === 'preflight') {
      f.h.messages(async () => {
        if (!intervened) {
          intervened = true;
          await queued();
        }
        return f.messages;
      });
    } else {
      const set = f.h.$.store.set;
      f.h.$.store.set = async (key, value) => {
        const written = await set(key, value);
        if (!intervened && key === 'consults:v1:s1' && value?.pending?.length) {
          intervened = true;
          await queued();
        }
        return written;
      };
    }
    assert.equal((await f.batch('second')).additionalContext, undefined);
    assert.ok(intervened);
    assert.equal(f.calls.completions.length, phase === 'preflight' ? 0 : 1);
    assert.ok(!f.h.loop().consultedFailures?.some((mark) => mark.advised));
  });
}

for (const mode of ['disabled', 'pinned']) {
  test(`a repeat from a ${mode} turn still settles a later normal escalation`, async () => {
    const f = await repeatedFailureSetup();
    assert.ok((await f.batch('second')).additionalContext);
    await f.run('t1', 1);
    await f.h.event('turn.complete', { turnId: 't1', isAborted: false });
    if (mode === 'disabled') {
      await press(f.h, 'tab-policy');
      await press(f.h, 'consultant-power');
      await new Promise(setImmediate);
    } else await f.h.event('command.run', { command: 'router', args: 'pin low' });
    f.messages.push(user('Continue fixing the test.'));
    await f.h.event('turn.start', { turnId: 't2', text: 'Continue fixing the test.' });
    await f.run('t2', 0, 'third');
    assert.equal(f.h.requests.at(-1).model, SONNET);
    f.fail('third');
    assert.equal((await f.batch('third')).additionalContext, undefined);
    await f.h.event('turn.complete', { turnId: 't2', isAborted: false });
    f.messages.push(user('Finish the fix.'));
    await f.h.event('turn.start', { turnId: 't3', text: 'Finish the fix.' });
    await f.run('t3', 0);
    assert.equal(f.h.requests.at(-1).model, OPUS);
    await f.h.event('turn.complete', { turnId: 't3', isAborted: false });
    assert.equal(rows(f.h).find((row) => row.outcome === 'advice')?.followup, 'switched');
    assert.equal(f.calls.completions.length, 1);
  });
}

test('a retry with the same diagnostic and a cosmetic command change does not consult again', async () => {
  const f = await repeatedFailureSetup();
  await f.batch('second');
  await f.run('t1', 1, 'third');
  f.fail('third', 'npm test ');
  assert.equal((await f.batch('third')).additionalContext, undefined);
  assert.equal(f.calls.completions.length, 1);
});

test('failure advice settles on a next-turn escalation and redraws the existing line', async () => {
  const f = await repeatedFailureSetup();
  await f.batch('second');
  await f.run('t1', 1, 'third');
  f.fail('third');
  await f.batch('third');
  await f.h.event('turn.complete', { turnId: 't1', isAborted: false });
  assert.equal(rows(f.h).at(-1).followup, 'pending');
  const line = f.h.mountComponent(
    'Placed',
    { plugin: f.h.$.plugin.name, id: 'rl-t1' },
    { surface: 'desktop', viewport: { columns: 120 } },
  );
  const words = async () => texts(await line()).join(' ');
  assert.match(await words(), /advice received/);
  f.messages.push(user('Continue the fix.'));
  await f.h.event('turn.start', { turnId: 't2', text: 'Continue the fix.' });
  await f.run('t2', 0);
  assert.equal(f.h.requests.at(-1).model, OPUS);
  await f.h.event('turn.complete', { turnId: 't2', isAborted: false });
  assert.equal(rows(f.h).at(-1).followup, 'switched');
  assert.match(await words(), /switched after advice/);
});

test('a failure preview respects the upcoming per-message effort hold', async () => {
  const f = await repeatedFailureSetup({
    engine: 'auto',
    autoPolicy: 'effort-first',
    version: '2.1.348',
    models: {
      sonnet: { efforts: ['high'] },
      opus: { efforts: ['medium', 'xhigh'] },
    },
  });
  assert.equal(f.h.requests[0].model, SONNET);
  assert.equal(f.h.requests[0].effort, 'high');
  assert.equal((await f.batch('second')).additionalContext, undefined);
  assert.equal(f.calls.completions.length, 0);
});

test('a pin while a late failure consultation is recorded cannot leave undelivered advice suppressing the failure', async () => {
  const f = await repeatedFailureSetup();
  const original = f.h.$.store.set;
  let intervened = false;
  f.h.$.store.set = async (key, value) => {
    const written = await original(key, value);
    if (!intervened && key === 'consults:v1:s1' && value?.pending?.length) {
      intervened = true;
      await f.h.event('command.run', { command: 'router', args: 'pin high' });
    }
    return written;
  };
  assert.equal((await f.batch('second')).additionalContext, undefined);
  assert.ok(intervened);
  assert.ok(!f.h.loop().consultedFailures?.some((one) => one.advised));
  assert.equal(rows(f.h).at(-1).outcome, 'failed:unattached');
  assert.equal(totals(f.h).advice, 0);
});

test('outcomes for failure advice stay pending until a repeat in a later turn switches', async () => {
  const f = await repeatedFailureSetup({ reviewEveryRequests: 1 });
  assert.ok((await f.batch('second')).additionalContext?.length);
  await f.run('t1', 1);
  await f.h.event('turn.complete', { turnId: 't1', isAborted: false });
  assert.equal(rows(f.h).at(-1).followup, 'pending');
  f.messages.push(user('Continue fixing it.'));
  await f.h.event('turn.start', { turnId: 't2', text: 'Continue fixing it.' });
  await f.run('t2', 0, 'third');
  f.fail('third');
  assert.equal((await f.batch('third')).additionalContext, undefined);
  for (let i = 1; i <= 5 && f.h.requests.at(-1).model === SONNET; i++) await f.run('t2', i);
  assert.equal(f.h.requests.at(-1).model, OPUS);
  await f.h.event('turn.complete', { turnId: 't2', isAborted: false });
  assert.equal(rows(f.h).at(-1).followup, 'switched');
  assert.equal(totals(f.h).held, 0);
  assert.equal(totals(f.h).switched, 1);
});

test('a failure consultation becomes held when its occurrence leaves the failure window', async () => {
  const f = await repeatedFailureSetup();
  await f.batch('second');
  await f.run('t1', 1);
  await f.h.event('turn.complete', { turnId: 't1', isAborted: false });
  assert.equal(rows(f.h).at(-1).followup, 'pending');
  f.messages.push(...Array.from({ length: 42 }, (_, i) => user(`Later message ${i}`)));
  await f.h.event('turn.complete', { turnId: 't2', isAborted: false });
  assert.equal(rows(f.h).at(-1).followup, 'held');
  assert.equal(totals(f.h).held, 1);
});

test('an aged pending consultation is unseen on a disabled resume', async () => {
  const first = await setup();
  await first.warm();
  await first.main();
  const led = first.h.preferences.get('consults:v1:s1');
  led.pending[0].at = Date.now() - RETAIN_MS - 2_000;
  const resumed = await setup({ enabled: false, preferences: first.h.preferences, state: new Map(first.h.state) });
  assert.equal(rows(resumed.h).at(-1).followup, 'unseen');
  assert.equal(totals(resumed.h).unseen, 1);
  assert.equal(totals(resumed.h).held + totals(resumed.h).switched, 0);
});

test('a consulted Table turn has review and end rows associated by turn ID', async () => {
  const { h, warm, main, setTier } = await setup({ reviewEveryRequests: 1 });
  await warm();
  await main('narrow');
  setTier('low');
  for (let i = 1; i <= 4; i++) await drain(h.step(routeStep('narrow', i)));
  await h.event('turn.complete', { turnId: 'narrow', isAborted: false });
  const list = h.preferences.get('decisions:v1:s1').rows;
  for (const kind of ['review', 'end']) assert.equal(list.findLast((row) => row.kind === kind)?.turnId, 'narrow');
});

test('the Policy preview resolves a high activity override', async () => {
  const { h, warm } = await setup({ activities: { code: { high: { model: 'fable', effort: 'xhigh' } } } });
  await warm();
  await press(h, 'tab-policy');
  const words = texts(await h.render()).join('\n');
  assert.match(words, /asks Fable/);
});

test('two consultations in one turn have separate Advice controls', async () => {
  const f = await setup();
  await f.warm();
  await f.main();
  const command = 'npm test';
  const diagnostic = 'Exit code 1\nFixture red.';
  await drain(
    f.h.step(routeStep('t1', 1), {
      stopReason: 'tool_use',
      chunks: [{ kind: 'tool', id: 'second', name: 'Bash', input: { command } }],
      usage: {
        model: SONNET,
        input_tokens: 150_000,
        output_tokens: 1,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      },
    }),
  );
  f.messages.push(
    tool('first', 'Bash', { command }),
    result('first', diagnostic, true),
    tool('edit', 'Edit', { file_path: '/fixture/project/src/x.mjs' }),
    result('edit', 'ok'),
    tool('second', 'Bash', { command }),
    result('second', diagnostic, true),
  );
  await f.h.event('classic.PostToolBatch', {
    session_id: 's1',
    tool_calls: [{ tool_use_id: 'second', tool_name: 'Bash', tool_response: diagnostic }],
  });
  const consults = rows(f.h).filter((row) => row.outcome === 'advice');
  assert.equal(consults.length, 2);
  const keys = controls(await f.h.render()).map((button) => button.key);
  for (const row of consults) assert.ok(keys.includes(`consultant-advice:${row.id}`));
  const first = `consultant-advice:${consults[0].id}`;
  const second = `consultant-advice:${consults[1].id}`;
  await byKey(await f.h.render(), first).props.onPress();
  assert.equal(byKey(await f.h.render(), first).props.label, 'Close');
  assert.equal(byKey(await f.h.render(), second).props.label, 'Advice');
});

test('a stale consultant power button cannot undo the value it already saved', async () => {
  const { h } = await setup();
  await press(h, 'tab-policy');
  const off = byKey(await h.render(), 'consultant-power');
  await off.props.onPress();
  // The terminal model invokes the asynchronous save but does not await its return.
  await new Promise(setImmediate);
  assert.equal(h.view().lastWrite.label, 'consultant on → off');
  await off.props.onPress();
  await new Promise(setImmediate);
  assert.equal(h.view().lastWrite.label, 'consultant on → off');
  assert.equal(
    [...h.preferences].find(([key]) => key.startsWith('project-routing:v1:'))?.[1].patch.consultant.enabled,
    false,
  );
});

test('a failed consultation leaves failure timing unchanged through review and escalation', async () => {
  const on = await repeatedFailureSetup({ reviewEveryRequests: 1, result: { isAnswered: false, reason: 'api-error' } });
  const off = await repeatedFailureSetup({ reviewEveryRequests: 1, enabled: false });
  for (const f of [on, off]) {
    await f.batch('second');
    for (let i = 1; i <= 4 && f.h.requests.at(-1).model === SONNET; i++) await f.run('t1', i);
  }
  assert.equal(off.h.requests.at(-1).model, OPUS);
  assert.deepEqual(
    on.h.requests.map((request) => request.model),
    off.h.requests.map((request) => request.model),
  );
  assert.equal(rows(on.h).at(-1).outcome, 'failed:error');
});

test('a consulted failure does not escalate when the next turn sees the same old occurrence', async () => {
  const f = await repeatedFailureSetup();
  await f.batch('second');
  await f.run('t1', 1);
  await f.h.event('turn.complete', { turnId: 't1', isAborted: false });
  f.messages.push(user('Continue the fix.'));
  await f.h.event('turn.start', { turnId: 't2', text: 'Continue the fix.' });
  await f.run('t2', 0, 'third');
  assert.equal(f.h.requests.at(-1).model, SONNET);
  f.fail('third');
  assert.equal((await f.batch('third')).additionalContext, undefined);
  assert.equal(f.calls.completions.length, 1);
});

for (const engine of ['table', 'auto']) {
  test(`${engine} consults once on the owned failure and moves if the same problem recurs`, async () => {
    const { h, calls, messages } = await setup({
      engine,
      models: { sonnet: { efforts: ['high'] } },
      reviewEveryRequests: 1,
    });
    const command = 'npm test';
    const diagnostic = 'Exit code 1\nFixture red.';
    const emit = (id) => (request) => ({
      stopReason: 'tool_use',
      chunks: [{ kind: 'tool', id, name: 'Bash', input: { command } }],
      usage: {
        model: request.model,
        input_tokens: 150_000,
        output_tokens: 200,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      },
    });
    const batch = (id) =>
      h.event('classic.PostToolBatch', {
        session_id: 's1',
        tool_calls: [{ tool_use_id: id, tool_name: 'Bash', tool_response: diagnostic }],
      });

    h.settings({ availableModels: ['sonnet', 'opus'] });
    const liveStep = (index) => ({ ...routeStep('t1', index), effort: 'high' });
    await h.event('turn.start', { turnId: 't1', text: 'Fix the test.' });
    await drain(h.step(liveStep(0), emit('second')));
    messages.push(
      tool('first', 'Bash', { command }),
      result('first', diagnostic, true),
      tool('edit', 'Edit', { file_path: '/fixture/project/src/example.js', new_string: 'return false;' }),
      result('edit', 'ok'),
      tool('second', 'Bash', { command }),
      result('second', diagnostic, true),
    );
    assert.equal((await batch('first')).additionalContext, undefined);
    const asked = await batch('second');
    assert.equal(calls.completions.length, 1, JSON.stringify({ route: h.loop().decision, rows: rows(h) }));
    assert.match(asked.additionalContext.at(-1), /fixture-advice-canary/);
    await drain(h.step(liveStep(1), emit('third')));
    assert.equal(h.requests.at(-1).model, SONNET);
    messages.push(tool('third', 'Bash', { command }), result('third', diagnostic, true));
    assert.equal((await batch('third')).additionalContext, undefined);
    await drain(h.step(liveStep(2)));
    // The consultation hook leaves escalation to the existing background review and its next continuation.
    assert.equal(h.requests.at(-1).model, SONNET);
    for (let i = 3; i <= 5 && h.requests.at(-1).model === SONNET; i++) await drain(h.step(liveStep(i)));
    assert.notEqual(h.requests.at(-1).model, SONNET);
    assert.equal(calls.completions.length, 1);
    await h.event('turn.complete', { turnId: 't1', isAborted: false });
    assert.equal(rows(h).at(-1).followup, 'switched');
    assert.equal(totals(h).switched, 1);
  });
}
