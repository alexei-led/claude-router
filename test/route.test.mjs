import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULTS, loadConfig, resolveRoute } from '../lib/config.mjs';
import { applyMode } from '../lib/modes.mjs';
import {
  canMoveUp,
  canTakeOver,
  cellForModel,
  chooseRoute,
  continueRoute,
  emptyLoop,
  isModelAllowed,
  isNativeFallback,
  nativeFacts,
  observedMove,
  observeResponse,
  prepareLoop,
  resetHistory,
} from '../lib/route.mjs';
import { advice as adviceOf, assistant, toolResult, user } from './helpers.mjs';
import { eachRow } from './table.mjs';

const now = 1_000_000;
const model = 'claude-haiku-5-5';
const context = {
  messages: [{ role: 'user', content: 'Do one small edit.' }],
  prompt: 'Do one small edit.',
  effort: 'medium',
  turnId: 't1',
  contextTokens: 10_000,
};
const tiny = {
  id: 'claude-haiku-4-5',
  input: 1,
  output: 5,
  cacheRead: 0.1,
  contextWindow: 200_000,
  billing: 'plan',
  efforts: [],
};
const SMALL_MICRO = loadConfig({ userFile: { models: { tiny }, routes: { micro: { model: 'tiny' } } } });
const advice = adviceOf('micro', { micro: 0.99, medium: 0.01 });
const input = (loop, overrides = {}, config = DEFAULTS) => ({
  facts: nativeFacts(config, loop, context),
  advice,
  pin: null,
  nativeModel: model,
  contextKnown: true,
  now,
  ...overrides,
});
const smallInput = (loop, overrides) => input(loop, overrides, SMALL_MICRO);
const usage = (overrides = {}) => ({
  model,
  input_tokens: 100,
  cache_read_input_tokens: 900,
  cache_creation_input_tokens: 200,
  output_tokens: 50,
  ...overrides,
});

test('a held incompatible pin preserves the eligible running route', () => {
  const sonnet = 'claude-sonnet-5-6';
  const kimi = { ...tiny, id: 'kimi-exclusive', requiresOwnHistory: true, contextWindow: 1_000_000 };
  const config = loadConfig({
    userFile: {
      models: { sonnet: { ...tiny, id: sonnet }, kimi },
      routes: { low: { model: 'sonnet' }, high: { model: 'kimi' } },
    },
  });
  const loop = {
    ...emptyLoop(config, model),
    lastRoute: 'low',
    route: { model: 'sonnet', effort: null },
    decision: { model: sonnet, tier: 'low', activity: null, route: { model: 'sonnet', effort: null } },
    held: { [kimi.id]: { error: 'overloaded', until: now + 300_000 } },
  };
  const selected = chooseRoute(config, loop, input(loop, { pin: 'high', nativeModel: model, advice: null })).decision;
  assert.equal(selected.model, sonnet);
  assert.equal(selected.route.model, 'sonnet');
});

test('failure escalation skips an incompatible stronger tier for the later compatible route', () => {
  const exclusive = { ...tiny, id: 'solo-exclusive', requiresOwnHistory: true };
  const sonnet = { ...tiny, id: 'claude-sonnet-5-6' };
  const opus = { ...tiny, id: 'claude-opus-5-6' };
  const config = loadConfig({
    userFile: {
      models: { sonnet, exclusive, opus },
      routes: { low: { model: 'sonnet' }, medium: { model: 'exclusive' }, high: { model: 'opus' } },
    },
  });
  const messages = [
    user('fix the tests'),
    assistant('running', ['Bash']),
    toolResult("Exit code 1\nnot ok 1 - login\n  error: 'unauthorized'\n", { isError: true }),
    assistant('editing', ['Edit']),
    toolResult('ok'),
    assistant('running again', ['Bash']),
    toolResult("Exit code 1\nnot ok 1 - login\n  error: 'unauthorized'\n", { isError: true }),
    user('continue'),
  ];
  const loop = {
    ...emptyLoop(config, model),
    lastRoute: 'low',
    route: { model: 'sonnet', effort: null },
    decision: { model: sonnet.id, tier: 'low', activity: null, route: { model: 'sonnet', effort: null } },
  };
  const facts = nativeFacts(config, loop, { ...context, messages });
  assert.ok(facts.failure);
  const decision = chooseRoute(config, loop, input(loop, { nativeModel: model, advice: null, facts }, config)).decision;
  assert.equal(decision.tier, 'high');
  assert.equal(decision.model, opus.id);

  const unrestricted = loadConfig({
    userFile: {
      models: { sonnet, exclusive: { ...exclusive, requiresOwnHistory: false }, opus },
      routes: { low: { model: 'sonnet' }, medium: { model: 'exclusive' }, high: { model: 'opus' } },
    },
  });
  const controlLoop = {
    ...emptyLoop(unrestricted, model),
    lastRoute: 'low',
    route: { model: 'sonnet', effort: null },
    decision: { model: sonnet.id, tier: 'low', activity: null, route: { model: 'sonnet', effort: null } },
  };
  const controlFacts = nativeFacts(unrestricted, controlLoop, { ...context, messages });
  const control = chooseRoute(
    unrestricted,
    controlLoop,
    input(controlLoop, { nativeModel: model, advice: null, facts: controlFacts }, unrestricted),
  ).decision;
  assert.equal(control.tier, 'medium');
});

test('context fitting skips an incompatible first fitting tier and uses the later compatible route', () => {
  const exclusive = { ...tiny, id: 'solo-exclusive', requiresOwnHistory: true, contextWindow: 1_000_000 };
  const config = loadConfig({
    userFile: {
      models: {
        haiku: { ...tiny, contextWindow: 200_000 },
        exclusive,
        sonnet: { ...tiny, id: 'claude-sonnet-5-6', contextWindow: 1_000_000 },
      },
      routes: {
        low: { model: 'haiku' },
        medium: { model: 'exclusive' },
        high: { model: 'sonnet' },
      },
    },
  });
  const loop = { ...emptyLoop(config, model), historyMeasured: true };
  const selected = chooseRoute(
    config,
    loop,
    input(
      loop,
      { nativeModel: model, pin: 'low', facts: nativeFacts(config, loop, { ...context, contextTokens: 300_000 }) },
      config,
    ),
  ).decision;
  assert.equal(selected.tier, 'high');
  assert.equal(selected.model, 'claude-sonnet-5-6');
});

test('switch comparison needs observed usage and preserves savings and added-cost scenarios', () => {
  const sonnet = 'claude-sonnet-5-6';
  const config = loadConfig({
    userFile: { models: { tiny }, routes: { micro: { model: 'tiny' }, low: { model: 'sonnet', effort: null } } },
  });
  const sonnetInput = (loop, overrides) => input(loop, { nativeModel: sonnet, ...overrides }, config);
  const initial = emptyLoop(config, sonnet);
  assert.equal(chooseRoute(config, initial, sonnetInput(initial)).decision.comparison, null);
  const observed = observeResponse(DEFAULTS, initial, {
    usage: usage({
      model: sonnet,
      input_tokens: 2000,
      cache_read_input_tokens: 140_000,
      cache_creation_input_tokens: 8000,
      output_tokens: 1500,
    }),
    requestedModel: sonnet,
    effort: 'medium',
    stopReason: 'end_turn',
    now,
  });
  const selected = chooseRoute(
    config,
    observed,
    sonnetInput(observed, {
      facts: nativeFacts(config, observed, { ...context, contextTokens: 151_500 }),
    }),
  );
  const comparison = selected.decision.comparison;
  assert.equal(comparison.candidate, 'micro');
  assert.equal(comparison.incumbent, 'low');
  assert.ok(comparison.minUsd < 0);
  assert.ok(comparison.maxUsd > 0);
  assert.equal(comparison.outputTokens, 1500);
  assert.equal(comparison.paybackTurns, 37);
});

test('a model without an output price still gets a finite input-only comparison', () => {
  const { output, ...inputOnly } = tiny;
  const config = loadConfig({ userFile: { models: { tiny: inputOnly }, routes: { micro: { model: 'tiny' } } } });
  const initial = emptyLoop(config, model);
  const observed = observeResponse(DEFAULTS, initial, {
    usage: usage({ input_tokens: 2000, cache_read_input_tokens: 140_000, cache_creation_input_tokens: 8000 }),
    requestedModel: model,
    effort: 'medium',
    stopReason: 'end_turn',
    now,
  });
  const facts = nativeFacts(config, observed, { ...context, contextTokens: 151_500 });
  const { comparison } = chooseRoute(config, observed, input(observed, { facts })).decision;
  assert.ok(Number.isFinite(comparison.minUsd) && Number.isFinite(comparison.maxUsd));
  assert.equal(comparison.paybackTurns, null);
});

