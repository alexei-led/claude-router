import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULTS, loadConfig } from '../lib/config.mjs';
import {
  activityDetailLines,
  bar,
  cardRoute,
  classifierStatus,
  formatTokens,
  missingCredentials,
  missingText,
  modeLever,
  modelName,
  percentPair,
  reasonNamesActivity,
  routeLabel,
  shortRoute,
  sparkline,
  storeAgreementLine,
  unpricedLine,
  usageMetrics,
  whyText,
} from '../lib/display.mjs';
import { limitTone } from '../lib/ui/tokens.mjs';

test('unknown metrics stay unknown and zero is a real reading', () => {
  assert.equal(formatTokens(null), 'unknown');
  assert.equal(formatTokens(0), '0');
  assert.equal(bar(null, 100).percent, null);
  assert.equal(bar(0, 100).percent, 0);
  assert.equal(bar(200, 100).percent, 200);
  assert.equal(bar(200, 100).text.length, 16);
});

test('a small-window model is measured against its own window, not the native session model', () => {
  const config = loadConfig({
    userFile: {
      models: {
        haiku: {
          id: 'claude-haiku-4-5',
          input: 1,
          output: 5,
          cacheRead: 0.1,
          longContext: null,
          contextWindow: 200_000,
          efforts: [],
        },
      },
    },
  });
  const metrics = usageMetrics(
    config,
    {
      actualModel: 'claude-haiku-4-5-20251001',
      contextTokens: 150_000,
      inputTokens: 150_000,
      outputTokens: 500,
      cacheRead: 120_000,
    },
    { context: { window: 1_000_000, tokens: 150_000 } },
  );
  assert.equal(metrics.window, 200_000);
  assert.equal(metrics.contextBar.percent, 75);
  assert.equal(metrics.cacheBar.percent, 80);
  assert.equal(metrics.cacheBar.tone, 'success');
  assert.equal(metrics.cacheBenefit, 0.108);
});

test('a model no route runs, such as a fallback stand-in, is measured against its own window', () => {
  const glm = {
    id: 'glm-5.4',
    input: 1,
    output: 4,
    cacheRead: 0.2,
    longContext: null,
    contextWindow: 200_000,
    efforts: ['high'],
    billing: 'credits',
  };
  const config = loadConfig({ userFile: { models: { glm }, fallbacks: { opus: ['glm'] } } });
  const metrics = usageMetrics(
    config,
    { actualModel: 'glm-5.4', contextTokens: 100_000, inputTokens: 100_000, cacheRead: 50_000 },
    { context: { window: 1_000_000, tokens: 100_000 } },
  );
  assert.equal(metrics.window, 200_000);
  assert.equal(metrics.contextBar.percent, 50);
  assert.equal(metrics.cacheBenefit, 0.04);
});

test('an unpriced model produces no fake savings', () => {
  const metrics = usageMetrics(DEFAULTS, { nativeModel: 'unknown-model' }, { context: { window: 1_000_000 } });
  assert.equal(metrics.window, null);
  assert.equal(metrics.cacheBenefit, null);
  assert.equal(metrics.reuse, null);
});

test('the trend chart scales from the lowest to the highest reading and refuses unknown readings', () => {
  for (const [values, expected] of [
    [[], 'no history yet'],
    [[5], '▄'],
    [[0, 0], '▄▄'],
    [[0, 7], '▁█'],
    [[0, 1, 2, 3, 4, 5, 6, 7], '▁▂▃▄▅▆▇█'],
    [[1, 4, 8], '▁▄█'],
    [[396_000, 400_000, 402_000], '▁▆█'],
    [[1, Number.NaN], 'no history yet'],
    [[1, Number.POSITIVE_INFINITY], 'no history yet'],
  ])
    assert.equal(sparkline(values), expected, JSON.stringify(values));
});

