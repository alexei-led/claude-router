import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { compareRoutes } from '../lib/activity.mjs';
import { readMetrics } from '../lib/activity-stats.mjs';
import { defaultsFor, loadConfig, resolveRoute } from '../lib/config.mjs';
import { cacheState, coldWriteUsd, inputBounds } from '../lib/cost.mjs';
import { unpricedLine } from '../lib/display.mjs';
import { applyMode } from '../lib/modes.mjs';
import { applyRoutingPatch } from '../lib/project-routing.mjs';
import { profileLabel } from '../lib/providers.mjs';
import { traceConfig } from '../lib/replay-trace.mjs';
import { isSameModel } from '../lib/route.mjs';
import { compareReply } from '../lib/savings.mjs';
import { passReason, typeRoute } from '../lib/subagents.mjs';
import { controls, drain, harness, press, projectPatch, start, step, texts } from './harness.mjs';
import { eachRow } from './table.mjs';

test('a profile label names the config folder unless it is ~/.claude, then the provider unless it is Anthropic', () => {
  assert.equal(profileLabel('/home/a/.claude', '/home/a', 'anthropic'), null);
  assert.equal(profileLabel('/home/a/.claude/', '/home/a', 'anthropic'), null);
  assert.equal(profileLabel('/home/a/.claude', '/home/a', 'model-proxy'), 'model-proxy');
  assert.equal(profileLabel('/home/a/.claude-team', '/home/a', 'anthropic'), 'claude-team');
  assert.equal(profileLabel('/home/a/.claude-team/', '/home/a', 'model-proxy'), 'claude-team · model-proxy');
  assert.equal(profileLabel('/srv/work', undefined, 'anthropic'), 'work');
});

test('provider models match the documented modality and effort fixture', () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/provider-support.json', import.meta.url), 'utf8'));
  assert.match(fixture.checked, /^\d{4}-\d{2}-\d{2}$/);
  for (const provider of ['deepseek', 'zai', 'minimax', 'mimo', 'kimi'])
    for (const model of Object.values(loadConfig({ provider }).models)) {
      const { efforts, imageInput } = model;
      assert.deepEqual({ efforts, imageInput }, fixture.models[model.id.replace('[1m]', '')]);
      assert.ok(fixture.sources[provider].every((url) => url.startsWith('https://')));
    }
});

test('provider presets replace the Claude catalog, routes and subagent defaults', () => {
  for (const provider of ['deepseek', 'zai', 'minimax', 'mimo', 'kimi']) {
    const config = loadConfig({ provider });
    assert.equal(config.provider, provider);
    assert.ok(!Object.values(config.models).some((m) => m.id.startsWith('claude-')));
    assert.equal(config.cache.mode, 'automatic');
    for (const tier of ['micro', 'low', 'medium', 'high']) {
      const route = resolveRoute(config, tier);
      assert.ok(route.effort === null || config.models[route.model].efforts.includes(route.effort));
    }
    assert.ok(Object.hasOwn(config.models, config.subagents.light));
    assert.ok(Object.hasOwn(config.models, config.subagents.heavy));
    assert.equal(resolveRoute(config, 'high').effort, provider === 'mimo' ? null : 'max');
  }
  assert.equal(Object.keys(loadConfig({ provider: 'deepseek' }).models).length, 1);
});

test('provider presets route workflow agents by default, as the Claude defaults do', () => {
  const workflowAgent = {
    subagentType: 'general-purpose',
    provider: { plugin: 'engine', tier: 'core' },
    workflow: { runId: 'wf_1', agentIndex: 0 },
    fork: false,
  };
  for (const provider of ['anthropic', 'deepseek', 'zai', 'minimax', 'mimo', 'kimi']) {
    const config = loadConfig({ provider });
    assert.equal(passReason(config, workflowAgent), null, provider);
    assert.deepEqual(typeRoute(config, workflowAgent), { route: 'classify' }, provider);
  }
});

test('capability rank, not a price increase, orders models that declare strength', () => {
  const config = loadConfig({ provider: 'zai' });
  config.models.glm.output = 0.01;
  assert.equal(compareRoutes(config, { model: 'glm', effort: 'high' }, { model: 'flash', effort: 'high' }), 1);
});

