import assert from 'node:assert/strict';
import test from 'node:test';
import { WIRE_EFFORT_FROM } from '../lib/wire-effort.mjs';
import { CONFIG, drain, harness, JEV_KEY, start, step } from './harness.mjs';
import { eachRow } from './table.mjs';

const sonnet = 'claude-sonnet-5-6';
const opus = 'claude-opus-5-6';
const tool = { ...step, index: 1, messageCount: 3 };

function fixture(previous, haiku = {}) {
  const h = harness(JEV_KEY, previous?.preferences, previous?.state);
  h.version(WIRE_EFFORT_FROM);
  h.files.set(
    CONFIG,
    JSON.stringify({
      routingEngine: 'auto',
      autoPolicy: 'effort-first',
      models: { haiku, sonnet: { capability: { high: 3 } }, opus: { efforts: ['xhigh'], capability: { xhigh: 3 } } },
      policy: { reviewEveryRequests: 0 },
    }),
  );
  return h;
}

async function pinned(h) {
  await start(h);
  await h.event('command.run', { command: 'router', args: 'pin high' });
  await drain(h.step(step));
  assert.equal(h.requests[0].model, sonnet);
  assert.equal(h.requests[0].effort, 'high');
}

test('the usage record keeps a matched effort and omits a substituted one', () =>
  eachRow(
    [sonnet, step.model],
    (served) => `the usage record ${served === sonnet ? 'retains matched' : 'omits substituted'} effort`,
    async (served) => {
      const h = fixture();
      await start(h);
      await h.event('command.run', { command: 'router', args: 'pin high' });
      await drain(
        h.step(step, {
          usage: {
            model: served,
            input_tokens: 100,
            cache_read_input_tokens: 800,
            cache_creation_input_tokens: 200,
            output_tokens: 10,
          },
        }),
      );
      const expected = `${served}@${served === sonnet ? 'high' : 'session'}`;
      assert.equal(h.view().usageLive.at(-1).cell.split('|').at(-1), expected);
      assert.equal(h.view().effort, 'high');
      await h.event('turn.complete', { turnId: step.turnId });
      const day = Object.values(h.preferences.get('usage:v1:s1').days)[0];
      assert.deepEqual(
        Object.keys({ ...day.cells, ...day.uncompared }).map((key) => key.split('|').at(-1)),
        [expected],
      );
    },
  ));

test('native fallback keeps the original event and observes only known effort', () =>
  eachRow(
    [
      ['held', 'high'],
      ['unsupported', null],
      ['missing', null],
      ['per-step', 'medium'],
    ],
    ([scenario]) => `native fallback keeps the original event and observes only known effort: ${scenario}`,
    async ([scenario, expected]) => {
      const haiku = scenario === 'unsupported' ? { efforts: ['medium'], capability: { medium: 1 } } : {};
      const h = fixture(undefined, haiku);
      await pinned(h);
      h.settings({ availableModels: ['opus'] });
      if (scenario === 'per-step') h.settings({ availableModels: [] });
      if (scenario === 'missing' || scenario === 'per-step') {
        if (scenario === 'missing') h.state.delete('loops:first');
        else h.env.set('CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS', '1');
        await h.event('session.start', { cwd: '/fixture' });
      }
      await drain(h.step(tool));
      assert.deepEqual(h.requests[1], tool);
      assert.equal(h.view().effort, expected);
      assert.equal(h.view().delegatedEffort, expected);
      assert.equal(h.loop().lastRequest.effort, expected);
      assert.equal(h.loop().auto.fallback.incumbent.effort, expected);
      assert.equal(h.loop().auto.fallback.servedRoute, `${step.model}@${expected ?? 'session'}`);
      await h.event('turn.complete', { turnId: step.turnId });
      assert.equal(h.state.get('lines:rl-t1').value.effort, expected);
      if (scenario === 'held' || scenario === 'unsupported') {
        const row = h.preferences.get('decisions:v1:s1').rows.findLast((item) => item.kind === 'observed');
        const route = `${tool.model}@${expected ?? 'session'}`;
        assert.equal(row.route, route);
        assert.equal(row.auto.outcome, 'no-route');
        assert.equal(row.auto.route, null);
        const recent = await h.event('command.run', { command: 'router', args: 'decisions' });
        assert.ok(recent.text.includes(route));
      }
    },
  ));

test('a matching native fallback survives a lost reply write', () =>
  eachRow(
    [false, true],
    (reload) => `a matching native fallback survives a lost reply write${reload ? ' and reload' : ''}`,
    async (reload) => {
      const h = fixture();
      await pinned(h);
      const { set } = h.$.state;
      h.$.state.set = async (ref, value, options) =>
        ref.id === 'main' ? { isSet: false, version: 99 } : set(ref, value, options);
      const fallback = { ...tool, model: opus };
      await drain(h.step(fallback));
      h.$.state.set = set;
      assert.deepEqual(h.requests[1], fallback);
      assert.equal(h.view().actualModel, opus);
      assert.equal(h.view().effort, null, 'Opus only lists xhigh, not the held high');
      assert.equal(h.loop().suspended, false);
      const next = reload ? fixture(h) : h;
      const echo = { ...tool, index: 2, effort: 17 };
      await drain(next.step(echo));
      assert.deepEqual(next.requests.at(-1), echo);
      assert.equal(next.loop().suspended, true);
    },
  ));

test('a per-step host can suspend a resumed turn without a first-effort record', async () => {
  const h = fixture();
  h.env.set('CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS', '1');
  await pinned(h);
  await h.event('session.start', { cwd: '/fixture' });
  const { set } = h.$.state;
  h.$.state.set = async (ref, value, options) =>
    ref.id === 'main' ? { isSet: false, version: 99 } : set(ref, value, options);
  const fallback = { ...tool, model: opus };
  await drain(h.step(fallback));
  h.$.state.set = set;
  const echo = { ...tool, index: 2 };
  await drain(h.step(echo));
  assert.deepEqual(h.requests.at(-1), echo);
});