test('token counts switch unit at a thousand and a million', () => {
  for (const [value, expected] of [
    [0, '0'],
    [999, '999'],
    [999.4, '999'],
    [1000, '1.0K'],
    [12_345, '12.3K'],
    [1_000_000, '1.00M'],
    [1_234_567, '1.23M'],
    [Number.NaN, 'unknown'],
    [Number.POSITIVE_INFINITY, 'unknown'],
    [undefined, 'unknown'],
  ])
    assert.equal(formatTokens(value), expected, String(value));
});

test('a bar turns yellow above 60% and red above 80%, clamps its fill and knows no reading', () => {
  for (const [value, maximum, width, expected] of [
    [0, 1, 4, { text: '░░░░', percent: 0, tone: 'success' }],
    [0.6, 1, 10, { text: '██████░░░░', percent: 60, tone: 'success' }],
    [0.61, 1, 10, { text: '██████░░░░', percent: 61, tone: 'warning' }],
    [0.8, 1, 10, { text: '████████░░', percent: 80, tone: 'warning' }],
    [0.81, 1, 10, { text: '████████░░', percent: 81, tone: 'danger' }],
    [3, 2, 4, { text: '████', percent: 150, tone: 'danger' }],
    [-1, 1, 4, { text: '░░░░', percent: 0, tone: 'success' }],
    [1, 0, 4, { text: 'unknown', percent: null, tone: 'muted' }],
    [Number.NaN, 1, 4, { text: 'unknown', percent: null, tone: 'muted' }],
    [null, 1, 4, { text: 'unknown', percent: null, tone: 'muted' }],
  ])
    assert.deepEqual(bar(value, maximum, width), expected, `${value} of ${maximum}`);
});

test('a route label adds the effort only when there is one', () => {
  for (const [model, effort, expected] of [
    ['claude-opus-5-6', 'high', 'Opus 5.6 · high'],
    ['claude-haiku-4-5-20251001', null, 'Haiku 4.5'],
    ['claude-sonnet-5-6', undefined, 'Sonnet 5.6'],
    ['claude-sonnet-5-6', 0, 'Sonnet 5.6 · 0'],
  ])
    assert.equal(routeLabel(model, effort), expected);
});

test('a classifier status names the classifier and the setting it lacks', () => {
  const clef = loadConfig({ userFile: { classifier: 'clef' } });
  for (const [config, error, expected] of [
    [DEFAULTS, 'missing-key', 'Jev: no API key'],
    [clef, 'missing-key', 'Clef 2: no API token'],
    [clef, 'missing-account', 'Clef 2: no account ID'],
    [clef, 'timeout', 'Clef 2 timed out'],
    [clef, 'auth', 'Clef 2 rejected the key'],
    [clef, 'something-new', 'Clef 2 something-new'],
  ])
    assert.equal(classifierStatus(config, error), expected);
  assert.equal(missingText(clef, 'jev', 'missing-key'), 'no API key');
});

test('a classifier that takes no key is not missing one before its credentials are read', () => {
  const unread = { credentials: null };
  assert.equal(missingCredentials(DEFAULTS, unread, 'ollama'), null);
  assert.equal(missingCredentials(DEFAULTS, unread, 'jev'), 'missing-key');
  assert.equal(missingCredentials(DEFAULTS, { credentials: { jev: null } }, 'jev'), null);
});

test('/router without a UI surface names the activity and its route, and nothing in off', () => {
  const haiku = { tier: 'low', selectedModel: 'claude-haiku-5-5', effort: 'high' };
  const ops = { activity: 'ops', activityChoice: 'ops', activityProbabilities: { ops: 0.81, code: 0.1 } };
  for (const [mode, view, expected] of [
    ['on', { ...haiku, ...ops }, ['Activity: ops (81%)', 'Route: low + ops → Haiku 5.5 · high (base)']],
    [
      'on',
      { ...haiku, activityChoice: 'uncertain', activityProbabilities: { uncertain: 0.5 } },
      ['Activity: uncertain (50%)', 'Route: low → Haiku 5.5 · high (base)'],
    ],
    ['on', { phase: 'ready' }, ['Activity: none yet']],
    ['off', { ...haiku, ...ops }, []],
  ])
    assert.deepEqual(activityDetailLines({ ...DEFAULTS, activityRouting: mode }, view), expected, `${mode}`);
});

