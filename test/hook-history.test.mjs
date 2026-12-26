import assert from 'node:assert/strict';
import test from 'node:test';
import { loadConfig } from '../lib/config.mjs';
import { replayAuto, replayTable } from '../lib/replay.mjs';
import { continueRoute, emptyLoop, historyCompatible, isSameModel, observedMove } from '../lib/route.mjs';
import { answering, band, CONFIG, drain, harness, JEV_KEY, start, step, traceOf } from './harness.mjs';
import { assistant, jevResponse, user } from './helpers.mjs';
import { eachRow } from './table.mjs';

const isolated = {
  id: 'solo[1m]',
  requiresOwnHistory: true,
  input: 0.1,
  output: 0.2,
  cacheRead: 0.01,
  billing: 'plan',
  contextWindow: 1_000_000,
  efforts: ['medium', 'high'],
  capability: { medium: 1, high: 3 },
};
const models = { haiku: { capability: { medium: 1 } }, opus: { capability: { xhigh: 3 } }, solo: isolated };
const routes = { high: { model: 'solo', effort: 'high' } };
const answer = (tier) => jevResponse(tier, { [tier]: 1 }, 0, { code: 1 }, 'produce');

function setup(routingEngine, ...tiers) {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ routingEngine, models, routes, policy: { reviewEveryRequests: 0 } }));
  answering(h, ...tiers.map(answer));
  return h;
}

test('no action moves native history to an exclusive model', () =>
  eachRow(
    ['table', 'auto'].flatMap((engine) => ['upgrade', 'pin', 'keyword'].map((action) => [engine, action])),
    ([engine, action]) => `${engine}: a ${action} cannot move native history to an exclusive model`,
    async ([engine, action]) => {
      const h = setup(engine, 'low', 'high');
      await start(h);
      await drain(h.step(step));
      await h.event('turn.complete', { turnId: step.turnId });
      if (action === 'pin') await h.event('command.run', { command: 'router', args: 'pin high' });
      const text = action === 'keyword' ? 'maxthink design a fix' : 'Design a fix';
      await h.submit({ text, origin: { kind: 'composer' }, wait: false }, () =>
        h.event('turn.start', { turnId: 't2', text }),
      );
      h.messages(async () => [user('One edit.'), assistant('Done.'), user(text)]);
      await drain(h.step({ ...step, turnId: 't2', messageCount: 3 }));
      assert.notEqual(h.requests[1].model, isolated.id);
      if (engine === 'table') {
        assert.equal(h.requests[1].model, h.requests[0].model);
        assert.equal(h.loop().decision.reason, 'history-incompatible');
        assert.match((await band(h)).line, /history/);
      }
    },
  ));

test('an exclusive session cannot switch out on a pin or continuation', () =>
  eachRow(
    ['table', 'auto'],
    (engine) => `${engine}: an exclusive session cannot switch out on a pin or continuation`,
    async (engine) => {
      const h = setup(engine, 'high');
      h.model('solo');
      await start(h);
      await h.event('command.run', { command: 'router', args: 'pin micro' });
      await drain(h.step({ ...step, model: 'solo' }));
      await drain(h.step({ ...step, model: 'solo', index: 1 }));
      assert.deepEqual(
        h.requests.map((r) => r.model.replace('[1m]', '')),
        ['solo', 'solo'],
      );
    },
  ));

test('Auto cannot start on exclusive history and later fall through to a different engine request', async () => {
  const h = setup('auto', 'high');
  await start(h);
  await drain(h.step(step));
  h.settings({ availableModels: [] });
  await drain(h.step({ ...step, index: 1 }));
  assert.notEqual(h.requests[0].model, isolated.id);
  assert.equal(h.requests[1].model, step.model);
  assert.equal(h.view().reason, 'no-route-native');
});

test('Auto can move effort within an exclusive session', async () => {
  const h = setup('auto', 'high');
  h.model('solo');
  await start(h);
  await drain(h.step({ ...step, model: 'solo' }));
  assert.deepEqual([h.requests[0].model, h.requests[0].effort], [isolated.id, 'high']);
});

