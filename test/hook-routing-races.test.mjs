import assert from 'node:assert/strict';
import test from 'node:test';
import { DECISIONS_PREFIX } from '../lib/decisions.mjs';
import { replayEffortFirst } from '../lib/replay.mjs';
import { WIRE_EFFORT_FROM } from '../lib/wire-effort.mjs';
import { answering, band, CONFIG, controls, drain, harness, JEV_KEY, start, step, traceOf } from './harness.mjs';
import { assistant, jevResponse, toolResult, user } from './helpers.mjs';
import { eachRow } from './table.mjs';

const cancel = {
  band: async (h) => (await band(h)).controls.find((item) => item.key === 'band-unpin').onPress,
  pane: async (h) => {
    const pin = controls(await h.render()).find((item) => item.key === 'pin');
    return () => pin.onSelect('none');
  },
};

test('a freshly mounted surface can cancel a saved pin before initialization', () =>
  eachRow(
    Object.entries(cancel),
    ([surface]) => `a freshly mounted ${surface} can cancel a saved pin before session initialization`,
    async ([, unpin]) => {
      const prior = harness(JEV_KEY);
      await start(prior);
      await prior.event('command.run', { command: 'router', args: 'pin low' });
      const h = harness(JEV_KEY, prior.preferences, prior.state);
      const cancelPin = await unpin(h);
      assert.equal(h.view().pendingPin, 'low');
      await cancelPin();
      assert.equal(h.view().pendingPin, null);
    },
  ));

test('unpin cancels a captured pin before the decision claims it', () =>
  eachRow(
    Object.entries(cancel),
    ([surface]) => `unpin in the ${surface} cancels a captured pin before the decision claims it`,
    async ([, unpin]) => {
      const h = harness(JEV_KEY);
      const calls = answering(h, jevResponse('low', { low: 1 }));
      await start(h);
      await h.event('command.run', { command: 'router', args: 'pin high' });
      const entered = Promise.withResolvers();
      const resume = Promise.withResolvers();
      h.messages(async () => {
        entered.resolve();
        await resume.promise;
        return [user('One edit.')];
      });
      const cancelPin = await unpin(h);
      const pending = drain(h.step(step));
      await entered.promise;
      await cancelPin();
      resume.resolve();
      await pending;
      assert.equal(h.view().pendingPin, null);
      assert.equal(h.loop().decision.pinned, false);
      assert.equal(h.requests[0].model, step.model);
      assert.equal(calls.length, 1);
    },
  ));

test('unpin does not acknowledge cancellation of a claimed pin', () =>
  eachRow(
    Object.entries(cancel),
    ([surface]) => `unpin in the ${surface} does not acknowledge cancellation of a claimed pin`,
    async ([, unpin]) => {
      const h = harness(JEV_KEY);
      await start(h);
      await h.event('command.run', { command: 'router', args: 'pin high' });
      const { set } = h.$.state;
      const entered = Promise.withResolvers();
      const resume = Promise.withResolvers();
      h.$.state.set = async (ref, value, options) => {
        if (ref.key === 'loops') {
          entered.resolve();
          await resume.promise;
        }
        return set(ref, value, options);
      };
      const cancelPin = await unpin(h);
      const pending = drain(h.step(step));
      await entered.promise;
      await cancelPin();
      const duringWrite = h.view().pendingPin;
      resume.resolve();
      await pending;
      assert.equal(duringWrite, 'high');
      assert.equal(h.requests[0].model, 'claude-opus-5-6');
      assert.equal(h.view().pendingPin, null);
    },
  ));

