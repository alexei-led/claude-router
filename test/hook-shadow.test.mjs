// What a shadow row records beside the table's route: the counterfactual auto move, the stronger candidates that were
// excluded and the routing profile.
import assert from 'node:assert/strict';
import test from 'node:test';
import { DECISIONS_PREFIX, readDecisions } from '../lib/decisions.mjs';
import { replayAuto, replayTable } from '../lib/replay.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, step, traceOf } from './harness.mjs';
import { assistant, jevResponse, user } from './helpers.mjs';

const MODELS = {
  haiku: { capability: { low: 0, medium: 0.5, high: 1, xhigh: 1.5, max: 1.5 } },
  sonnet: { capability: { low: 1, medium: 1.5, high: 2, xhigh: 2, max: 2 } },
  opus: { capability: { low: 2, medium: 2.5, high: 3, xhigh: 3, max: 3 } },
  fable: { capability: { low: 3, medium: 3, high: 3, xhigh: 3, max: 3 } },
};
const HIGH = jevResponse('high', { high: 1 });
const LOW = jevResponse('low', { low: 1 });

async function shadowSession(config = {}, advice = HIGH) {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'shadow', models: MODELS, ...config }));
  answering(h, advice);
  await h.event('session.start', { cwd: '/fixture' });
  return h;
}

async function turn(h, turnId, text = 'A task.') {
  const messages = [user(text)];
  await h.submit({ text, origin: { kind: 'composer' }, wait: false }, () => h.event('turn.start', { turnId, text }));
  h.messages(async () => messages);
  await drain(h.step({ ...step, turnId, messageCount: messages.length }));
  h.messages(async () => [...messages, assistant('done')]);
  await h.event('turn.complete', { turnId });
  return h.preferences
    .get(`${DECISIONS_PREFIX}s1`)
    .rows.filter((row) => row.kind === 'start')
    .at(-1);
}

test('a held downgrade would serve the incumbent, with the reason auto holds it', async () => {
  const h = await shadowSession({ policy: { downgradeVotes: 1 } });
  const first = await turn(h, 't1');
  // The same task, so the table's cheaper route waits for a checkpoint.
  answering(h, jevResponse('low', { low: 1 }, 0.95));
  const row = await turn(h, 't2');
  assert.equal(row.reason, 'downgrade-held', 'the table holds its own downgrade');
  assert.equal(row.route, first.route);
  assert.equal(row.alt.move, 'dwell-held');
  assert.equal(row.alt.serve, 'opus@xhigh');
  assert.equal(row.route, 'claude-opus-5-6@xhigh');
  assert.notEqual(row.alt.serve, row.alt.route, 'the ungated target differs from what auto would serve');
});

test('a move auto would make serves its target', async () => {
  const h = await shadowSession();
  const row = await turn(h, 't1');
  assert.equal(row.alt.move, 'startup');
  assert.equal(row.alt.serve, row.alt.route);
  assert.equal(row.alt.incumbentCap, 0.5);
});

test('a pinned turn would serve its target without a move gate', async () => {
  const h = await shadowSession();
  await h.event('command.run', { command: 'router', args: 'pin high' });
  const row = await turn(h, 't1');
  assert.equal(row.alt.move, 'pinned');
  assert.equal(row.alt.serve, row.alt.route);
});

test('a keyword turn records no counterfactual: shadow demand does not model keywords', async () => {
  const h = await shadowSession();
  const row = await turn(h, 't1', 'maxthink about the design.');
  assert.equal(row.alt.move, 'unavailable');
  assert.equal(Object.hasOwn(row.alt, 'serve'), false);
});

test('an incumbent without capability after the first turn records no counterfactual', async () => {
  const none = Object.fromEntries(Object.keys(MODELS).map((alias) => [alias, { capability: {} }]));
  const h = await shadowSession({ models: none });
  await turn(h, 't1');
  const row = await turn(h, 't2');
  assert.equal(row.alt.move, 'unavailable');
  assert.equal(Object.hasOwn(row.alt, 'serve'), false);
  assert.equal(Object.hasOwn(row.alt, 'incumbentCap'), false);
});

test('blocked candidates are the capable ones over the cash cap, cheapest estimate first', async () => {
  const onlyMax = { low: 0, medium: 0, high: 1, xhigh: 1, max: 3 };
  const onCredits = (capability) => ({ billing: 'credits', capability });
  const h = await shadowSession({
    // Fable comes first in the catalog and costs more than Opus; Sonnet is blocked too, but below the requirement.
    models: {
      ...MODELS,
      fable: onCredits(onlyMax),
      opus: onCredits(onlyMax),
      sonnet: onCredits(MODELS.sonnet.capability),
    },
    policy: { cashCapUsd: 0 },
  });
  const { alt } = await turn(h, 't1');
  assert.equal(alt.requirement, 3);
  assert.deepEqual(alt.blocked, [
    { route: 'opus@max', reasons: ['cash-cap'] },
    { route: 'fable@max', reasons: ['cash-cap'] },
  ]);
});