test('Shadow records the history restriction for both Table fidelity and independent Auto ranking', async () => {
  const h = setup('shadow', 'high');
  await start(h);
  await drain(h.step(step));
  await h.event('turn.complete', { turnId: step.turnId });
  const trace = traceOf(h);
  assert.equal(trace.events[0].config.models.solo.requiresOwnHistory, true);
  const table = replayTable(trace);
  assert.deepEqual(table.mismatches, []);
  assert.notEqual(table.rows[0].pair.model, isolated.id);
  assert.notEqual(replayAuto(trace, table.rows)[0].pair.model, isolated.id);
});

const config = loadConfig({
  userFile: {
    models: { ...models, solo: { ...isolated, strength: 3 }, haiku: { contextWindow: 200_000, imageInput: false } },
    routes,
    activities: { code: { low: routes.high } },
  },
});
const decision = {
  model: step.model,
  effort: 'medium',
  tier: 'low',
  activity: null,
  route: { model: 'haiku', effort: 'medium' },
};
const loop = { ...emptyLoop(config, step.model), decision, historyMeasured: true };
const input = { nativeModel: step.model, contextKnown: true, contextTokens: 10_000, now: 1000 };
test('Table rechecks history on a continuation', () =>
  eachRow(
    [
      ['an image', { hasImages: true }],
      ['a stale route', {}],
    ],
    ([kind]) => `Table rechecks history on a continuation with ${kind}`,
    ([kind, changes]) => {
      const current =
        kind === 'a stale route'
          ? { ...loop, decision: { ...decision, model: isolated.id, route: routes.high } }
          : loop;
      const result = continueRoute(config, current, { ...input, ...changes }).decision;
      assert.notEqual(result.model, isolated.id);
      if (kind === 'an image') assert.deepEqual([result.tier, result.model], ['medium', config.models.opus.id]);
    },
  ));

test('image refit otherwise selects the exclusive high route', () => {
  const imageConfig = loadConfig({
    userFile: {
      models: {
        ...models,
        haiku: { contextWindow: 200_000, imageInput: false },
        opus: { ...models.opus, contextWindow: 1_000_000, imageInput: true },
      },
      routes: { medium: { model: 'opus', effort: 'xhigh' }, high: { model: 'solo', effort: 'high' } },
    },
  });
  const current = {
    ...emptyLoop(imageConfig, step.model),
    decision: { ...decision, route: { model: 'haiku', effort: 'medium' } },
    historyMeasured: true,
  };
  const unrestricted = structuredClone(imageConfig);
  unrestricted.models.solo.requiresOwnHistory = false;
  const result = continueRoute(unrestricted, current, { ...input, nativeModel: step.model, hasImages: true }).decision;
  assert.deepEqual([result.tier, result.model], ['high', isolated.id]);
});

test('a context refit skips the exclusive first fit and uses the compatible high route', () => {
  const refitConfig = loadConfig({
    userFile: {
      models: {
        ...models,
        haiku: { ...models.haiku, contextWindow: 200_000 },
        solo: isolated,
        opus: { ...models.opus, contextWindow: 1_000_000 },
      },
      routes: { medium: { model: 'solo', effort: 'high' }, high: { model: 'opus', effort: 'xhigh' } },
    },
  });
  const current = {
    ...emptyLoop(refitConfig, step.model),
    decision: {
      model: step.model,
      effort: 'medium',
      tier: 'low',
      activity: null,
      route: { model: 'haiku', effort: 'medium' },
    },
    historyMeasured: true,
  };
  const fitted = continueRoute(refitConfig, current, {
    nativeModel: step.model,
    contextKnown: true,
    contextTokens: 300_000,
    effort: 'medium',
    now: 1000,
  }).decision;
  assert.equal(fitted.tier, 'high');
  assert.equal(fitted.model, refitConfig.models.opus.id);
  const unrestricted = structuredClone(refitConfig);
  unrestricted.models.solo.requiresOwnHistory = false;
  const control = continueRoute(unrestricted, current, { ...input, contextTokens: 300_000 }).decision;
  assert.equal(control.model, isolated.id);
});

