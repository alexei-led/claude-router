import assert from 'node:assert/strict';
import test from 'node:test';
import { replayAuto, replayEffortFirst, replayTable } from '../lib/replay.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, traceOf } from './harness.mjs';
import { assistant, jevResponse, toolResult, user } from './helpers.mjs';

// A repeated failure on the strongest rated route leaves only unrated ones. Auto may try one of those, but never one on a
// model with a lower strength, or one at a lower effort.
const model = 'claude-opus-5-5';
const failed = [
  assistant('editing', ['Edit']),
  toolResult('ok'),
  assistant('testing', ['Bash']),
  toolResult('Exit code 1\nerror: test_login failed', { isError: true }),
];

// Four hard turns on Opus xhigh. The same test fails twice, with an edit between, before the third.
async function play({ engine = 'auto', autoPolicy, models = {}, available = ['opus', 'haiku', 'sonnet', 'fable'] }) {
  const h = harness(JEV_KEY);
  h.model(model);
  h.settings({ availableModels: available });
  h.files.set(
    CONFIG,
    JSON.stringify({ routingEngine: engine, autoPolicy, models, policy: { reviewEveryRequests: 0 } }),
  );
  answering(h, jevResponse('high', { high: 1 }, 0, { code: 1 }, 'produce'));
  const history = [];
  h.messages(async () => structuredClone(history));
  await h.event('session.start', { cwd: '/fixture' });
  for (const turnId of ['t1', 't2', 't3', 't4']) {
    if (turnId === 't3') history.push(...failed, ...failed);
    history.push(user(turnId));
    await h.event('turn.start', { turnId, text: turnId });
    await drain(h.step({ turnId, index: 0, model, effort: 'xhigh', messageCount: history.length }));
    await h.event('turn.complete', { turnId });
    history.push(assistant('done'));
  }
  return h;
}
const pairs = (h) => h.requests.map((r) => `${r.model}@${r.effort}`);

// `models` gives Opus max a rating, so that the only unrated routes left are on other models.
const ratedMax = { opus: { capability: { xhigh: 3, max: 3 } } };
for (const [name, options, after] of [
  ['Auto stays with the default model list', { autoPolicy: 'episode' }, `${model}@xhigh`],
  [
    'Auto does not lower the effort of the running model',
    { autoPolicy: 'episode', available: ['opus'] },
    `${model}@xhigh`,
  ],
  ['classic Auto tries a higher effort, not haiku@low', { autoPolicy: 'classic' }, `${model}@max`],
  [
    'classic Auto stays when every unrated route is weaker',
    { autoPolicy: 'classic', models: ratedMax, available: ['opus', 'haiku'] },
    `${model}@xhigh`,
  ],
  [
    'classic Auto tries a stronger model at the same effort, not at a lower one',
    { autoPolicy: 'classic', models: ratedMax, available: ['opus', 'fable'] },
    'claude-fable-5-2@xhigh',
  ],
  [
    'classic Auto tries a stronger model that has only a higher effort',
    {
      autoPolicy: 'classic',
      models: { ...ratedMax, fable: { efforts: ['low', 'max'] } },
      available: ['opus', 'fable'],
    },
    'claude-fable-5-2@max',
  ],
])
  test(`after a repeated failure on the strongest rated route, ${name}`, async () => {
    const h = await play(options);
    assert.deepEqual(pairs(h), [`${model}@xhigh`, `${model}@xhigh`, after, after]);
  });

for (const [name, autoPolicy, options] of [
  ['classic', 'classic', {}],
  ['classic, with a stronger model', 'classic', { models: ratedMax, available: ['opus', 'fable'] }],
  ['episode', 'episode', {}],
])
  test(`replay makes the same choice as live Auto after a repeated failure: ${name}`, async () => {
    const live = await play({ autoPolicy, ...options });
    const record = traceOf(await play({ engine: 'shadow', autoPolicy, ...options }));
    const side = Object.fromEntries(
      record.events
        .filter((e) => e.type === 'request')
        .map((e) => [e.seq, e.operations.map(() => ({ effortPerMessage: false, learned: { models: {} } }))]),
    );
    const table = replayTable(record);
    assert.deepEqual(table.mismatches, []);
    const rows =
      autoPolicy === 'classic' ? replayAuto(record, table.rows) : replayEffortFirst(record, side, autoPolicy).rows;
    assert.deepEqual(
      rows.map(({ pair }) => `${pair.model}@${pair.effort}`),
      pairs(live),
    );
  });
