// Claude Code sends a new effort on a tool-result step only for models that take it at the top level: on a 5.x Claude
// model with the experimental betas on, the turn keeps the effort of its first request. The router decides effort at
// the turn's start there, and what it records is what went out.
import assert from 'node:assert/strict';
import test from 'node:test';
import { replayTable } from '../lib/replay.mjs';
import { holdWireEffort, WIRE_EFFORT_FROM, wireEffortSupported, wireHoldOf } from '../lib/wire-effort.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, start, step, traceOf } from './harness.mjs';
import { assistant, jevResponse, toolResult, user } from './helpers.mjs';

const MEDIUM = { micro: 0, low: 0, medium: 0.95, high: 0.05, uncertain: 0 };
const model = 'claude-sonnet-5-6';

// The ops turn of hook-activity.test.mjs: Haiku at high, then Opus at medium once its own edits show it is coding.
async function opsTurn(h) {
  h.model(model);
  answering(h, jevResponse('medium', MEDIUM, 0, { ops: 0.9, code: 0.1 }, 'execute'));
  await start(h);
  await drain(h.step({ ...step, model }));
  h.messages(async () => [user('Run the worker brief.'), assistant('running', ['Bash']), toolResult('ok')]);
  await drain(h.step({ ...step, model, index: 1, messageCount: 3 }));
  h.messages(async () => [
    user('Run the worker brief.'),
    assistant('running', ['Bash']),
    toolResult('ok'),
    assistant('fixing', ['Edit']),
    toolResult('ok'),
  ]);
  await drain(h.step({ ...step, model, index: 2, messageCount: 5 }));
  await drain(h.step({ ...step, model, index: 3, messageCount: 7 }));
  return h.requests.map((r) => `${r.model}@${r.effort}`);
}

test('on a 5.x Claude model a tool step keeps the effort the turn began with, and the record says so', async () => {
  const h = harness(JEV_KEY);
  h.version(WIRE_EFFORT_FROM);
  assert.deepEqual(await opsTurn(h), [
    'claude-haiku-5-5@high',
    'claude-haiku-5-5@high',
    'claude-opus-5-6@high',
    'claude-opus-5-6@high',
  ]);
  assert.equal(h.loop().decision.model, 'claude-opus-5-6');
  assert.equal(h.loop().decision.effort, 'high');
  assert.match(h.toasts[0], /^Model changed: Haiku 5\.5 · high → Opus 5\.6 · high/);
  assert.deepEqual(h.view().lastSwitch.to, { tier: 'medium', model: 'claude-opus-5-6', effort: 'high' });
});

test('an observed move that only strengthens the effort is not announced when the wire keeps the old one', async () => {
  const h = harness(JEV_KEY);
  h.version(WIRE_EFFORT_FROM);
  h.files.set(
    CONFIG,
    JSON.stringify({
      activities: {
        ops: { medium: { model: 'haiku', effort: 'high' } },
        code: { medium: { model: 'haiku', effort: 'xhigh' } },
      },
    }),
  );
  assert.deepEqual(await opsTurn(h), Array(4).fill('claude-haiku-5-5@high'));
  assert.deepEqual(h.toasts, []);
  assert.equal(h.loop().decision.effort, 'high');
  assert.equal(h.view().lastSwitch ?? null, null);
});

test('with the experimental betas off every step takes the effort the router chose', async () => {
  const h = harness(JEV_KEY);
  h.version(WIRE_EFFORT_FROM);
  await h.$.env.set('CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS', '1');
  assert.deepEqual(await opsTurn(h), [
    'claude-haiku-5-5@high',
    'claude-haiku-5-5@high',
    'claude-opus-5-6@medium',
    'claude-opus-5-6@medium',
  ]);
  assert.equal(h.loop().decision.effort, 'medium');
});

test('the dwell and the served route follow the effort that was sent', async () => {
  const h = harness(JEV_KEY);
  h.version(WIRE_EFFORT_FROM);
  await opsTurn(h);
  assert.equal(h.loop().servedRoute, 'claude-opus-5-6@high');
});

test('a shadow trace of the held turn replays with no mismatch', async () => {
  const h = harness(JEV_KEY);
  h.version(WIRE_EFFORT_FROM);
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'shadow' }));
  await opsTurn(h);
  await h.event('turn.complete', { turnId: 't1' });
  assert.deepEqual(replayTable(traceOf(h)).mismatches, []);
});

test('only a model Claude Code states per message keeps the first effort', () => {
  const config = { effortPerMessage: true };
  const first = { turnId: 't', model: 'claude-sonnet-5-6', effort: 'low' };
  const step = { index: 1, turnId: 't', first };
  assert.deepEqual(wireHoldOf(config, step), { model: 'claude-sonnet-5-6', effort: 'low' });
  // The first step, another turn, a first request on another kind of model, and the betas off take any effort.
  assert.equal(wireHoldOf(config, { ...step, index: 0 }), null);
  assert.equal(wireHoldOf(config, { ...step, turnId: 'u' }), null);
  assert.equal(wireHoldOf(config, { ...step, first: { ...first, model: 'claude-opus-4-8' } }), null);
  assert.equal(wireHoldOf({ effortPerMessage: false }, step), null);
  const hold = wireHoldOf(config, step);
  const loop = (model) => ({ decision: { model, effort: 'high' } });
  assert.equal(holdWireEffort(loop('claude-opus-5-6'), hold).decision.effort, 'low');
  assert.equal(holdWireEffort(loop('claude-opus-4-8'), hold).decision.effort, 'high');
  assert.equal(holdWireEffort(loop('kimi-k3'), hold).decision.effort, 'high');
});

test('the hold applies from the build it was measured on, and older builds keep the old behavior', async () => {
  for (const [version, held] of [
    [WIRE_EFFORT_FROM, true],
    ['2.1.400', true],
    ['2.2.0', true],
    ['2.1.347', false],
    ['2.1.332', false],
  ]) {
    const h = harness(JEV_KEY);
    h.version(version);
    const efforts = [];
    await opsTurn(h);
    for (const r of h.requests) efforts.push(r.effort);
    assert.equal(new Set(efforts).size === 1, held, version);
  }
  assert.equal(wireEffortSupported('2.1.349-beta.1'), true);
  assert.equal(wireEffortSupported(undefined), false);
});