test('a failed profile reload fences an in-flight answer', () =>
  eachRow(
    ['classic', 'effort-first'],
    (autoPolicy) => `a failed profile reload fences an in-flight ${autoPolicy} answer`,
    async (autoPolicy) => {
      const h = harness(JEV_KEY);
      h.files.set(CONFIG, JSON.stringify({ routingEngine: 'auto', autoPolicy }));
      const entered = Promise.withResolvers();
      const answer = Promise.withResolvers();
      h.http(() => {
        entered.resolve();
        return answer.promise;
      });
      await start(h);
      const pending = drain(h.step(step));
      await entered.promise;
      h.files.set(CONFIG, '{');
      await h.event('session.start', { cwd: '/fixture' });
      assert.equal(h.view().phase, 'unavailable');
      answer.resolve({ ok: true, status: 200, headers: {}, text: JSON.stringify(jevResponse('high', { high: 1 })) });
      await pending;
      assert.deepEqual(h.requests, [step]);
      assert.equal(h.view().phase, 'unavailable');
      assert.ok(!h.loop()?.auto);
    },
  ));

test('a stale unpin cannot cancel a newer identical pin', () =>
  eachRow(
    Object.entries(cancel),
    ([surface]) => `a stale ${surface} unpin cannot cancel a newer identical pin`,
    async ([, unpin]) => {
      const h = harness(JEV_KEY);
      await start(h);
      await h.event('command.run', { command: 'router', args: 'pin high' });
      const old = await unpin(h);
      await h.event('command.run', { command: 'router', args: 'pin high' });
      await old();
      assert.equal(h.view().pendingPin, 'high');
      await drain(h.step(step));
      assert.equal(h.loop().decision.pinned, true);
    },
  ));

const control = (tree, key) => {
  const found = controls(tree).find((node) => node.key === key);
  assert.ok(found, `no control ${key}`);
  return found;
};

test('a stale pane cancel cannot erase a newer effort change', async () => {
  const h = harness(JEV_KEY);
  answering(h, jevResponse('low', { low: 1 }));
  await start(h);
  await drain(h.step(step));
  await h.event('turn.complete', { turnId: 't1' });
  await h.event('command.run', { command: 'router', args: 'effort up' });
  const cancelOlder = controls(await h.render()).find((item) => item.key === 'effort-cancel').onPress;
  await h.event('command.run', { command: 'router', args: 'effort down' });
  const newer = h.view().pendingEffort.effort;
  await cancelOlder();
  assert.equal(h.view().pendingEffort?.effort, newer);
});

test('two patches applied while the first view read is pending both stay in the view', async () => {
  const h = harness();
  const tree = await h.render();
  const tab = control(tree, 'tab-usage');
  const help = control(tree, 'help');
  const read = h.$.state.get;
  let releaseReads;
  const gate = new Promise((resolve) => {
    releaseReads = resolve;
  });
  let pending = 0;
  h.$.state.get = async (ref) => {
    pending += 1;
    await gate;
    return read(ref);
  };
  const first = tab.onPress();
  const second = help.onPress();
  while (pending < 2) await new Promise((resolve) => setImmediate(resolve));
  releaseReads();
  await Promise.all([first, second]);
  assert.equal(h.view().tab, 'usage');
  assert.equal(h.view().help, true);
});

test('turns that end while the decision record is being read all keep their rows', async () => {
  const h = harness(JEV_KEY);
  answering(h, jevResponse('high', { micro: 0, low: 0, medium: 0.05, high: 0.95, uncertain: 0 }, 0.2));
  // The start's own read of the record fails, so the turns' ends read it, both at once.
  const unread = h.$.store.get;
  h.$.store.get = async (key) => {
    if (key.startsWith(DECISIONS_PREFIX)) throw new Error('busy');
    return unread(key);
  };
  await h.event('session.start', { cwd: '/fixture' });
  h.$.store.get = unread;
  const ids = ['t1', 't2'];
  for (const turnId of ids) {
    const text = `Task ${turnId}.`;
    await h.submit({ text, origin: { kind: 'composer' }, wait: false }, () => h.event('turn.start', { turnId, text }));
    h.messages(async () => [user(text)]);
    await drain(h.step({ ...step, turnId, messageCount: 1 }));
  }
  h.messages(async () => [user('Task.'), assistant('done')]);
  const read = h.$.store.get;
  let releaseReads;
  const gate = new Promise((resolve) => {
    releaseReads = resolve;
  });
  let pending = 0;
  h.$.store.get = async (key) => {
    if (!key.startsWith(DECISIONS_PREFIX)) return read(key);
    pending += 1;
    await gate;
    return read(key);
  };
  const ended = ids.map((turnId) => h.event('turn.complete', { turnId }));
  while (pending < 2) await new Promise((resolve) => setImmediate(resolve));
  releaseReads();
  await Promise.all(ended);
  const rows = h.preferences.get(`${DECISIONS_PREFIX}s1`).rows;
  assert.equal(rows.filter((row) => row.kind === 'end').length, 2);
});