test('context suffix is not another served model, but real versions remain distinct', () => {
  assert.equal(isSameModel('deepseek-flash[1m]', 'deepseek-flash'), true);
  assert.equal(isSameModel('glm-5.4', 'glm-5.4[1m]'), true);
  assert.equal(isSameModel('glm-5.4', 'glm-5.2'), false);
});

// Wednesday 02:00 UTC: DeepSeek's peak hours, at its list prices.
const PEAK = Date.UTC(2026, 10, 4, 2);

test('an automatic prefix cache with nothing held uses hit/miss bounds and has no write premium', () => {
  const config = loadConfig({ provider: 'deepseek' });
  const route = resolveRoute(config, 'high');
  const spec = config.models[route.model];
  const facts = { effort: 'high', models: {}, contextTokens: 1000 };
  const bounds = inputBounds(config, route, 1000, facts, PEAK);
  assert.equal(bounds.min, (spec.cacheRead * 1000) / 1e6);
  assert.equal(bounds.max, (spec.input * 1000) / 1e6);
  const afterMiss = inputBounds(
    config,
    route,
    1000,
    { ...facts, models: { 'deepseek-flash@max': { prefixTokens: 0, lastAt: PEAK } } },
    PEAK + 1,
  );
  assert.equal(afterMiss.min, bounds.min);
  assert.equal(coldWriteUsd(config, route.model, 1000, PEAK), bounds.max);
  // Never answered, or answered with no prompt held: it is not known to be warm.
  assert.equal(cacheState({ prefixTokens: 0, lastAt: 1000 }, 1000, config.cache), 'unknown');
});

test('automatic-cache comparisons do not fabricate another route cache hit rate', () => {
  const config = loadConfig({ provider: 'deepseek' });
  const model = config.models.flash.id;
  const usage = {
    model,
    input_tokens: 100,
    cache_read_input_tokens: 900,
    cache_creation_input_tokens: 0,
    output_tokens: 10,
  };
  const args = { usage, served: { model, effort: 'low' }, yours: { model, effort: 'max' }, ttl: '1h', now: PEAK };
  assert.equal(compareReply(config, null, args).reply, null);
  const same = compareReply(config, null, { ...args, yours: args.served }).reply;
  assert.ok(same);
  assert.equal(same.switchUsd, 0);
  assert.equal(
    same.routedUsd,
    (100 * config.models.flash.input + 900 * config.models.flash.cacheRead + 10 * config.models.flash.output) / 1e6,
  );
});

test('selected provider file is isolated, normalizes response IDs and stays selected for project preferences', async () => {
  const h = harness();
  h.env.set('CLAUDE_ROUTER_PROVIDER', 'deepseek');
  h.model('deepseek-flash[1m]');
  h.files.set('/fixture/team/deepseek-router.json', '{}');
  h.files.set('/fixture/team/router.json', '{"classifier":"ollama"}');
  await start(h);
  assert.equal(h.view().phase, 'ready');
  assert.equal(h.view().configPath, '/fixture/team/deepseek-router.json');
  h.env.set('CLAUDE_ROUTER_PROVIDER', 'zai');
  await h.event('command.run', { command: 'router', args: 'pin high' });
  await drain(
    h.step(
      { ...step, model: 'deepseek-flash[1m]' },
      {
        usage: {
          model: 'deepseek-flash',
          input_tokens: 100,
          cache_read_input_tokens: 800,
          cache_creation_input_tokens: 0,
          output_tokens: 10,
        },
      },
    ),
  );
  assert.equal(h.requests[0].model, 'deepseek-flash[1m]');
  assert.equal(h.requests[0].effort, 'max');
  assert.notEqual(h.loop().suspended, true);
  await h.event('command.run', { command: 'router', args: 'activities off' });
  assert.deepEqual(projectPatch(h), { activityRouting: 'off' });
  assert.equal(h.files.get('/fixture/team/deepseek-router.json'), '{}');
  assert.equal(h.files.get('/fixture/team/router.json'), '{"classifier":"ollama"}');
  assert.equal(h.files.has('/fixture/team/zai-router.json'), false);
});