test('native facts use engine turn ids and bounded prompt rather than tool output', () => {
  const facts = nativeFacts(DEFAULTS, emptyLoop(DEFAULTS, model), {
    ...context,
    prompt: 'x'.repeat(2000),
    messages: [{ role: 'user', content: [{ type: 'tool_result', content: 'PRIVATE_TOOL' }] }],
  });
  assert.equal(facts.turnKey, 't1');
  assert.equal(facts.prompt.length, DEFAULTS.context.maxTextChars);
  assert.equal(facts.pin, null);
  assert.equal(
    facts.turns.some((v) => v.text.includes('PRIVATE_TOOL')),
    false,
  );
});

test('fixing different tests keeps the route; repeating the same failure escalates', () => {
  const header =
    '> @alexeiled/claude-router@1.10.0 test\n' +
    '> node --test --test-timeout=8000 test/*.test.mjs experiments/mod-router/scripts/*.test.mjs\n\n';
  const failure = (name) => `Exit code 1\n${header}not ok 1 - ${name}\n  error: 'unauthorized'\n`;
  for (const [name, nextTest, tier, reason] of [
    ['progress to another test', 'logout', 'low', 'no-advice'],
    ['test name with a position', 'login at line 40', 'low', 'no-advice'],
    ['test name with different whitespace', 'login  at line 12', 'low', 'no-advice'],
    ['same failing test', 'login at line 12', 'medium', 'escalation'],
  ]) {
    const loop = emptyLoop(DEFAULTS, model);
    const facts = nativeFacts(DEFAULTS, loop, {
      ...context,
      messages: [
        user('fix the tests'),
        assistant('running', ['Bash']),
        toolResult(failure('login at line 12'), { isError: true }),
        assistant('editing', ['Edit']),
        toolResult('ok'),
        assistant('running again', ['Bash']),
        toolResult(failure(nextTest), { isError: true }),
        user('continue'),
      ],
    });
    const { decision } = chooseRoute(DEFAULTS, loop, input(loop, { facts, advice: null }));
    assert.deepEqual([decision.tier, decision.reason], [tier, reason], name);
    assert.equal(decision.escalated, reason === 'escalation', name);
  }
});

test('a new or reset history switches on one vote; a measured one waits for the streak', () => {
  const initial = emptyLoop(DEFAULTS, model);
  const observed = observeResponse(DEFAULTS, initial, { usage: usage(), requestedModel: model, effort: 'high', now });
  const up = adviceOf('medium', { medium: 0.95, low: 0.05 });
  for (const [name, config, loop, vote, expected] of [
    ['session start, down', DEFAULTS, initial, advice, ['micro', 'downgrade']],
    ['session start, up', DEFAULTS, initial, up, ['medium', 'upgrade']],
    ['measured, down', DEFAULTS, observed, advice, ['low', 'downgrade-pending']],
    ['measured, up', DEFAULTS, observed, up, ['low', 'upgrade-pending']],
    ['history reset', DEFAULTS, resetHistory(observed), advice, ['micro', 'downgrade']],
    ['rewind', DEFAULTS, prepareLoop({ ...observed, lastMessageCount: 8 }, 4), up, ['medium', 'upgrade']],
    ['into a smaller window', SMALL_MICRO, emptyLoop(SMALL_MICRO, model), advice, ['low', 'context-unknown']],
  ]) {
    const { decision } = chooseRoute(config, loop, input(loop, { advice: vote }, config));
    assert.deepEqual([decision.tier, decision.reason], expected, name);
  }
});

test('pins and tool continuations do not replace the automatic incumbent or add votes', () => {
  const loop = emptyLoop(DEFAULTS, model);
  const pinned = chooseRoute(DEFAULTS, loop, input(loop, { pin: 'high' }));
  assert.equal(pinned.decision.model, 'claude-opus-5-6');
  assert.equal(pinned.lastRoute, loop.lastRoute);
  const continued = continueRoute(DEFAULTS, pinned, {
    nativeModel: model,
    contextTokens: 11_000,
    contextKnown: true,
    effort: 'medium',
  });
  assert.equal(continued.decision.model, 'claude-opus-5-6');
  assert.equal(continued.state.turn, 1);
  const resumed = chooseRoute(DEFAULTS, continued, input(continued, { advice: null }));
  assert.equal(resumed.decision.model, model);
});

test('large and unknown contexts cannot be pinned into a smaller window', () => {
  const loop = emptyLoop(SMALL_MICRO, model);
  const large = chooseRoute(
    SMALL_MICRO,
    loop,
    smallInput(loop, { pin: 'micro', facts: nativeFacts(SMALL_MICRO, loop, { ...context, contextTokens: 589_000 }) }),
  );
  assert.equal(large.decision.model, model);
  assert.equal(large.decision.reason, 'context-fit');
  const unknown = chooseRoute(SMALL_MICRO, loop, smallInput(loop, { pin: 'micro', contextKnown: false }));
  assert.equal(unknown.decision.model, model);
  assert.equal(unknown.decision.reason, 'context-unknown');
});

test('large tool results trigger fit without another turn vote', () => {
  const loop = observeResponse(DEFAULTS, emptyLoop(SMALL_MICRO, model), {
    usage: usage(),
    requestedModel: model,
    effort: 'medium',
    now,
  });
  const small = chooseRoute(SMALL_MICRO, loop, smallInput(loop, { pin: 'micro' }));
  const large = continueRoute(SMALL_MICRO, small, {
    nativeModel: model,
    contextTokens: 300_000,
    contextKnown: true,
    effort: 'medium',
  });
  assert.equal(large.decision.model, model);
  assert.equal(large.decision.reason, 'context-fit');
  assert.equal(large.state.turn, small.state.turn);
});

test('a local estimate alone cannot downgrade a new or reset history into a smaller window', () => {
  const initial = emptyLoop(SMALL_MICRO, model);
  const observed = observeResponse(DEFAULTS, initial, {
    usage: usage(),
    requestedModel: model,
    effort: 'medium',
    now,
  });
  assert.equal(chooseRoute(SMALL_MICRO, observed, smallInput(observed, { pin: 'micro' })).decision.tier, 'micro');
  for (const loop of [initial, resetHistory(observed)]) {
    const selected = chooseRoute(SMALL_MICRO, loop, smallInput(loop, { pin: 'micro' }));
    assert.equal(selected.decision.model, model);
    assert.equal(selected.decision.reason, 'context-unknown');
  }
});

test('allowed models handle exact versions and alias narrowing', () => {
  const sonnet = 'claude-sonnet-5-6';
  for (const [id, allowed, expected] of [
    [sonnet, undefined, true],
    [sonnet, [], false],
    [sonnet, ['sonnet'], true],
    [sonnet, ['sonnet', 'claude-sonnet-4-5'], false],
    ['claude-haiku-4-5-20251001', ['claude-haiku-4-5'], true],
    ['custom.provider/model', ['custom.provider/model'], true],
    [sonnet, ['default'], true],
    ['claude-fable-5-2', ['claude-fable-5-2'], true],
    ['claude-fable-5-2', ['claude-fable-5-1'], false],
    ['claude-fable-5-2', ['fable'], true],
    [sonnet, 'invalid', false],
  ])
    assert.equal(isModelAllowed(id, allowed, sonnet), expected);
});

test('a conversation too full for every route keeps the native model and says the context is full', () => {
  const loop = emptyLoop(DEFAULTS, model);
  const full = { ...context, contextTokens: 900_000 };
  const result = chooseRoute(DEFAULTS, loop, input(loop, { facts: nativeFacts(DEFAULTS, loop, full) }));
  assert.deepEqual(
    [result.decision.tier, result.decision.model, result.decision.reason],
    [null, model, 'context-full'],
  );
});

test('a denied pin uses an allowed native model', () => {
  const loop = emptyLoop(DEFAULTS, model);
  const result = chooseRoute(DEFAULTS, loop, input(loop, { pin: 'high', availableModels: ['sonnet'] }));
  assert.equal(result.decision.model, model);
  assert.equal(result.decision.reason, 'model-unavailable');
});

test("a fallback to an unavailable route keeps the turn's activity or passes the session model through", () => {
  const sonnet = 'claude-sonnet-5-6';
  const withActivity = (choice, tier = 'low') => ({
    ...adviceOf(tier, { [tier]: 0.95, medium: 0.05 }),
    activity: { choice, probabilities: { [choice]: 0.95 } },
  });
  for (const [name, loop, overrides, expected] of [
    ['no activity answer', emptyLoop(DEFAULTS, model), {}, [null, null, sonnet, 'medium', 'model-unavailable']],
    ['a pin', emptyLoop(DEFAULTS, model), { pin: 'high' }, [null, null, sonnet, 'medium', 'model-unavailable']],
    [
      'another activity',
      emptyLoop(DEFAULTS, sonnet),
      { advice: withActivity('explore') },
      [null, null, sonnet, 'medium', 'model-unavailable'],
    ],
    [
      'the same activity',
      emptyLoop(DEFAULTS, sonnet),
      { advice: withActivity('code', 'high') },
      ['low', 'code', sonnet, 'high', 'model-unavailable'],
    ],
  ]) {
    const { decision } = chooseRoute(
      DEFAULTS,
      loop,
      input(loop, { nativeModel: sonnet, availableModels: ['sonnet'], ...overrides }),
    );
    assert.deepEqual(
      [decision.tier, decision.activity, decision.model, decision.effort, decision.reason],
      expected,
      name,
    );
  }
});