test('the /router agreement line adds code, ops and explore only when those were answered', () => {
  const store = (confusion) => ({
    version: 1,
    confusion,
    runs: {},
    lateral: { taken: 0, refused: 0 },
  });
  for (const [name, activityStore, expected] of [
    ['no store', null, 'Tool compatibility across sessions: no labelled turns yet'],
    ['a corrupted store', { version: 1 }, 'Tool compatibility across sessions: no labelled turns yet'],
    [
      'only uncertain answers',
      store({ uncertain: { talk: 3 } }),
      'Tool compatibility across sessions: no labelled turns yet',
    ],
    [
      'no code, ops or explore',
      store({ plan: { talk: 2, ops: 2 } }),
      'Tool compatibility across sessions (not accuracy): 2 of 4 turns (50%)',
    ],
    [
      'with code, ops and explore',
      store({ code: { code: 9, read: 1 }, plan: { ops: 2 } }),
      'Tool compatibility across sessions (not accuracy): 9 of 12 turns (75%) · code/ops/explore 9 of 10 (90%)',
    ],
  ])
    assert.equal(storeAgreementLine({ activityStore }), expected, name);
});

test('Why names the cell for an activity move or a stay on an override, and keeps the reason otherwise', () => {
  const on = { ...DEFAULTS, activityRouting: 'on' };
  for (const [name, config, view, expected] of [
    [
      'a move up to an override',
      on,
      { tier: 'low', activity: 'code', reason: 'activity-up' },
      'code at low runs on Sonnet 5.6 · high',
    ],
    [
      'a move down to an override',
      on,
      { tier: 'medium', activity: 'ops', reason: 'activity-down' },
      'ops at medium runs on Haiku 5.5 · high',
    ],
    [
      'a move to an activity on the base route',
      on,
      { tier: 'low', activity: 'ops', reason: 'activity-down' },
      'ops at low runs on Haiku 5.5 · high',
    ],
    [
      'a move back to the base route',
      on,
      { tier: 'low', activity: null, reason: 'activity-down' },
      'low runs on its base route, Haiku 5.5 · high',
    ],
    [
      'a stay on an override',
      on,
      { tier: 'low', activity: 'debug', reason: 'same-tier' },
      'debug at low runs on Sonnet 5.6 · high',
    ],
    [
      'a stay on a cell without an override',
      on,
      { tier: 'low', activity: 'ops', reason: 'same-tier' },
      'the task fits the current tier',
    ],
    [
      'a refused move on an override',
      on,
      { tier: 'low', activity: 'code', reason: 'activity-pending' },
      'a route for the activity does not pay back yet',
    ],
    ['a hold on an override', on, { tier: 'low', activity: 'code', reason: 'hold' }, 'staying after an escalation'],
    [
      'a cheaper mode route held on its task, while the route in use runs',
      on,
      {
        tier: 'low',
        activity: 'code',
        reason: 'downgrade-held',
        selectedModel: 'claude-sonnet-5-6',
        effort: 'high',
        routingMode: { mode: 'cost', source: 'session' },
      },
      'a cheaper model waits for a checkpoint on this task',
    ],
    [
      'a stay on an override in cost mode, on its mode route',
      on,
      {
        tier: 'medium',
        activity: 'code',
        reason: 'same-tier',
        selectedModel: 'claude-sonnet-5-6',
        effort: 'high',
        routingMode: { mode: 'cost', source: 'session' },
      },
      'code at medium runs on Sonnet 5.6 · high',
    ],
    [
      'a tier move onto an override',
      on,
      { tier: 'low', activity: 'code', reason: 'downgrade' },
      'enough support for a cheaper model',
    ],
    ['before a turn', on, { tier: null, activity: null, reason: 'ready' }, 'ready for the next turn'],
    [
      'a turn routing did not choose',
      on,
      { tier: null, reason: 'manual' },
      'routing did not choose this turn, so Claude’s model is kept',
    ],
    ['routing turned off', on, { tier: null, reason: 'routing off' }, 'routing is off, so Claude’s model is kept'],
    [
      'a fallback by Claude Code',
      on,
      { tier: null, reason: 'native-fallback' },
      'Claude Code switched to another model, so the router kept it',
    ],
    ['an interrupted turn', on, { tier: null, reason: 'interrupted' }, 'the turn ended before a model was chosen'],
  ])
    assert.equal(whyText(config, view), expected, name);
});