test('missing, invalid or unsafe provider selections never fall back to router.json', async () => {
  for (const [provider, text] of [
    ['deepseek', null],
    ['deepseek', '{'],
    ['deepseek', '{"routes":{"low":{"model":"opus"}}}'],
    ['../outside', '{}'],
  ]) {
    const h = harness();
    h.env.set('CLAUDE_ROUTER_PROVIDER', provider);
    if (text !== null) h.files.set('/fixture/team/deepseek-router.json', text);
    await start(h);
    assert.equal(h.view().phase, 'unavailable', provider + text);
    await drain(h.step(step));
    assert.equal(h.requests[0].model, step.model);
    assert.equal(h.requests[0].effort, step.effort);
  }
});

test('known automatic-cache costs are not labelled unpriced when only the comparison is unavailable', async () => {
  const h = harness();
  h.env.set('CLAUDE_ROUTER_PROVIDER', 'deepseek');
  h.model('deepseek-flash[1m]');
  h.files.set('/fixture/team/deepseek-router.json', '{}');
  await start(h);
  await h.event('command.run', { command: 'router', args: 'pin high' });
  await drain(h.step({ ...step, model: 'deepseek-flash[1m]', effort: 'low' }));
  await h.event('turn.complete', { turnId: 't1' });
  const metrics = readMetrics(h.view().activityMetrics);
  assert.equal(metrics.unpriced.comparison, 1);
  assert.equal(metrics.unpriced.ttl, 0);
  assert.match(unpricedLine(metrics), /^Comparison unavailable:/);
  assert.ok(!unpricedLine(metrics).includes('Unpriced'));
  const end = (await h.event('command.run', { command: 'router', args: 'decisions' })).text;
  assert.match(end, /1 priced.*comparison unavailable 1/);
  assert.ok(!end.includes('unpriced comparison'));
});

test('provider pane clear inherits the active provider profile and identifies its file', async () => {
  const h = harness();
  h.env.set('CLAUDE_ROUTER_PROVIDER', 'zai');
  h.model('glm-5.3-flash[1m]');
  h.files.set('/fixture/team/zai-router.json', '{"routes":{"low":{"model":"glm","effort":"max"}}}');
  await start(h);
  assert.equal(h.view().phase, 'ready');
  const tree = await h.render();
  assert.ok(texts(tree).join('\n').includes('zai-router.json'));
  await press(h, 'tab-routes');
  await press(h, 'cell-tier-low');
  await press(h, 'route-low-effort', 'low');
  await press(h, 'save-routing');
  assert.deepEqual(projectPatch(h), { routes: { low: { effort: 'low' } } });
  await press(h, 'reset-routes');
  assert.deepEqual(projectPatch(h), {});
  await press(h, 'undo');
  assert.equal(JSON.parse(h.files.get('/fixture/team/zai-router.json')).routes.low.model, 'glm');
});

test('Anthropic seeds only inherited balanced base policy capabilities', () => {
  const config = loadConfig({ provider: 'anthropic' });
  assert.deepEqual(
    Object.fromEntries(Object.entries(config.models).map(([alias, model]) => [alias, model.capability])),
    {
      fable: {},
      opus: { medium: 2, high: 3, xhigh: 3 },
      sonnet: {},
      haiku: { medium: 0, high: 1 },
    },
  );
  assert.deepEqual(config.routes, {
    high: { model: 'opus', effort: 'high' },
    medium: { model: 'opus', effort: 'medium' },
    low: { model: 'haiku', effort: 'high' },
    micro: { model: 'haiku', effort: 'medium' },
  });
  for (const [tier, rank] of [
    ['micro', 0],
    ['low', 1],
    ['medium', 2],
    ['high', 3],
  ]) {
    const route = resolveRoute(config, tier);
    assert.equal(config.models[route.model].capability[route.effort], rank);
  }
  assert.equal(config.models.opus.capability.low, undefined);
  assert.equal(config.models.haiku.capability.low, undefined);
  for (const alias of ['haiku', 'opus']) {
    assert.equal(
      loadConfig({ userFile: { models: { [alias]: { id: 'custom-model' } } } }).models[alias].capability,
      undefined,
    );
    assert.deepEqual(
      loadConfig({ userFile: { models: { [alias]: { capability: {} } } } }).models[alias].capability,
      {},
    );
  }
});