test('a submission that finishes first leaves the later one its origin', async () => {
  const h = harness(JEV_KEY);
  answering(h, jevResponse('high', { micro: 0, low: 0, medium: 0.05, high: 0.95, uncertain: 0 }, 0.2));
  await h.event('session.start', { cwd: '/fixture' });
  let releaseFirst;
  let releaseSecond;
  const firstGate = new Promise((resolve) => {
    releaseFirst = resolve;
  });
  const secondGate = new Promise((resolve) => {
    releaseSecond = resolve;
  });
  const first = h.submit({ text: 'First.', origin: { kind: 'peer' }, wait: false }, () => firstGate);
  const second = h.submit({ text: 'Second.', origin: { kind: 'composer' }, wait: false }, async () => {
    await secondGate;
    await h.event('turn.start', { turnId: 't2', text: 'Second.' });
  });
  releaseFirst();
  await first;
  releaseSecond();
  await second;
  h.messages(async () => [user('Second.')]);
  await drain(h.step({ ...step, turnId: 't2', messageCount: 1 }));
  await h.event('turn.complete', { turnId: 't2' });
  assert.equal(h.preferences.get(`${DECISIONS_PREFIX}s1`).rows[0].origin, 'composer');
});

test('a turn whose start overlaps the next one’s still gives the classifier its prompt', async () => {
  const h = harness(JEV_KEY);
  const bodies = answering(h, jevResponse('high', { high: 0.99, medium: 0.01 }));
  await h.event('session.start', { cwd: '/fixture' });
  await Promise.all([
    h.event('turn.start', { turnId: 't1', text: 'Plan the migration.' }),
    h.event('turn.start', { turnId: 't2', text: 'Something else.' }),
  ]);
  h.messages(async () => [user('From the transcript.')]);
  await drain(h.step(step));
  assert.equal(bodies[0].state.currentRequest.text, 'Plan the migration.');
});

test('the hook stores normalized evidence, never an inflated or deflated engine count, as its cursor', () =>
  eachRow(
    [115, 0],
    (messageCount) => `the engine counts ${messageCount} messages`,
    async (messageCount) => {
      const h = harness(JEV_KEY);
      h.files.set(CONFIG, JSON.stringify({ routingEngine: 'table', policy: { reviewEveryRequests: 0 } }));
      answering(h, jevResponse('high', { high: 1 }));
      await h.event('session.start', { cwd: '/fixture' });
      h.messages(async () => [user('Synthetic task')]);
      await h.event('turn.start', { turnId: 'cursor', text: 'Synthetic task' });
      await drain(h.step({ ...step, turnId: 'cursor', messageCount }));
      assert.equal(h.loop().switchedAt.messageCount, messageCount);
      assert.equal(h.loop().switchedAt.historyCursor, 1);
      assert.equal(h.loop().switchedAt.cursorDomain, 'normalized');
    },
  ));