test('two compared shares keep whole percents unless rounding would make unequal values read as equal', () => {
  for (const [a, b, expected] of [
    [0.9, 0.8, ['90%', '80%']],
    [0.8, 0.8, ['80%', '80%']],
    [0.81, 0.8138, ['81.0%', '81.4%']],
    [0.805, 0.8138, ['80.5%', '81.4%']],
    [0.81401, 0.81404, ['81.40%', '81.40%']],
  ])
    assert.deepEqual(percentPair(a, b), expected, `${a} ${b}`);
});

test('modeLever names an effort-only change of the mode on the cell the band shows', () => {
  const config = loadConfig({ userFile: { routes: { high: { model: 'opus', effort: 'high' } } } });
  const cost = { routingMode: { mode: 'cost', source: 'profile' } };
  for (const [name, view, expected] of [
    ['cost high code keeps Opus, one effort less', { ...cost, tier: 'high', activity: 'code' }, 'effort only'],
    ['cost high without an activity', { ...cost, tier: 'high', activity: null }, 'effort only'],
    ['cost high ops keeps Opus, one effort less', { ...cost, tier: 'high', activity: 'ops' }, 'effort only'],
    ['cost medium moves to Haiku', { ...cost, tier: 'medium', activity: null }, null],
    ['micro keeps its route in every mode', { ...cost, tier: 'micro', activity: null }, null],
    ['balanced changes nothing', { tier: 'high', activity: 'code' }, null],
    [
      'quality high keeps Opus, one effort more',
      { routingMode: { mode: 'quality', source: 'session' }, tier: 'high' },
      'effort only',
    ],
    ['no tier yet', { ...cost, tier: null }, null],
  ])
    assert.equal(modeLever(config, view), expected, name);
});

test('unpricedLine lists the routed replies left out of usage, by cause, and nothing without any', () => {
  assert.equal(unpricedLine(null), null);
  assert.equal(
    unpricedLine({
      version: 1,
      since: 1,
      latency: {},
      afterDown: { moves: 0, escalated: 0, overridden: 0, interrupted: 0 },
    }),
    null,
  );
  const metrics = {
    version: 1,
    since: 1,
    latency: {},
    afterDown: { moves: 0, escalated: 0, overridden: 0, interrupted: 0 },
    unpriced: { usage: 0, model: 2, ttl: 3, error: 0 },
  };
  assert.equal(
    unpricedLine(metrics),
    'Unpriced  5 routed replies left out of usage: no price 2 · cache lifetime unknown 3',
  );
  assert.equal(
    unpricedLine({ ...metrics, unpriced: { usage: 1, model: 0, ttl: 0, error: 0 } }),
    'Unpriced  1 routed reply left out of usage: no usage 1',
  );
});

test('modelName reads Claude and provider ids as names, without the context suffix', () => {
  for (const [id, expected] of [
    ['claude-opus-5-6', 'Opus 5.6'],
    ['claude-haiku-5-5-20261001', 'Haiku 5.5'],
    ['deepseek-flash[1m]', 'DeepSeek Flash'],
    ['glm-5.4[1m]', 'GLM 5.4'],
    ['glm-5.3-flash[1m]', 'GLM 5.3 Flash'],
    ['MiniMax-M4[1m]', 'MiniMax M4'],
    ['mimo-v2.6-pro[1m]', 'MiMo V2.6 Pro'],
    ['kimi-k3.1-pro[1m]', 'Kimi K3.1 Pro'],
    [null, 'no response yet'],
  ])
    assert.equal(modelName(id), expected, id);
});