test('other built-in presets leave all capabilities unknown', () => {
  for (const provider of ['deepseek', 'zai', 'minimax', 'mimo', 'kimi']) {
    for (const model of Object.values(loadConfig({ provider }).models)) {
      assert.deepEqual(model.capability, {}, `${provider}: ${model.id}`);
    }
  }
});

// Opus in a DeepSeek profile: in place of the preset's own model, or under another alias that a route or cell names.
const OPUS = { id: 'claude-opus-5-6', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] };
const swapped = (efforts = OPUS.efforts) => ({ models: { flash: { ...OPUS, efforts } } });
const withOther = (file = {}, efforts = OPUS.efforts) => ({
  models: { other: { ...loadConfig({ provider: 'deepseek' }).models.flash, ...OPUS, efforts } },
  ...file,
});
const partial = { routes: { high: { model: 'other' } } };

test("a preset's top effort follows the model that runs it, and a written max stays", async () => {
  const written = { routes: { high: { effort: 'max' } } };
  const docs = { activities: { docs: { high: { model: 'other' } } } };
  const code = { activities: { code: { medium: { model: 'other' } } } };
  const down = { mode: 'quality', tier: 'medium' };
  await eachRow(
    [
      { name: "the preset's own model", file: {}, expected: 'max' },
      { name: 'replaced id', file: swapped(), expected: 'xhigh' },
      { name: 'replaced id, built-in cell', file: swapped(), activity: 'code', tier: 'medium', expected: 'xhigh' },
      { name: 'no xhigh listed', file: swapped(['low', 'medium', 'high', 'max']), expected: 'high' },
      { name: 'only max listed', file: withOther(partial, ['max']), expected: 'max' },
      { name: 'no efforts listed', file: withOther(partial, []), expected: null },
      { name: 'partial route', file: withOther(partial), expected: 'xhigh' },
      { name: 'cell that inherits its tier', file: withOther(docs), activity: 'docs', expected: 'xhigh' },
      { name: 'local file cell', file: withOther(), patch: code, activity: 'code', tier: 'medium', expected: 'xhigh' },
      { name: 'stored route', file: withOther(), patch: partial, stored: true, expected: 'xhigh' },
      { name: 'quality takes the tier above', file: swapped(), ...down, expected: 'xhigh' },
      { name: 'written in the profile', file: { ...swapped(), ...written }, expected: 'max' },
      {
        name: 'written, quality takes the tier above',
        file: { ...swapped(['low', 'high', 'max']), ...written },
        ...down,
        expected: 'max',
      },
      { name: 'written in a stored patch', file: swapped(), patch: written, stored: true, expected: 'max' },
    ],
    (row) => row.name,
    ({ file, patch, stored = false, mode, activity = null, tier = 'high', expected }) => {
      let config = loadConfig({ provider: 'deepseek', userFile: file });
      if (patch) config = applyRoutingPatch(config, patch, stored);
      if (mode) config = applyMode(config, { mode, source: 'session' });
      assert.equal(resolveRoute(config, tier, activity).effort, expected);
      assert.equal(resolveRoute(traceConfig(config), tier, activity).effort, expected, 'replay');
    },
  );
});

test("a preset's top effort is stored by the pane and refused in a file a person writes", () => {
  const { effort } = defaultsFor('deepseek').routes.high;
  const base = loadConfig({ provider: 'deepseek' });
  for (const [at, patch] of [
    ['routes.high', { routes: { high: { effort } } }],
    ['activities.code.high', { activities: { code: { high: { effort } } } }],
  ]) {
    const refused = { message: `${at}.effort must be one of low, medium, high, xhigh, max or null` };
    assert.throws(() => loadConfig({ provider: 'deepseek', userFile: patch }), refused);
    assert.throws(() => applyRoutingPatch(base, patch), refused);
    assert.equal(resolveRoute(applyRoutingPatch(base, patch, true), 'high', 'code').effort, 'max');
  }
});