test('a route-change decision invalidates old checkpoint before a lost reply write', async () => {
  const h = harness(JEV_KEY);
  h.files.set(
    CONFIG,
    JSON.stringify({
      routingEngine: 'table',
      activityRouting: 'off',
      policy: { reviewEveryRequests: 0, minDwellRequests: 0, downgradeVotes: 1 },
    }),
  );
  answering(h, jevResponse('low', { low: 1 }));
  await h.event('session.start', { cwd: '/fixture' });
  h.messages(async () => [user('Synthetic task')]);
  await h.event('turn.start', { turnId: 'route-a', text: 'Synthetic task' });
  await drain(h.step({ ...step, turnId: 'route-a' }));

  const servedFromA = h.requests[0].model;
  assert.equal(h.loop().switchedAt.historyCursor, 1);
  await h.event('turn.complete', { turnId: 'route-a' });
  answering(h, jevResponse('high', { high: 1 }));
  const withFreshCheck = [
    user('Synthetic task'),
    { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'npm test' } }] },
    toolResult('passed'),
    user('Continue the same task'),
  ];
  h.messages(async () => withFreshCheck);
  await h.event('turn.start', { turnId: 'route-b', text: 'Next synthetic task' });
  await drain(
    h.step({ ...step, turnId: 'route-b', index: 0 }, () => {
      // Model a concurrent hold-release write after the decision persisted and before its reply is observed.
      const current = h.state.get('loops:main');
      h.state.set('loops:main', { ...current, version: current.version + 1 });
      return {};
    }),
  );

  const afterLostReply = h.loop();
  assert.notEqual(afterLostReply.decision.model, servedFromA);
  assert.equal(afterLostReply.switchedAt.historyCursor, null);
  assert.equal(afterLostReply.switchedAt.cursorDomain, null);

  await h.event('turn.complete', { turnId: 'route-b' });
  answering(h, jevResponse('low', { low: 1 }, 1));
  h.messages(async () => [...withFreshCheck.slice(0, -1), user('Continue again')]);
  await h.event('turn.start', { turnId: 'route-c', text: 'Continue again' });
  await drain(h.step({ ...step, turnId: 'route-c', index: 0 }));
  assert.equal(h.requests.at(-1).model, afterLostReply.decision.model);
  assert.equal(h.loop().decision.reason, 'downgrade-held');
});

test('a continuation switch retires old evidence before a concurrent write can lose the reply', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'auto', policy: { reviewEveryRequests: 0 } }));
  answering(h, jevResponse('high', { high: 1 }));
  await h.event('session.start', { cwd: '/fixture' });
  await h.event('turn.start', { turnId: step.turnId, text: 'Synthetic task' });
  await drain(h.step(step));
  assert.equal(h.loop().switchedAt.historyCursor, 1);
  assert.equal(h.requests[0].model, 'claude-opus-5-6');
  h.settings({ availableModels: ['sonnet'] });
  h.messages(async () => [
    user('One edit.'),
    { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'npm test' } }] },
    toolResult('passed'),
  ]);
  await drain(
    h.step({ ...step, index: 1, messageCount: 3 }, () => {
      const current = h.state.get('loops:main');
      h.state.set('loops:main', { ...current, version: current.version + 1 });
      return {};
    }),
  );
  assert.equal(h.requests[1].model, 'claude-sonnet-5-6');
  assert.equal(h.loop().requests, 1, 'the reply lost the write');
  assert.equal(h.loop().switchedAt.historyCursor, null);
});

const model = 'claude-opus-5-6';
const medium = jevResponse('medium', { medium: 1 });
const high = jevResponse('high', { high: 1 });