test('cardRoute names a route as a card does, and as a pin does with short', () => {
  const route = (model, effort) => ({ model, effort });
  assert.equal(cardRoute(DEFAULTS, route('opus', 'medium')), 'Opus 5.6 · medium');
  assert.equal(cardRoute(DEFAULTS, route('opus', 'medium'), { short: true }), 'Opus · medium');
  assert.equal(cardRoute(DEFAULTS, route('haiku', null)), 'Haiku 5.5 · inherit');
  assert.equal(cardRoute(DEFAULTS, route('haiku', null), { short: true }), 'Haiku · inherit');
  const models = {
    ...DEFAULTS.models,
    plain: { ...DEFAULTS.models.haiku, id: 'local/plain-model', efforts: [] },
    custom: { ...DEFAULTS.models.haiku, id: 'deepseek-v4.1-flash' },
    numbers: { ...DEFAULTS.models.haiku, id: '5.5' },
  };
  const config = { ...DEFAULTS, models };
  // A model without efforts shows its name alone, with no trailing dot.
  assert.doesNotMatch(cardRoute(config, route('plain', 'high')), / · /);
  assert.equal(
    cardRoute(config, route('plain', 'high'), { short: true }),
    cardRoute(config, route('plain', 'high'), { short: true }).trim(),
  );
  // A provider's model reads as modelName names it.
  assert.equal(cardRoute(config, route('custom', 'high')), `${modelName('deepseek-v4.1-flash')} · high`);
  assert.match(cardRoute(config, route('custom', 'high'), { short: true }), /^\S.* · high$/);
  // A name that is all version keeps it, rather than an empty family.
  assert.equal(cardRoute(config, route('numbers', 'high'), { short: true }), `${modelName('5.5')} · high`);
  assert.notEqual(cardRoute(config, route('numbers', 'high'), { short: true }).split(' · ')[0], '');
  // A route to a model the config lacks names the alias.
  assert.equal(cardRoute(config, route('missing', 'high')), 'missing');
});

for (const [percent, tone] of [
  [0, 'success'],
  [74.9, 'success'],
  [75, 'warning'],
  [89.9, 'warning'],
  [90, 'danger'],
  [140, 'danger'],
])
  test(`a plan window at ${percent}% reads ${tone}`, () => {
    assert.equal(limitTone(percent), tone);
  });

for (const [name, route, expected] of [
  ['a model with efforts and a chosen effort', { model: 'opus', effort: 'xhigh' }, 'Opus·xhigh'],
  ['a model with efforts and the session effort', { model: 'opus', effort: null }, 'Opus·session'],
  ['an alias that is not a model', { model: 'gpt', effort: 'high' }, 'gpt'],
])
  test(`a pin labels ${name} as ${expected}`, () => {
    assert.equal(shortRoute(DEFAULTS, route), expected);
  });

test('a pin labels a model without efforts by its name alone', () => {
  const config = loadConfig({ userFile: { models: { haiku: { efforts: [] } } } });
  assert.equal(shortRoute(config, { model: 'haiku', effort: 'high' }), 'Haiku');
});

test('only a reason with an activity slot names the activity', () => {
  assert.equal(reasonNamesActivity('upgrade'), false);
  assert.equal(reasonNamesActivity('not-a-reason'), false);
  assert.equal(reasonNamesActivity('activity-up'), true);
});

test('unpricedLine says reply for one and replies for several unavailable comparisons', () => {
  const metrics = (comparison) => ({
    version: 1,
    since: 1,
    latency: {},
    afterDown: { moves: 0, escalated: 0, overridden: 0, interrupted: 0 },
    unpriced: { usage: 0, model: 0, ttl: 0, error: 0, comparison },
  });
  assert.match(unpricedLine(metrics(1)), /^Comparison unavailable: 1 routed reply;/);
  assert.match(unpricedLine(metrics(2)), /^Comparison unavailable: 2 routed replies;/);
});