test('the Routes tab shows, saves and runs one effort on a built-in top route', async () => {
  const own = (tier, effort = 'low') => ({ activities: { code: { [tier]: { effort } } } });
  const docs = { activities: { docs: { high: { model: 'other' } } } };
  const [routeModel, routeMax] = [
    ['route-high-model', 'other'],
    ['route-high-effort', 'max'],
  ];
  const [cellModel, cellMax] = [
    ['activity-code-medium-model', 'other'],
    ['activity-code-medium-effort', 'max'],
  ];
  await eachRow(
    [
      { name: 'untouched', file: swapped(), shown: 'xhigh', saves: false },
      {
        name: 'the level it runs',
        file: swapped(),
        picks: [['route-high-effort', 'xhigh']],
        shown: 'xhigh',
        bar: 'xhigh (default)',
      },
      { name: "max on the preset's own model", file: {}, picks: [routeMax], shown: 'max', bar: 'max (default)' },
      { name: 'max', file: swapped(), picks: [routeMax], shown: 'max' },
      { name: 'model', file: withOther(), picks: [routeModel], shown: 'xhigh' },
      { name: 'model, then max', file: withOther(), picks: [routeModel, routeMax], shown: 'max' },
      { name: 'max, then model', file: withOther(), picks: [routeMax, routeModel], shown: 'max' },
      { name: 'model in a cell', file: withOther(), at: 'code-medium', picks: [cellModel], shown: 'xhigh' },
      { name: 'model, max in a cell', file: withOther(), at: 'code-medium', picks: [cellModel, cellMax], shown: 'max' },
      { name: 'max, model in a cell', file: withOther(), at: 'code-medium', picks: [cellMax, cellModel], shown: 'max' },
      {
        name: 'Restore default',
        file: { ...swapped(), ...own('medium') },
        at: 'code-medium',
        picks: [['activity-default-code-medium']],
        shown: 'xhigh',
      },
      {
        name: 'Restore default over a saved max',
        file: withOther(own('medium', 'max')),
        at: 'code-medium',
        picks: [['activity-default-code-medium']],
        shown: 'max',
        bar: 'max (default)',
      },
      {
        name: 'Restore default over a saved max, then model',
        file: withOther(own('medium', 'max')),
        at: 'code-medium',
        picks: [['activity-default-code-medium'], cellModel],
        shown: 'xhigh',
      },
      {
        name: 'model in a cell that uses its tier',
        file: withOther(own('high')),
        at: 'code-high',
        picks: [['activity-tier-code-high'], ['activity-code-high-model', 'other']],
        shown: 'xhigh',
      },
      {
        name: 'a partial cell follows its tier',
        file: withOther(docs),
        picks: [['route-high-effort', 'low'], ['cell-docs-high']],
        at: 'docs-high',
        shown: 'low',
      },
    ],
    (row) => row.name,
    async ({ file, at = 'tier-high', picks = [], shown, bar, saves = true }) => {
      const h = harness();
      h.env.set('CLAUDE_ROUTER_PROVIDER', 'deepseek');
      h.model('deepseek-flash[1m]');
      h.files.set('/fixture/team/deepseek-router.json', JSON.stringify(file));
      await start(h);
      const [row, tier] = at.split('-');
      const onTier = row === 'tier';
      const find = async (key) => controls(await h.render()).find((control) => control.key === key);
      const value = async () => (await find(onTier ? `route-${tier}-effort` : `activity-${at}-effort`)).value;
      await press(h, 'tab-routes');
      await press(h, picks[0]?.[0].startsWith('route-high') ? 'cell-tier-high' : `cell-${at}`);
      for (const pick of picks) await press(h, ...pick);
      assert.equal(await value(), shown, 'shown');
      assert.equal(Boolean(await find('save-routing')), saves, 'offers Save');
      if (!saves) return;
      if (bar)
        assert.ok(
          texts(await h.render()).some((text) => text.includes(bar)),
          'names the default',
        );
      await press(h, 'save-routing');
      const saved = loadConfig({ provider: 'deepseek', userFile: file });
      const route = resolveRoute(applyRoutingPatch(saved, projectPatch(h), true), tier, onTier ? null : row);
      assert.equal(route.effort, shown, 'runs');
      await press(h, 'tab-routes');
      await press(h, `cell-${at}`);
      assert.equal(await value(), shown, 'shown after Save');
    },
  );
});