test('an unknown context also blocks smaller windows in the fallback search', () => {
  const loop = emptyLoop(SMALL_MICRO, model);
  const result = chooseRoute(SMALL_MICRO, loop, smallInput(loop, { contextKnown: false, availableModels: ['tiny'] }));
  assert.equal(result.decision.tier, null);
  assert.equal(result.decision.model, model);
});

test('observations count cached input only and never merge different dated snapshots', () => {
  const observed = observeResponse(DEFAULTS, emptyLoop(DEFAULTS, model), {
    usage: usage(),
    requestedModel: model,
    effort: 'medium',
    now,
  });
  // Haiku 5.5 keeps one cache across efforts; a provider that splits it keys each effort.
  assert.equal(observed.models[model].prefixTokens, 1100);
  assert.equal(observed.lastRequest.tokens, 1200);
  const split = observeResponse({ ...DEFAULTS, effortSplitsCache: true }, emptyLoop(DEFAULTS, model), {
    usage: usage(),
    requestedModel: model,
    effort: 'medium',
    now,
  });
  assert.deepEqual(Object.keys(split.models), [`${model}@medium`]);
  const dated = observeResponse(DEFAULTS, observed, {
    usage: usage({ model: 'claude-haiku-4-5-20251001' }),
    requestedModel: 'claude-haiku-4-5',
    effort: null,
    now,
  });
  assert.equal(dated.resolutions['claude-haiku-4-5'], 'claude-haiku-4-5-20251001');
  const moved = observeResponse(DEFAULTS, dated, {
    usage: usage({ model: 'claude-haiku-4-5-20270101' }),
    requestedModel: 'claude-haiku-4-5',
    effort: null,
    now,
  });
  assert.equal(Object.hasOwn(moved.resolutions, 'claude-haiku-4-5'), false);
  assert.equal(Object.hasOwn(moved.models, 'claude-haiku-4-5-20270101'), false);
});

test('the last request keeps the effort it ran at, unknown for a substitute model', () => {
  for (const [name, effort, served, expected] of [
    ['a named effort', 'max', model, 'max'],
    ['a numeric effort', 4000, model, 4000],
    ['no effort', null, model, null],
    ['an unset effort', undefined, model, null],
    ['a substitute model', 'max', 'claude-sonnet-5-6', null],
  ]) {
    const observed = observeResponse(DEFAULTS, emptyLoop(DEFAULTS, model), {
      usage: usage({ model: served }),
      requestedModel: model,
      effort,
      now,
    });
    assert.equal(observed.lastRequest.effort, expected, name);
  }
});

test('incomplete usage cannot erase the last context measurement', () => {
  const loop = { ...emptyLoop(DEFAULTS, model), lastRequest: { tokens: 700_000, outputTokens: 10 } };
  for (const u of [
    usage({ input_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }),
    usage({ input_tokens: -1 }),
  ]) {
    assert.equal(
      observeResponse(DEFAULTS, loop, { usage: u, requestedModel: model, effort: null, now }).lastRequest.tokens,
      700_000,
    );
  }
});

test('rewind clears votes and warmth but retains the context floor', () => {
  const loop = {
    ...emptyLoop(DEFAULTS, model),
    models: { seen: {} },
    lastMessageCount: 20,
    lastRequest: { tokens: 700_000, outputTokens: 50 },
    state: { turn: 10, votes: [{ tier: 'high' }], holdUntilTurn: 12 },
  };
  for (const result of [prepareLoop(loop, 10), resetHistory(loop)]) {
    assert.equal(result.turnId, loop.turnId);
    assert.deepEqual(result.models, {});
    assert.deepEqual(result.state.votes, []);
    assert.equal(result.lastRequest.tokens, 700_000);
    assert.equal(result.generation, 1);
  }
});

test('window-exceeded responses latch the model without a retry', () => {
  const loop = observeResponse(DEFAULTS, emptyLoop(SMALL_MICRO, model), {
    usage: usage(),
    requestedModel: model,
    effort: 'medium',
    now,
  });
  const failed = observeResponse(DEFAULTS, loop, {
    usage: null,
    requestedModel: 'claude-haiku-4-5',
    effort: null,
    stopReason: 'model_context_window_exceeded',
    now,
  });
  const result = chooseRoute(SMALL_MICRO, failed, smallInput(failed, { pin: 'micro' }));
  assert.equal(result.decision.model, model);
  assert.equal(result.decision.reason, 'model-unavailable');
});

test('isNativeFallback: a model the router neither saw nor chose is an engine fallback', () => {
  const routed = { engineModel: 'claude-sonnet-5-6', decision: { model: 'claude-haiku-4-5' } };
  for (const [name, loop, served, fallback] of [
    ['the engine model again', routed, 'claude-sonnet-5-6', false],
    ['the routed model echoed', routed, 'claude-haiku-4-5', false],
    ['a dated snapshot of the routed model', routed, 'claude-haiku-4-5-20251001', false],
    ['a third model', routed, 'claude-opus-5-6', true],
    ['a suspended loop', { ...routed, suspended: true }, 'claude-sonnet-5-6', true],
    ['nothing known yet', {}, 'claude-opus-5-6', false],
  ])
    assert.equal(isNativeFallback(loop, served), fallback, name);
});

test('cellForModel searches base routes first, and activity overrides only in on mode', () => {
  const custom = { userFile: { activities: { review: { high: { model: 'sonnet', effort: 'max' } } } } };
  for (const [mode, id, file, expected] of [
    ['off', 'claude-sonnet-5-6', {}, null],
    ['on', 'claude-sonnet-5-6', {}, { tier: 'low', activity: 'code' }],
    ['on', model, {}, { tier: 'low', activity: null }],
    ['on', 'claude-opus-5-6', {}, { tier: 'medium', activity: null }],
    ['on', 'gpt-x', {}, null],
    ['on', 'claude-sonnet-5-6', { baselineTier: 'high', ...custom.userFile }, { tier: 'high', activity: 'review' }],
  ]) {
    const config = loadConfig({ userFile: { ...file, activityRouting: mode } });
    assert.deepEqual(cellForModel(config, id), expected, `${mode} ${id}`);
    const loop = emptyLoop(config, id);
    assert.deepEqual(
      [loop.lastRoute, loop.lastActivity],
      [expected?.tier ?? config.baselineTier, expected?.activity ?? null],
      `${mode} ${id} loop`,
    );
  }
});

test('a tool continuation keeps the activity and fits the context through its route', () => {
  const config = loadConfig({
    userFile: { activityRouting: 'on', models: { tiny }, activities: { code: { low: { model: 'tiny' } } } },
  });
  const decision = { tier: 'low', activity: 'code', reason: 'activity-up', model: tiny.id, effort: null };
  const loop = { ...emptyLoop(config, model), decision };
  const go = (contextTokens) =>
    continueRoute(config, loop, { nativeModel: model, contextTokens, contextKnown: true, effort: 'medium' }).decision;
  assert.deepEqual(go(20_000), decision);
  const grown = go(300_000);
  assert.deepEqual(
    [grown.tier, grown.activity, grown.model, grown.effort, grown.reason],
    ['medium', 'code', 'claude-opus-5-6', 'medium', 'context-fit'],
  );
  const unavailable = continueRoute(config, loop, {
    nativeModel: model,
    contextTokens: 20_000,
    contextKnown: true,
    availableModels: ['sonnet'],
    effort: 'medium',
  }).decision;
  assert.deepEqual([unavailable.tier, unavailable.activity, unavailable.model], [null, null, model]);
});

test("a route the context outgrows moves up the activity's routes; an unknown context returns to the running cell", () => {
  const config = loadConfig({
    userFile: { activityRouting: 'on', models: { tiny }, activities: { code: { low: { model: 'tiny' } } } },
  });
  const label = { choice: 'code', probabilities: { code: 0.95, uncertain: 0.05 } };
  const loop = observeResponse(DEFAULTS, emptyLoop(config, model), {
    usage: usage(),
    requestedModel: model,
    effort: 'medium',
    now,
  });
  const large = { facts: nativeFacts(config, loop, { ...context, contextTokens: 300_000 }) };
  for (const [name, overrides, expected] of [
    ['fits', {}, ['low', 'code', 'activity-up', 'claude-haiku-4-5']],
    ['too large for the override', large, ['medium', 'code', 'context-fit', 'claude-opus-5-6']],
    ['unknown context', { contextKnown: false }, ['low', null, 'context-unknown', model]],
  ]) {
    const vote = adviceOf('low', { low: 0.99 });
    const { decision } = chooseRoute(
      config,
      loop,
      input(loop, { advice: { ...vote, activity: label }, ...overrides }, config),
    );
    assert.deepEqual([decision.tier, decision.activity, decision.reason, decision.model], expected, name);
  }
});