test('context refit falls back to native when no history-compatible route fits', () => {
  const refitConfig = loadConfig({
    userFile: {
      models: { ...models, haiku: { contextWindow: 200_000 }, opus: { ...models.opus, contextWindow: 1_000_000 } },
      routes: { medium: { model: 'haiku', effort: 'medium' }, high: { model: 'solo', effort: 'high' } },
    },
  });
  const current = {
    ...emptyLoop(refitConfig, step.model),
    decision: { ...decision, route: { model: 'haiku', effort: 'medium' } },
    historyMeasured: true,
  };
  const result = continueRoute(refitConfig, current, {
    nativeModel: step.model,
    contextKnown: true,
    contextTokens: 300_000,
    effort: 'medium',
    now: 1000,
  }).decision;
  assert.deepEqual([result.tier, result.model, result.reason], [null, step.model, 'context-full']);
});

test('an observed edit cannot promote the running route to an incompatible activity cell', () => {
  const moved = observedMove(config, loop, {
    ...input,
    observed: 'code',
    facts: { ...input, models: {}, effort: 'medium' },
  });
  assert.equal(moved.decision.model, step.model);
});

test('history compatibility treats dated snapshots symmetrically', () => {
  const config = { models: { historical: { id: 'claude-haiku-4-5', requiresOwnHistory: true } } };
  const snapshot = 'claude-haiku-4-5-20251001';
  assert.equal(isSameModel('claude-haiku-4-5', snapshot), true);
  assert.equal(isSameModel(snapshot, 'claude-haiku-4-5'), false);
  assert.equal(historyCompatible(config, 'claude-haiku-4-5', snapshot), true);
  assert.equal(historyCompatible(config, snapshot, 'claude-haiku-4-5'), true);
  assert.equal(historyCompatible(config, snapshot, 'claude-opus-5-6'), false);
  assert.equal(historyCompatible(config, 'claude-opus-5-6', snapshot), false);
});

test('a stale pinned alias cannot escape history checks after the alias disappears', () => {
  const config = loadConfig({
    userFile: { models: { ...models, strict: isolated }, routes: { high: { model: 'strict', effort: 'high' } } },
  });
  const stale = {
    ...emptyLoop(config, step.model),
    decision: {
      model: isolated.id,
      tier: 'high',
      activity: null,
      route: { model: 'removed', effort: 'high' },
      effort: 'high',
      pinned: true,
    },
  };
  const continued = continueRoute(config, stale, {
    nativeModel: step.model,
    contextKnown: true,
    contextTokens: 1000,
    effort: 'medium',
    now: 1000,
  });
  assert.equal(continued.decision.model, step.model);
  assert.equal(continued.decision.reason, 'history-incompatible');
});

test('Auto explains a pin shortfall when the only capable route is blocked by history', async () => {
  const h = setup('auto', 'high', 'high');
  const config = JSON.parse(h.files.get(CONFIG));
  config.models.opus.capability = { xhigh: 1 };
  h.files.set(CONFIG, JSON.stringify(config));
  await start(h);
  await drain(h.step(step));
  await h.event('turn.complete', { turnId: step.turnId });
  await h.event('command.run', { command: 'router', args: 'pin high' });
  await h.submit({ text: 'Design a fix', origin: { kind: 'composer' }, wait: false }, () =>
    h.event('turn.start', { turnId: 't2', text: 'Design a fix' }),
  );
  h.messages(async () => [user('One edit.'), assistant('Done.'), user('Design a fix')]);
  await drain(h.step({ ...step, turnId: 't2', messageCount: 3 }));
  assert.notEqual(h.requests[1].model, isolated.id);
  assert.equal(h.loop().decision.reason, 'history-incompatible');
});

test('Auto does not label a pin shortfall history-incompatible when a compatible route meets demand', async () => {
  const h = setup('auto', 'high', 'high');
  await start(h);
  await drain(h.step(step));
  await h.event('turn.complete', { turnId: step.turnId });
  await h.event('command.run', { command: 'router', args: 'pin high' });
  await h.submit({ text: 'Design a fix', origin: { kind: 'composer' }, wait: false }, () =>
    h.event('turn.start', { turnId: 't2', text: 'Design a fix' }),
  );
  h.messages(async () => [user('One edit.'), assistant('Done.'), user('Design a fix')]);
  await drain(h.step({ ...step, turnId: 't2', messageCount: 3 }));
  assert.notEqual(h.requests[1].model, isolated.id);
  assert.notEqual(h.loop().decision.reason, 'history-incompatible');
});