test('a row with every stronger candidate eligible has no blocked field', async () => {
  const h = await shadowSession();
  assert.equal(Object.hasOwn((await turn(h, 't1')).alt, 'blocked'), false);
});

test('the profile tag splits rows by model catalog and holds no path', async () => {
  const tags = [];
  for (const id of ['claude-opus-5-6', 'claude-opus-5-6', 'acme/opus-next']) {
    const h = await shadowSession({ models: { ...MODELS, opus: { ...MODELS.opus, id } } });
    tags.push((await turn(h, 't1')).alt.profile);
  }
  assert.match(tags[0], /^anthropic\.[0-9a-f]{8}$/);
  assert.equal(tags[1], tags[0]);
  assert.notEqual(tags[2], tags[0]);
});

test('the counterfactual leaves no route history in the shadow demand state', async () => {
  const h = await shadowSession({ policy: { downgradeVotes: 1 } });
  await turn(h, 't1');
  const first = structuredClone(h.loop().shadow.state);
  assert.equal(Object.hasOwn(first, 'routedDemand'), false);
  assert.equal(Object.hasOwn(first, 'routeCause'), false);
  answering(h, LOW);
  await turn(h, 't2');
  assert.deepEqual(h.loop().shadow.state, { ...first, turn: 2, demand: 1, votes: [3, 1] });
});

test('the decisions listing names what auto would serve and why', async () => {
  const h = await shadowSession();
  const row = await turn(h, 't1');
  const listing = await h.event('command.run', { command: 'router', args: 'decisions' });
  assert.ok(listing.text.includes(`auto would serve ${row.alt.serve} (startup)`), listing.text);
});

test('shadow and replay retain the plan-equivalent cash-capped fallback', async () => {
  const h = await shadowSession({
    policy: { cashCapUsd: 2, reviewEveryRequests: 0 },
    routes: { micro: { model: 'fable', effort: 'low' } },
    models: {
      haiku: { billing: 'plan', capability: { low: 1, medium: 1, high: 1, xhigh: 1, max: 1 } },
      sonnet: { billing: 'plan', input: 1, capability: { low: 2.5, medium: 2.5, high: 2.5, xhigh: 2.5, max: 2.5 } },
      opus: { billing: 'credits', input: 1, capability: { low: 2.5, medium: 2.5, high: 2.5, xhigh: 2.5, max: 2.5 } },
      fable: { billing: 'credits', input: 3000, capability: { low: 3, medium: 3, high: 3, xhigh: 3, max: 3 } },
    },
  });
  h.settings({ availableModels: ['sonnet', 'opus', 'fable'] });
  await turn(h, 'cash-capped-plan-fallback');
  const { alt } = readDecisions(h.preferences.get(`${DECISIONS_PREFIX}s1`)).rows.find((row) => row.kind === 'start');
  assert.equal(alt.outcome, 'cash-capped');
  assert.equal(alt.targetReason, 'plan-equivalent');
  assert.equal(alt.route, 'sonnet@low');
  const trace = traceOf(h);
  const table = replayTable(trace);
  assert.deepEqual(table.mismatches, []);
  const auto = replayAuto(trace, table.rows);
  assert.equal(auto.at(-1).pair.model, 'claude-sonnet-5-6');
});

test('shadow continuation records the progress-origin downgrade veto without replacing operation facts', async () => {
  const h = await shadowSession({ policy: { downgradeVotes: 1, minDwellRequests: 0 } });
  await turn(h, 'goal');
  const notification = '<task-notification><status>completed</status></task-notification>';
  answering(h, LOW);
  await h.submit({ text: notification, origin: { kind: 'task-notification' }, wait: false }, () =>
    h.event('turn.start', { turnId: 'progress', text: notification }),
  );
  const history = [user('A task.'), assistant('Working.')];
  h.messages(async () => [...history, user(notification)]);
  await drain(h.step({ ...step, turnId: 'progress', messageCount: 3 }));
  h.messages(async () => [...history, user(notification), assistant('Still working.')]);
  await drain(h.step({ ...step, turnId: 'progress', index: 1, messageCount: 4 }));
  await h.event('turn.complete', { turnId: 'progress' });
  const trace = traceOf(h);
  const continuation = trace.events.flatMap((event) => event.operations ?? []).find((op) => op.kind === 'continue');
  assert.equal(continuation.progress, true);
  assert.equal(continuation.facts?.progress, undefined);
  assert.equal(continuation.effort, 'medium');
});