test('a turn moves up to the route its own tool calls show, never down, and not when pinned or off', () => {
  const on = loadConfig({ userFile: {} });
  const off = loadConfig({ userFile: { activityRouting: 'off' } });
  const routed = (config, activity, pinned = false) => ({
    ...emptyLoop(config, model),
    lastRoute: 'medium',
    lastActivity: activity,
    decision: { tier: 'medium', activity, model, effort: 'high', reason: 'activity-down', pinned },
  });
  for (const [name, config, loop, observed, expected] of [
    ['ops edits code', on, routed(on, 'ops'), 'code', ['code', 'claude-opus-5-6', 'medium', 'activity-up']],
    ['ops only runs commands', on, routed(on, 'ops'), 'ops', ['ops', model, 'high', 'activity-down']],
    ['ops only reads', on, routed(on, 'ops'), 'read', ['ops', model, 'high', 'activity-down']],
    ['pinned turn', on, routed(on, 'ops', true), 'code', ['ops', model, 'high', 'activity-down']],
    ['activity routing off', off, routed(off, 'ops'), 'code', ['ops', model, 'high', 'activity-down']],
  ]) {
    const facts = nativeFacts(config, loop, context);
    const { decision } = observedMove(config, loop, { observed, facts, contextKnown: true, now });
    assert.deepEqual([decision.activity, decision.model, decision.effort, decision.reason], expected, name);
  }
});

test('a step looks for a move up only where some activity runs a stronger route at its tier', () => {
  const up = (tier, activity) =>
    canMoveUp(DEFAULTS, { tier, activity, route: resolveRoute(DEFAULTS, tier, activity) }, 'medium');
  assert.deepEqual([up('low', 'explore'), up('low', null), up('low', 'code')], [true, true, false]);
});

test('an observed move to a smaller window waits for a measured context, as a routed turn does', () => {
  const config = loadConfig({
    userFile: { models: { tiny: { ...tiny, strength: 2 } }, activities: { code: { medium: { model: 'tiny' } } } },
  });
  const loop = {
    ...emptyLoop(config, model),
    lastRoute: 'medium',
    lastActivity: 'ops',
    decision: { tier: 'medium', activity: 'ops', model, effort: 'high', reason: 'activity-down', pinned: false },
  };
  const facts = nativeFacts(config, loop, context);
  for (const [name, contextKnown, measured, expected] of [
    ['measured', true, true, 'claude-haiku-4-5'],
    ['context unknown', false, true, model],
    ['history not measured', true, false, model],
  ]) {
    const { decision } = observedMove(
      config,
      { ...loop, historyMeasured: measured },
      { observed: 'code', facts, contextKnown, now },
    );
    assert.equal(decision.model, expected, name);
  }
});

test('the first response a loop serves starts the dwell and the verification window', () => {
  const initial = { ...emptyLoop(DEFAULTS, model), lastMessageCount: 40, historyCursor: 40 };
  const first = observeResponse(DEFAULTS, initial, { usage: usage(), requestedModel: model, effort: 'high', now });
  assert.deepEqual(first.switchedAt, { requests: 1, messageCount: 40, historyCursor: 40, cursorDomain: 'normalized' });
  const same = observeResponse(
    DEFAULTS,
    { ...first, lastMessageCount: 42 },
    { usage: usage(), requestedModel: model, effort: 'high', now },
  );
  assert.deepEqual(same.switchedAt, { requests: 1, messageCount: 40, historyCursor: 40, cursorDomain: 'normalized' });
});

test('a shortened history invalidates normalized evidence cursors and keeps the dwell', () => {
  const loop = {
    ...emptyLoop(DEFAULTS, model),
    lastMessageCount: 200,
    requests: 30,
    switchedAt: { requests: 25, messageCount: 180 },
    observedFrom: 190,
  };
  for (const [name, count, expected] of [
    ['compaction', 20, [{ requests: 25, messageCount: 20, historyCursor: null, cursorDomain: null }, null]],
    ['growth', 210, [{ requests: 25, messageCount: 180 }, 190]],
  ]) {
    const next = prepareLoop(loop, count);
    assert.deepEqual([next.switchedAt, next.observedFrom], expected, name);
  }
  assert.equal(prepareLoop({ ...loop, switchedAt: null }, 20).switchedAt, null);
});

test('routing turned on for a model no tier routes to keeps it running: failures never escalate to a weaker route', () => {
  const fable = 'claude-fable-5-2';
  const cost = applyMode(DEFAULTS, { mode: 'cost', source: 'session' });
  const failure = "Exit code 1\nnot ok 1 - login\n  error: 'unauthorized'\n";
  const messages = [
    user('fix the tests'),
    assistant('running', ['Bash']),
    toolResult(failure, { isError: true }),
    assistant('editing', ['Edit']),
    toolResult('ok'),
    assistant('running again', ['Bash']),
    toolResult(failure, { isError: true }),
    user('continue'),
  ];
  // Routing was off while Fable served the session; the loop saw its replies.
  const loop = observeResponse(DEFAULTS, emptyLoop(DEFAULTS, fable), {
    usage: usage({ model: fable, cache_read_input_tokens: 350_000 }),
    requestedModel: fable,
    effort: 'xhigh',
    stopReason: 'tool_use',
    now,
  });
  const facts = nativeFacts(cost, loop, { ...context, messages, effort: 'xhigh', contextTokens: 353_000 });
  assert.ok(facts.failure);
  const sameTask = { continuation: 0.86 };
  for (const [name, answer, reason] of [
    ['no classifier answer', null, 'no-advice'],
    ['an uncertain answer on the running task', adviceOf('uncertain', { uncertain: 0.3 }, sameTask), 'downgrade-held'],
  ]) {
    const { decision } = chooseRoute(cost, loop, input(loop, { facts, advice: answer, nativeModel: fable }, cost));
    assert.deepEqual([decision.model, decision.effort, decision.reason], [fable, 'xhigh', reason], name);
    assert.equal(decision.escalated, false, name);
  }
});

const OPUS = 'claude-opus-5-6';
const heldOpus = (until = now + 300_000) => ({
  ...emptyLoop(DEFAULTS, OPUS),
  held: { [OPUS]: { error: 'overloaded', until } },
});
const opusInput = (loop, overrides = {}) =>
  input(loop, { nativeModel: OPUS, advice: adviceOf('medium', { medium: 0.97, high: 0.03 }), ...overrides });

test('a held-out model routes the turn to the nearest route on another model until the hold ends', () =>
  eachRow(
    [
      ['the nearest tier', now + 300_000, {}, ['low', 'claude-haiku-5-5', 'high', 'model-held', false]],
      [
        'the activity’s nearest route',
        now + 300_000,
        {
          advice: {
            ...adviceOf('medium', { medium: 0.97, high: 0.03 }),
            activity: { choice: 'code', probabilities: { code: 0.95 } },
          },
        },
        ['low', 'claude-sonnet-5-6', 'high', 'model-held', false],
      ],
      ['a pinned turn', now + 300_000, { pin: 'high' }, ['low', 'claude-haiku-5-5', 'high', 'model-held', true]],
      ['an ended hold', now, {}, ['medium', OPUS, 'medium', 'same-tier', false]],
    ],
    ([name]) => name,
    ([, until, overrides, expected]) => {
      const loop = heldOpus(until);
      const result = chooseRoute(DEFAULTS, loop, opusInput(loop, overrides));
      const { tier, model, effort, reason, pinned } = result.decision;
      assert.deepEqual([tier, model, effort, reason, Boolean(pinned)], expected);
      if (reason === 'model-held' && !pinned)
        assert.deepEqual([result.lastRoute, result.route], [loop.lastRoute, loop.route]);
    },
  ));

const holdOpusUntil = (loop, until) => ({ ...loop, held: { [OPUS]: { error: 'overloaded', until } } });