test('a held review upgrade needs sufficient evidence on the next turn', () =>
  eachRow(
    [true, false],
    (confirmed) => `a held review upgrade needs sufficient evidence on the next turn (confirmed: ${confirmed})`,
    async (confirmed) => {
      const h = harness(JEV_KEY);
      h.version(WIRE_EFFORT_FROM);
      h.model(model);
      h.settings({ availableModels: ['opus'] });
      h.files.set(
        CONFIG,
        JSON.stringify({
          routingEngine: 'auto',
          autoPolicy: 'effort-first',
          activityRouting: 'off',
          policy: { reviewEveryRequests: 1, upgradeVotes: 1 },
        }),
      );
      answering(h, medium, high);
      await start(h);
      await drain(h.step({ ...step, model }));
      await drain(h.step({ ...step, model, index: 1, messageCount: 3 }));
      await new Promise((resolve) => setImmediate(resolve));
      await drain(h.step({ ...step, model, index: 2, messageCount: 5 }));
      assert.equal(h.loop().auto.state.demand, 3);
      assert.equal(h.loop().decision.auto.outcome, 'declared-below-demand');
      assert.equal(h.requests.at(-1).effort, 'medium');
      const accepted = h.loop().auto.state.routedDemand;
      await h.event('turn.complete', { turnId: step.turnId });
      answering(h, confirmed ? high : jevResponse('uncertain', { uncertain: 1 }));
      await h.event('turn.start', { turnId: 'next', text: 'Continue' });
      await drain(h.step({ ...step, model, turnId: 'next', messageCount: 7 }));
      assert.equal(h.requests.at(-1).effort, confirmed ? 'xhigh' : 'medium');
      assert.equal(accepted, 2);
      assert.equal(h.loop().auto.state.routedDemand, confirmed ? 3 : 2);
    },
  ));

test('a held tool step cannot spend a pending choice', () =>
  eachRow(
    ['mode', 'catalog'],
    (change) => `a held tool step cannot spend a pending ${change} choice`,
    async (change) => {
      const exercise = async (routingEngine) => {
        const h = harness(JEV_KEY);
        h.version(WIRE_EFFORT_FROM);
        h.model(model);
        const both = { availableModels: ['opus', 'haiku'] };
        h.settings(change === 'mode' ? both : { availableModels: ['opus'] });
        h.files.set(
          CONFIG,
          JSON.stringify({
            routingEngine,
            autoPolicy: 'effort-first',
            activityRouting: 'off',
            models: {
              haiku: { capability: { high: change === 'mode' ? 1.5 : 2 } },
              opus: { capability: { medium: 2 } },
            },
            policy: { minDwellRequests: 2, reviewEveryRequests: 0 },
          }),
        );
        answering(h, medium);
        await h.event('session.start', { cwd: '/fixture' });
        for (const turnId of ['first', 'change', 'next']) {
          if (turnId === 'change') {
            if (change === 'mode') await h.event('command.run', { command: 'router', args: 'mode cost' });
            else h.settings(both);
          }
          await h.event('turn.start', { turnId, text: 'Synthetic' });
          await drain(h.step({ ...step, turnId, model }));
          if (turnId === 'change') {
            if (routingEngine === 'auto') assert.equal(h.loop().decision.reason, 'dwell-held');
            await drain(h.step({ ...step, turnId, model, index: 1 }));
            if (routingEngine === 'auto') assert.equal(h.loop().decision.reason, 'same-route');
          }
          await h.event('turn.complete', { turnId });
        }
        return h;
      };
      const h = await exercise('auto');
      const record = traceOf(await exercise('shadow'));
      const side = Object.fromEntries(
        record.events
          .filter((e) => e.type === 'request')
          .map((e) => [e.seq, e.operations.map(() => ({ effortPerMessage: true, learned: { models: {} } }))]),
      );
      const replay = replayEffortFirst(record, side);
      assert.equal(replay.status, 'ok');
      assert.deepEqual(
        replay.rows.map((r) => r.pair),
        h.requests.map(({ model, effort }) => ({ model, effort })),
      );
      assert.deepEqual(
        h.requests.map((r) => r.model),
        [model, model, model, 'claude-haiku-5-5'],
      );
      assert.equal(h.loop().auto.changeCause, null);
    },
  ));