test('a hold keeps mid-turn moves off the held model until it ends', () => {
  const routed = {
    ...emptyLoop(DEFAULTS, model),
    lastRoute: 'medium',
    lastActivity: 'ops',
    decision: { tier: 'medium', activity: 'ops', model, effort: 'high', reason: 'activity-down', pinned: false },
  };
  const facts = nativeFacts(DEFAULTS, routed, context);
  const fitted = (tinyModel, extra, until) => {
    const config = loadConfig({ userFile: { models: { tiny: tinyModel }, routes: { low: { model: 'tiny' } } } });
    const decision = { tier: 'low', activity: null, route: { model: 'tiny' }, model: tiny.id, effort: null };
    const loop = holdOpusUntil({ ...emptyLoop(config, model), decision }, until);
    const next = continueRoute(config, loop, {
      nativeModel: model,
      contextTokens: 20_000,
      contextKnown: true,
      effort: 'medium',
      now,
      ...extra,
    }).decision;
    return [next.tier, next.model];
  };
  for (const [until, moved, outgrown, images] of [
    [now + 300_000, ['ops', model], ['micro', model], ['micro', model]],
    [now, ['code', OPUS], ['medium', OPUS], ['high', OPUS]],
  ]) {
    const name = until === now ? 'ended' : 'held';
    const loop = holdOpusUntil(routed, until);
    const { decision } = observedMove(DEFAULTS, loop, { observed: 'code', facts, contextKnown: true, now });
    assert.deepEqual([decision.activity, decision.model], moved, `${name}: tool calls edit code`);
    assert.deepEqual(fitted(tiny, { contextTokens: 300_000 }, until), outgrown, `${name}: outgrown window`);
    assert.deepEqual(fitted({ ...tiny, imageInput: false }, { hasImages: true }, until), images, `${name}: images`);
  }
});

test('an escalation a hold turned away still escalates on the same failure once the hold ends', () => {
  const failure = "Exit code 1\nnot ok 1 - login\n  error: 'unauthorized'\n";
  const messages = [
    user('fix the tests'),
    assistant('running', ['Bash']),
    toolResult(failure, { isError: true }),
    assistant('editing', ['Edit']),
    toolResult('ok'),
    assistant('running again', ['Bash']),
    toolResult(failure, { isError: true }),
    user('continue'),
  ];
  const failing = (loop, at) =>
    input(loop, { facts: nativeFacts(DEFAULTS, loop, { ...context, messages }), advice: null, now: at });
  const loop = holdOpusUntil(emptyLoop(DEFAULTS, model), now + 300_000);
  const during = chooseRoute(DEFAULTS, loop, failing(loop, now));
  assert.deepEqual([during.decision.tier, during.decision.model, during.decision.reason], ['low', model, 'model-held']);
  const after = chooseRoute(DEFAULTS, during, failing(during, now + 300_000));
  assert.deepEqual([after.decision.tier, after.decision.model, after.decision.reason], ['medium', OPUS, 'escalation']);
});

test('a failure no stronger route can use is followed by no downgrade until a check passes', () => {
  const failure = "Exit code 1\nnot ok 1 - login\n  error: 'unauthorized'\n";
  const failed = [
    user('fix the tests'),
    assistant('running', ['Bash']),
    toolResult(failure, { isError: true }),
    assistant('editing', ['Edit']),
    toolResult('ok'),
    assistant('running again', ['Bash']),
    toolResult(failure, { isError: true }),
  ];
  const check = { type: 'tool_use', id: 'check', name: 'Bash', input: { command: 'npm test' } };
  const passed = [
    ...failed,
    { role: 'assistant', content: [check] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'check', content: 'ok' }] },
  ];
  const activityOf = (choice) => choice && { activity: { choice, probabilities: { [choice]: 0.95 } }, sameGoal: 'no' };
  const top = { model: 'opus', effort: 'xhigh' };
  const sonnet = { model: 'sonnet', effort: 'high' };
  const tiers = loadConfig({ userFile: { routes: { medium: top, high: top } } });
  const rebased = loadConfig({ userFile: { routes: { medium: sonnet, high: sonnet } } });
  const cheap = { ...GLM, billing: 'plan', strength: 5 };
  const stronger = loadConfig({
    userFile: {
      models: { cheap },
      routes: { medium: top, high: top },
      activities: { code: { medium: { model: 'cheap' } } },
    },
  });
  for (const [name, config, choice, messages, expected, activity] of [
    ['a tier', tiers, 'low', failed, ['medium', OPUS, 'downgrade-held']],
    ['the tier’s own cheaper route', rebased, 'medium', failed, ['medium', OPUS, 'downgrade-held']],
    ['a tier after a passed check', tiers, 'low', passed, ['low', 'claude-haiku-5-5', 'downgrade']],
    ['a stronger route that costs less', stronger, 'medium', failed, ['medium', GLM.id, 'activity-up'], 'code'],
  ]) {
    const loop = {
      ...emptyLoop(config, OPUS),
      lastRoute: 'medium',
      route: top,
      requests: 10,
      historyMeasured: false,
      switchedAt: { requests: 0, messageCount: 0, historyCursor: 0, cursorDomain: 'normalized' },
    };
    const facts = nativeFacts(config, loop, { ...context, messages });
    assert.ok(facts.failure, name);
    const { decision } = chooseRoute(
      config,
      loop,
      input(
        loop,
        { facts, advice: { ...adviceOf(choice, { [choice]: 0.97 }), ...activityOf(activity) }, nativeModel: OPUS },
        config,
      ),
    );
    assert.deepEqual([decision.tier, decision.model, decision.reason], expected, name);
    assert.equal(decision.state.escalatedSignature, null, `${name}: the failure stays for a stronger route`);
  }
});

// Sonnet ran medium before a mode change made the configured medium route Opus; no classifier answer moves it.
test('a route kept apart from its tier’s configured route keeps running unless it is held', () => {
  for (const [held, expected] of [
    [undefined, 'claude-sonnet-5-6'],
    [{ error: 'overloaded', until: now + 300_000 }, OPUS],
  ]) {
    const loop = {
      ...emptyLoop(DEFAULTS, OPUS),
      route: { model: 'sonnet', effort: 'high' },
      held: held && { 'claude-sonnet-5-6': held },
    };
    const during = chooseRoute(DEFAULTS, loop, opusInput(loop, { advice: null }));
    const after = chooseRoute(DEFAULTS, during, opusInput(during, { advice: null, now: now + 300_000 }));
    assert.deepEqual(
      [during.decision.model, during.decision.reason, after.decision.model],
      [expected, 'no-advice', expected],
    );
  }
});

test('a real reply from a held model drops its hold and streak; an empty or substituted reply keeps them', () => {
  const hold = { kind: 'availability', error: 'overloaded', since: now - 600_000, until: now - 300_000, streak: 2 };
  const loop = { ...emptyLoop(DEFAULTS, model), held: { [model]: hold } };
  const reply = (extra = {}, usageOver = {}) =>
    observeResponse(DEFAULTS, loop, {
      usage: usage({ model, ...usageOver }),
      requestedModel: model,
      effort: 'medium',
      stopReason: 'end_turn',
      now,
      ...extra,
    });
  assert.deepEqual(reply().held, {});
  assert.deepEqual(reply({ usage: null }).held, { [model]: hold });
  assert.deepEqual(reply({}, { model: 'claude-sonnet-5-6' }).held, { [model]: hold });
  assert.equal(
    observeResponse(DEFAULTS, emptyLoop(DEFAULTS, model), {
      usage: usage({ model }),
      requestedModel: model,
      effort: 'medium',
      stopReason: 'end_turn',
      now,
    }).held,
    undefined,
  );
});

const GLM = {
  id: 'glm-5.4[1m]',
  input: 1,
  output: 2,
  cacheRead: 0.1,
  contextWindow: 1_000_000,
  billing: 'credits',
  efforts: ['high', 'max'],
};
const KIMI = { ...GLM, id: 'kimi-k3.1-pro[1m]', requiresOwnHistory: true };
const chained = (userFile) => loadConfig({ userFile: { models: { glm: GLM }, ...userFile } });
const FALLBACKS = chained({ fallbacks: { opus: ['glm@max', 'sonnet'] } });
const planHold = (until = now + 300_000) => ({ kind: 'window', error: 'rate_limit', since: now, until, streak: 1 });
const standInDecision = (config, loop, overrides) => {
  const facts = nativeFacts(config, loop, context);
  return chooseRoute(config, loop, {
    ...opusInput(loop, { facts, ...overrides }),
  });
};

test('a fallback target in no tier stands in for the held-out model and its continuation, then routing returns', () => {
  const loop = heldOpus();
  const result = standInDecision(FALLBACKS, loop);
  const { decision } = result;
  assert.deepEqual(
    [decision.tier, decision.model, decision.effort, decision.reason, decision.fallback],
    ['medium', GLM.id, 'max', 'model-held', { from: 'opus', step: 1, of: 2 }],
  );
  assert.deepEqual(decision.route, { model: 'glm', effort: 'max' });
  assert.equal(result.route, loop.route);
  assert.equal(result.lastRoute, loop.lastRoute);
  const continued = continueRoute(FALLBACKS, result, {
    nativeModel: OPUS,
    contextTokens: 20_000,
    contextKnown: true,
    effort: 'medium',
    now: now + 1000,
  });
  assert.deepEqual(
    [continued.decision.model, continued.decision.effort, continued.decision.reason],
    [GLM.id, 'max', 'model-held'],
  );
  const after = standInDecision(FALLBACKS, result, { now: now + 300_000 }).decision;
  assert.deepEqual([after.tier, after.model, after.fallback], ['medium', OPUS, undefined]);
});

test('a bare chain entry runs at the source’s effort, clamped to what the target supports', () => {
  const loop = heldOpus();
  for (const [target, model, effort] of [
    ['sonnet', 'claude-sonnet-5-6', 'medium'],
    ['glm', GLM.id, 'high'],
  ]) {
    const { decision } = standInDecision(chained({ fallbacks: { opus: [target] } }), loop);
    assert.deepEqual(
      [decision.model, decision.effort, decision.route],
      [model, effort, { model: target, effort: null }],
    );
  }
});

// A bare entry never carries a held GLM's, Kimi's, DeepSeek's or MiniMax's `max` to another family.
for (const [source, entry, target, effort] of [
  ['glm', 'opus', OPUS, 'xhigh'],
  ['glm', 'opus@max', OPUS, 'max'],
  ['glm', 'flash', 'deepseek-flash[1m]', 'max'],
  ['opus', 'sonnet', 'claude-sonnet-5-6', 'max'],
])
  test(`a held ${source}@max route falls back to ${entry} at ${effort}`, () => {
    const config = chained({
      models: { glm: GLM, flash: { ...GLM, id: 'deepseek-flash[1m]' } },
      routes: { medium: { model: source, effort: 'max' } },
      fallbacks: { [source]: [entry] },
    });
    const held = config.models[source].id;
    const loop = { ...emptyLoop(config, OPUS), held: { [held]: { error: 'overloaded', until: now + 300_000 } } };
    const { decision } = standInDecision(config, loop);
    assert.deepEqual([decision.model, decision.effort, decision.reason], [target, effort, 'model-held']);
  });

test('a pinned turn keeps its tier and the stand-in runs it', () => {
  const loop = heldOpus();
  const { decision } = standInDecision(FALLBACKS, loop, { pin: 'high' });
  assert.deepEqual(
    [decision.pinned, decision.tier, decision.model, decision.reason],
    [true, 'high', GLM.id, 'model-held'],
  );
});

test('an account hold skips every model of the account, the chain’s source included, until it ends', () => {
  const config = chained({ fallbacks: { opus: ['sonnet', 'haiku', 'glm@high'] } });
  const run = (until) =>
    standInDecision(config, emptyLoop(config, OPUS), { accountHolds: { plan: planHold(until) } }).decision;
  const during = run(now + 300_000);
  assert.deepEqual(
    [during.model, during.reason, during.fallback],
    [GLM.id, 'model-held', { from: 'opus', step: 3, of: 3 }],
  );
  assert.deepEqual([run(now).model, run(now).fallback], [OPUS, undefined]);
  const sonnet = chained({ fallbacks: { sonnet: ['glm@high'] }, routes: { medium: { model: 'sonnet' } } });
  const source = standInDecision(sonnet, emptyLoop(sonnet, 'claude-sonnet-5-6'), {
    accountHolds: { plan: planHold() },
  }).decision;
  assert.deepEqual([source.tier, source.model], ['medium', GLM.id]);
});

test('a chain skips a target that cannot run this turn, to the next one', () =>
  eachRow(
    [
      ['not allowed in the session', {}, { availableModels: ['opus', 'sonnet'] }],
      ['sent too much context this turn', {}, { loop: { ineligible: [GLM.id] } }],
      ['held out itself', {}, { loop: { held: { [GLM.id]: { error: 'overloaded', until: now + 60_000 } } } }],
      ['takes no images', { imageInput: false }, { facts: { hasImages: true } }],
      ['has a window the context fills', { contextWindow: 100_000 }, { facts: { contextTokens: 95_000 } }],
    ],
    ([name]) => name,
    ([, glm, change]) => {
      const config = chained({ models: { glm: { ...GLM, ...glm } }, fallbacks: { opus: ['glm@max', 'sonnet'] } });
      const held = heldOpus();
      const loop = { ...held, ...change.loop, held: { ...held.held, ...change.loop?.held } };
      const facts = { ...nativeFacts(config, loop, context), ...change.facts };
      const { decision } = standInDecision(config, loop, { availableModels: change.availableModels, facts });
      assert.deepEqual([decision.model, decision.fallback], ['claude-sonnet-5-6', { from: 'opus', step: 2, of: 2 }]);
    },
  ));

// Between two steps of a turn with images: a held text-only model takes its chain, and a session model that reads no
// images does not take the turn while a tier can.
test('a move between two steps keeps the held model’s chain and the images readable', () => {
  const blind = { ...GLM, imageInput: false };
  const haiku = 'claude-haiku-5-5';
  const running = (config, alias, tier, extra = {}) => ({
    ...emptyLoop(config, OPUS),
    decision: { tier, activity: null, model: config.models[alias].id, route: { model: alias, effort: null } },
    ...extra,
  });
  const held = { [GLM.id]: { error: 'overloaded', until: now + 300_000 } };
  const chain = chained({
    models: { glm: blind },
    fallbacks: { glm: ['haiku'] },
    routes: { medium: { model: 'glm' } },
  });
  const small = chained({
    models: { glm: blind, haiku: { contextWindow: 200_000 } },
    fallbacks: { glm: ['sonnet'] },
    routes: { low: { model: 'haiku' }, medium: { model: 'glm' }, high: { model: 'glm' } },
  });
  const native = chained({ models: { glm: blind } });
  for (const [name, config, loop, change, expected] of [
    ['a held text-only model', chain, running(chain, 'glm', 'medium', { held }), {}, [haiku, 'model-held']],
    [
      'a window outgrown onto a held tier',
      small,
      running(small, 'haiku', 'low', { held }),
      { contextTokens: 170_000 },
      ['claude-sonnet-5-6', 'model-held'],
    ],
    [
      'a model that left availableModels',
      native,
      running(native, 'opus', 'high'),
      { nativeModel: GLM.id, availableModels: [GLM.id, haiku] },
      [haiku, 'model-unavailable'],
    ],
  ]) {
    const { decision } = continueRoute(config, loop, {
      nativeModel: OPUS,
      contextTokens: 10_000,
      contextKnown: true,
      effort: 'medium',
      hasImages: true,
      now,
      ...change,
    });
    assert.deepEqual([decision.model, decision.reason], expected, name);
  }
});

test('a chain skips a smaller window while the context is unmeasured', () => {
  const small = chained({
    models: { glm: { ...GLM, contextWindow: 200_000 } },
    fallbacks: { opus: ['glm', 'sonnet'] },
  });
  const loop = { ...heldOpus(), historyMeasured: true };
  assert.equal(standInDecision(small, loop, { contextKnown: false }).decision.model, 'claude-sonnet-5-6');
  assert.equal(standInDecision(small, { ...loop, historyMeasured: false }).decision.model, 'claude-sonnet-5-6');
  assert.equal(standInDecision(small, loop).decision.model, small.models.glm.id);
});

test('with no chain, or every target skipped, a held model falls to the nearest tier', () => {
  for (const [name, config, loop] of [
    ['every target skipped', chained({ fallbacks: { opus: ['glm@max'] } }), { ...heldOpus(), ineligible: [GLM.id] }],
    ['no chain for this model', chained({ fallbacks: { sonnet: ['glm'] } }), heldOpus()],
  ]) {
    const { decision } = standInDecision(config, loop);
    assert.deepEqual(
      [decision.tier, decision.model, decision.reason, decision.fallback],
      ['low', 'claude-haiku-5-5', 'model-held', undefined],
      name,
    );
  }
});

test('a stand-in under the cold-write cap goes first, and one over it runs when no other can', () => {
  const sonnet = 'claude-sonnet-5-6';
  const haiku = 'claude-haiku-5-5';
  const credits = { billing: 'credits' };
  // 600,000 tokens write cold for about $2.40 on Sonnet, over the default $2 cap, and for less on Haiku.
  const dear = (userFile) => loadConfig({ userFile: { models: { sonnet: credits }, ...userFile } });
  const none = (fallbacks) =>
    loadConfig({ userFile: { models: { sonnet: credits, haiku: credits }, policy: { cashCapUsd: 0 }, fallbacks } });
  const big = { ...context, contextTokens: 600_000 };
  const warm = { prefixTokens: 600_000, lastAt: now - 1000, ttl: '1h', requests: 0 };
  return eachRow(
    [
      ['the next chain entry', dear({ fallbacks: { opus: ['sonnet', 'haiku'] } }), {}, [haiku, 2, null]],
      ['the nearest tier', dear({ fallbacks: { opus: ['sonnet'] } }), {}, [haiku, undefined, null]],
      ['the first chain entry when all are over', none({ opus: ['sonnet', 'haiku'] }), {}, [sonnet, 1, 2.4]],
      ['the nearest tier when all are over and there is no chain', none({}), {}, [haiku, undefined, 0.6]],
      ['a warm cache', dear({ fallbacks: { opus: ['sonnet'] } }), { [sonnet]: warm }, [sonnet, 1, null]],
      // A ping renewed half of the prefix: only the other half is a cold write, and only that is told.
      [
        'a partly renewed cache over the cap',
        none({ opus: ['sonnet'] }),
        { [sonnet]: { ...warm, prefixTokens: 300_000, restAt: now - 3_600_000 } },
        [sonnet, 1, 1.2],
      ],
    ],
    ([name]) => name,
    ([, config, models, expected]) => {
      const loop = { ...heldOpus(), models };
      const start = standInDecision(config, loop, { facts: nativeFacts(config, loop, big) });
      const read = ({ model, reason, fallback, overCapUsd = null }) => {
        assert.equal(reason, 'model-held');
        return [model, fallback?.step, overCapUsd && Math.round(overCapUsd * 100) / 100];
      };
      assert.deepEqual(read(start.decision), expected, 'at the start');
      const running = {
        ...loop,
        decision: { tier: 'medium', activity: null, route: { model: 'opus', effort: 'medium' }, model: OPUS },
      };
      const { decision } = continueRoute(config, running, {
        nativeModel: OPUS,
        contextTokens: 600_000,
        contextKnown: true,
        effort: 'medium',
        now,
      });
      assert.deepEqual(read(decision), expected, 'mid-turn');
    },
  );
});

test('an over-cap write is told once: a later step or an observed move does not repeat it', () => {
  const credits = { billing: 'credits' };
  const config = loadConfig({
    userFile: {
      activityRouting: 'on',
      models: { sonnet: credits, haiku: credits },
      activities: { code: { medium: { model: 'sonnet', effort: 'high' } } },
      fallbacks: { opus: ['sonnet@low'] },
      policy: { cashCapUsd: 0.5 },
    },
  });
  const facts = nativeFacts(config, heldOpus(), { ...context, contextTokens: 600_000 });
  const started = standInDecision(config, heldOpus(), { facts });
  assert.equal(Math.round(started.decision.overCapUsd * 100) / 100, 2.4);
  const warm = { prefixTokens: 600_000, lastAt: now - 1000, ttl: '1h', requests: 0 };
  const loop = { ...started, historyMeasured: true, models: { 'claude-sonnet-5-6': warm } };
  const step = { nativeModel: OPUS, contextTokens: 600_000, contextKnown: true, effort: 'medium', now };
  const next = continueRoute(config, loop, step).decision;
  assert.deepEqual([next.model, next.overCapUsd], [started.decision.model, undefined]);
  const observing = { observed: 'code', facts: { ...facts, models: loop.models }, contextKnown: true, now };
  const moved = observedMove(config, loop, observing).decision;
  assert.deepEqual([moved.reason, moved.effort, moved.overCapUsd], ['activity-up', 'high', undefined]);
});

test('the cap reads the cache of the effort a keyword sends, not the one the chain names', () => {
  const config = {
    ...loadConfig({
      userFile: { models: { sonnet: { billing: 'credits' } }, fallbacks: { opus: ['sonnet@medium', 'haiku'] } },
    }),
    effortSplitsCache: true,
  };
  const warm = { prefixTokens: 600_000, lastAt: now - 1000, ttl: '1h', requests: 0 };
  const loop = { ...heldOpus(), models: { 'claude-sonnet-5-6@medium': warm } };
  const facts = nativeFacts(config, loop, { ...context, contextTokens: 600_000 });
  const modelOf = (keyword) => standInDecision(config, loop, { facts, keyword }).decision.model;
  assert.deepEqual([modelOf(null), modelOf('morethink')], ['claude-sonnet-5-6', 'claude-haiku-5-5']);
  const running = (keyword) => ({
    ...loop,
    decision: { tier: 'medium', activity: null, route: { model: 'opus', effort: 'medium' }, model: OPUS, keyword },
  });
  const step = { nativeModel: OPUS, contextTokens: 600_000, contextKnown: true, effort: 'medium', now };
  const midTurn = (keyword) => continueRoute(config, running(keyword), step).decision.model;
  assert.deepEqual([midTurn(undefined), midTurn('morethink')], ['claude-sonnet-5-6', 'claude-haiku-5-5']);
});

test('the nearest tier never switches into a model that reads only its own history', () => {
  const config = loadConfig({
    userFile: { models: { kimi: KIMI }, routes: { low: { model: 'kimi', effort: 'high' } } },
  });
  const loop = heldOpus();
  const { decision } = standInDecision(config, loop);
  assert.deepEqual([decision.tier, decision.model, decision.reason], ['micro', 'claude-haiku-5-5', 'model-held']);
});

test('a held model that reads only its own history gets no stand-in, and returns when its hold ends', () => {
  const config = loadConfig({
    userFile: { models: { kimi: KIMI }, routes: { low: { model: 'kimi', effort: 'high' } } },
  });
  const held = { ...emptyLoop(config, KIMI.id), held: { [KIMI.id]: { error: 'overloaded', until: now + 300_000 } } };
  const decideKimi = (at) =>
    chooseRoute(
      config,
      held,
      input(held, { nativeModel: KIMI.id, advice: adviceOf('low', { low: 0.97, medium: 0.03 }), now: at }, config),
    ).decision;
  assert.deepEqual(
    [decideKimi(now).tier, decideKimi(now).model, decideKimi(now).reason],
    [null, KIMI.id, 'model-held'],
  );
  assert.deepEqual([decideKimi(now + 300_000).tier, decideKimi(now + 300_000).model], ['low', KIMI.id]);
});

test('an account hold keeps a turn’s own tool calls off the models it covers, and a turn with every model held stays', () => {
  const routed = {
    ...emptyLoop(DEFAULTS, model),
    lastRoute: 'medium',
    lastActivity: 'ops',
    decision: { tier: 'medium', activity: 'ops', model, effort: 'high', reason: 'activity-down', pinned: false },
  };
  const facts = nativeFacts(DEFAULTS, routed, context);
  const accountHolds = { plan: planHold() };
  const moved = observedMove(DEFAULTS, routed, { observed: 'code', facts, contextKnown: true, accountHolds, now });
  assert.equal(moved, routed);
  const config = loadConfig({ userFile: { models: { tiny }, routes: { low: { model: 'tiny' } } } });
  const tiny200 = { tier: 'low', activity: null, route: { model: 'tiny' }, model: tiny.id, effort: null };
  const continued = continueRoute(
    config,
    { ...emptyLoop(config, model), decision: tiny200 },
    {
      nativeModel: model,
      contextTokens: 300_000,
      contextKnown: true,
      effort: 'medium',
      accountHolds,
      now,
    },
  ).decision;
  assert.deepEqual([continued.tier, continued.model, continued.route], [null, model, null]);
});

const heldUntil = (id) => ({ [id]: { error: 'overloaded', until: now + 300_000 } });
const continueInput = (overrides) => ({
  nativeModel: OPUS,
  contextTokens: 20_000,
  contextKnown: true,
  effort: 'medium',
  now,
  ...overrides,
});

test('a held-out source with no cell to stand in does not retry the held route', () => {
  const kimiLow = loadConfig({
    userFile: { models: { kimi: KIMI }, routes: { low: { model: 'kimi', effort: 'high' } } },
  });
  const kimiCells = loadConfig({
    userFile: {
      models: { kimi: KIMI },
      routes: { micro: { model: 'kimi' }, low: { model: 'kimi' }, high: { model: 'kimi' } },
    },
  });
  for (const [config, held, native, expected] of [
    [kimiLow, KIMI.id, OPUS, [OPUS, 'model-held']],
    [kimiCells, OPUS, KIMI.id, [KIMI.id, 'model-held']],
  ]) {
    const loop = { ...emptyLoop(config, native), held: heldUntil(held) };
    const advice = adviceOf(held === KIMI.id ? 'low' : 'medium', { low: 0.97, medium: 0.97 });
    const { decision } = chooseRoute(config, loop, input(loop, { nativeModel: native, advice }, config));
    assert.deepEqual([decision.model, decision.reason], expected, held);
    const continued = continueRoute(config, { ...loop, decision }, continueInput({ nativeModel: native })).decision;
    assert.equal(continued.model, expected[0], held);
  }
});

const THREE_WAY = loadConfig({
  userFile: {
    models: { glm: GLM, kimi: KIMI },
    routes: { medium: { model: 'opus', effort: 'medium' }, low: { model: 'sonnet', effort: 'high' } },
    fallbacks: { opus: ['glm@high'] },
  },
});
const runningOpus = (config, held) => ({
  ...emptyLoop(config, OPUS),
  held,
  decision: {
    tier: 'medium',
    activity: null,
    route: { model: 'opus', effort: 'medium' },
    model: OPUS,
    effort: 'medium',
  },
});

test('a continuation whose model became held takes the source’s chain first', () => {
  const loop = runningOpus(THREE_WAY, heldUntil(OPUS));
  const { decision } = continueRoute(THREE_WAY, loop, continueInput({ nativeModel: 'claude-haiku-5-5' }));
  assert.deepEqual([decision.model, decision.reason, decision.fallback?.step], [GLM.id, 'model-held', 1]);
});

test('a continuation whose model became held skips a smaller window while the context is unmeasured', () => {
  const config = loadConfig({
    userFile: {
      models: { glm: { ...GLM, contextWindow: 200_000 } },
      routes: { medium: { model: 'opus', effort: 'medium' }, low: { model: 'sonnet', effort: 'high' } },
      fallbacks: { opus: ['glm@high'] },
    },
  });
  const loop = { ...runningOpus(config, heldUntil(OPUS)), historyMeasured: true };
  const native = { nativeModel: 'claude-haiku-5-5' };
  const unknown = continueRoute(config, loop, continueInput({ ...native, contextKnown: false })).decision;
  assert.equal(unknown.model, 'claude-sonnet-5-6');
  const unmeasured = continueRoute(config, { ...loop, historyMeasured: false }, continueInput(native)).decision;
  assert.equal(unmeasured.model, 'claude-sonnet-5-6');
  assert.equal(continueRoute(config, loop, continueInput(native)).decision.model, GLM.id);
});

// A native decision has no tier or route to read the running window from: it is the session model's.
test('a stand-in takes over a native decision only when the session model’s window is known or measured', () => {
  for (const [native, contextKnown, takes] of [
    [OPUS, false, true],
    ['claude-unlisted-1', false, false],
    ['claude-unlisted-1', true, true],
  ]) {
    const loop = {
      ...emptyLoop(THREE_WAY, OPUS),
      historyMeasured: true,
      decision: { tier: null, activity: null, route: null, model: native, effort: 'medium' },
    };
    const input = continueInput({ nativeModel: native, contextKnown });
    assert.equal(canTakeOver(THREE_WAY, loop, GLM.id, input), takes, `${native} ${contextKnown}`);
  }
});

test('a continuation whose model became held takes the nearest tier that runs, not a held session model', () => {
  const config = loadConfig({ userFile: { routes: { low: { model: 'sonnet', effort: 'high' } } } });
  const held = { ...heldUntil(OPUS), ...heldUntil('claude-haiku-5-5') };
  const loop = runningOpus(config, held);
  const { decision } = continueRoute(config, loop, continueInput({ nativeModel: 'claude-haiku-5-5' }));
  assert.deepEqual([decision.model, decision.reason], ['claude-sonnet-5-6', 'model-held']);
});

test('a continuation whose model can no longer run takes the nearest tier that runs, not a held session model', () => {
  const loop = { ...runningOpus(THREE_WAY, heldUntil('claude-haiku-5-5')), ineligible: [OPUS] };
  const { decision } = continueRoute(THREE_WAY, loop, continueInput({ nativeModel: 'claude-haiku-5-5' }));
  assert.deepEqual(
    [decision.model, decision.reason, decision.fallback],
    ['claude-sonnet-5-6', 'model-unavailable', undefined],
  );
});

test('a continuation with nothing else to run takes no router route rather than retrying the held model', () => {
  const config = chained({});
  const held = { ...heldUntil(OPUS), ...heldUntil('claude-haiku-5-5') };
  const { decision } = continueRoute(
    config,
    runningOpus(config, held),
    continueInput({ nativeModel: 'claude-haiku-5-5' }),
  );
  assert.equal(decision.model, 'claude-haiku-5-5');
  assert.equal(decision.route, null);
});

test('a keyword turn keeps the policy state as a pin does, and an effort keyword keeps the session effort', () => {
  const loop = emptyLoop(DEFAULTS, model);
  const keyed = chooseRoute(DEFAULTS, loop, input(loop, { keyword: 'maxthink' }));
  assert.equal(keyed.decision.tier, 'high');
  assert.deepEqual(keyed.state, { ...loop.state, turn: loop.state.turn + 1 });
  const config = loadConfig({ userFile: { routes: { micro: { model: 'haiku', effort: null } } } });
  const session = emptyLoop(config, model);
  const kept = chooseRoute(config, session, input(session, { keyword: 'morethink' }, config));
  assert.deepEqual([kept.decision.tier, kept.decision.effort], ['micro', 'medium']);
});

const SMALL_EFFORTS = loadConfig({
  userFile: {
    models: { small: { ...tiny, efforts: ['low', 'medium', 'high'] } },
    routes: { micro: { model: 'small', effort: 'low' } },
  },
});

test('a keyword turn that outgrows its window mid-turn keeps the keyword’s effort move', () => {
  const loop = { ...emptyLoop(SMALL_EFFORTS, model), lastRoute: 'micro', historyMeasured: true };
  const keyed = chooseRoute(SMALL_EFFORTS, loop, input(loop, { keyword: 'morethink' }, SMALL_EFFORTS));
  assert.deepEqual([keyed.decision.model, keyed.decision.effort], ['claude-haiku-4-5', 'medium']);
  const fitted = continueRoute(SMALL_EFFORTS, keyed, {
    nativeModel: model,
    contextTokens: 300_000,
    contextKnown: true,
    effort: 'medium',
    now,
  });
  assert.deepEqual(
    [fitted.decision.model, fitted.decision.effort, fitted.decision.reason],
    [model, 'xhigh', 'context-fit'],
  );
});

test('with the context unmeasured, a keyword never sends a smaller window than the route running', () => {
  const running = { model: 'haiku', effort: 'high' };
  const loop = {
    ...emptyLoop(SMALL_EFFORTS, model),
    lastRoute: 'micro',
    route: running,
    historyMeasured: false,
    decision: {
      tier: 'micro',
      model,
      effort: 'high',
      route: running,
      activity: null,
      floorActivity: null,
      pinned: false,
      reason: 'same-tier',
    },
  };
  const keyed = chooseRoute(
    SMALL_EFFORTS,
    loop,
    input(loop, { keyword: 'nothink', contextKnown: false }, SMALL_EFFORTS),
  );
  assert.deepEqual([keyed.decision.model, keyed.decision.reason], [model, 'context-unknown']);
});

test('downgrade evidence needs a valid normalized cursor, not the engine’s message counts', () => {
  const config = loadConfig({ userFile: { policy: { minDwellRequests: 0 } } });
  const messages = [
    user('task'),
    { role: 'assistant', content: [{ type: 'tool_use', id: 'check', name: 'Bash', input: { command: 'npm test' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'check' }] },
  ];
  const loop = { ...emptyLoop(config, model), requests: 10 };
  const allowed = (switchedAt) => nativeFacts(config, { ...loop, switchedAt }, { ...context, messages }).downAllowed;
  const at = { requests: 1, messageCount: 115, historyCursor: 1, cursorDomain: 'normalized' };
  assert.equal(allowed(at), true);
  for (const bad of [{ historyCursor: null, cursorDomain: null }, { historyCursor: -1 }])
    assert.equal(allowed({ ...at, ...bad }), false, JSON.stringify(bad));
  // A switch the loop saw itself has no normalized snapshot yet.
  const seen = observeResponse(DEFAULTS, emptyLoop(DEFAULTS, model), {
    usage: usage(),
    requestedModel: model,
    effort: 'high',
    now,
  });
  assert.equal(seen.switchedAt.cursorDomain, null);
  assert.equal(nativeFacts(DEFAULTS, seen, { ...context, messages: [user('task')] }).downAllowed, false);
});

test('history reset retains saved pin and fallback dwell while invalidating their cursors', () => {
  const loop = {
    ...emptyLoop(DEFAULTS, model),
    auto: {
      savedPin: { switchedAt: { requests: 7, messageCount: 50, historyCursor: 40, cursorDomain: 'normalized' } },
      fallback: { switchedAt: { requests: 8, messageCount: 60, historyCursor: 45, cursorDomain: 'normalized' } },
    },
  };
  const reset = resetHistory(loop);
  assert.deepEqual(reset.auto.savedPin.switchedAt, {
    requests: 7,
    messageCount: 50,
    historyCursor: null,
    cursorDomain: null,
  });
  assert.deepEqual(reset.auto.fallback.switchedAt, {
    requests: 8,
    messageCount: 60,
    historyCursor: null,
    cursorDomain: null,
  });
});
