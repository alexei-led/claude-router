import assert from 'node:assert/strict';
import test from 'node:test';
import { renderBand } from '../lib/band.mjs';
import { DEFAULTS } from '../lib/config.mjs';
import { evaluateReplay, replayAuto, replayTable } from '../lib/replay.mjs';
import { TRACE_PREFIX } from '../lib/replay-trace.mjs';
import { answering, band, CONFIG, drain, ELEMENTS, harness, JEV_KEY, quiet, step, texts, traceOf } from './harness.mjs';
import { assistant, jevResponse, toolResult, user } from './helpers.mjs';
import { eachRow } from './table.mjs';

const MODELS = {
  haiku: { capability: { low: 0, medium: 0.5, high: 1, xhigh: 1.5, max: 1.5 } },
  sonnet: { capability: { low: 1, medium: 1.5, high: 2, xhigh: 2, max: 2 } },
  opus: { capability: { low: 2, medium: 2.5, high: 3, xhigh: 3, max: 3 } },
  fable: { capability: { low: 3, medium: 3, high: 3, xhigh: 3, max: 3 } },
};

async function mainTurn(h, id, continuation = false, complete = true) {
  const messages = continuation
    ? [user('Synthetic task.'), assistant('Synthetic tool call.', ['Read']), toolResult('Synthetic tool result.')]
    : [user('Synthetic task.')];
  await h.event('turn.start', { turnId: id, text: 'Synthetic task.' });
  h.messages(async () => messages);
  await drain(h.step({ ...step, turnId: id, index: 0, messageCount: messages.length }));
  if (continuation) await drain(h.step({ ...step, turnId: id, index: 1, messageCount: messages.length }));
  h.messages(async () => [...messages, assistant('Synthetic completion.')]);
  if (complete) await h.event('turn.complete', { turnId: id });
}

test('shadow one-turn effort replay matches sent requests and keeps exposure text-free', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'shadow', models: MODELS }));
  answering(h, jevResponse('high', { high: 1 }));
  await h.event('session.start', { cwd: '/fixture' });
  await h.event('command.run', { command: 'router', args: 'pin high' });
  await mainTurn(h, 't1');
  const first = h.requests[0];
  assert.notEqual(first.model, step.model, 'first route differs from session model');
  assert.equal(first.effort, 'xhigh');
  const expected = 'max';
  await h.event('command.run', { command: 'router', args: 'effort up' });
  await mainTurn(h, 't2', true);
  await mainTurn(h, 't3');
  const trace = traceOf(h);
  assert.equal(h.requests[1].model, first.model);
  assert.equal(h.requests[1].effort, expected);
  assert.equal(h.requests[2].model, first.model);
  assert.equal(h.requests[2].effort, expected);
  assert.equal(h.requests[3].model, first.model);
  assert.notEqual(h.requests[3].effort, expected, 'the next unpinned turn returns to normal routing');
  const table = replayTable(trace);
  assert.deepEqual(table.mismatches, []);
  const auto = replayAuto(trace, table.rows);
  assert.equal(auto.length, h.requests.length);
  assert.equal(auto[1].pair.model, first.model);
  assert.equal(auto[1].pair.effort, expected);
  assert.equal(auto[2].pair.model, first.model);
  assert.equal(auto[2].pair.effort, expected);
  assert.equal(auto[1].pinned, true);
  assert.equal(auto[2].pinned, true);
  assert.equal(auto[3].pinned, false);
  const evaluation = evaluateReplay([{ version: 1, sessions: { [`${TRACE_PREFIX}s1`]: trace } }]);
  assert.equal(evaluation.fidelity.passed, true);
  assert.equal(evaluation.exposureDiagnostic.capturedMainTurns, 3);
  assert.equal(evaluation.exposureDiagnostic.eligibleRoutedTurns, 1);
  assert.deepEqual(evaluation.exposureDiagnostic.modes, { balanced: { sessions: 1, turns: 1 } });
  const mode = evaluation.sessions[0].modes.balanced;
  assert.equal(mode.table.requests, 4);
  assert.deepEqual(mode.table.explicitEffort, { requests: 2, effortMix: { max: 2 } });
  assert.equal(mode.auto.requests, 4);
  assert.deepEqual(mode.auto.explicitEffort, { requests: 2, effortMix: { max: 2 } });
  assert.equal(
    Object.values(mode.explicitEffortDisagreementByDemandActivity).reduce((n, bucket) => n + bucket.requests, 0),
    2,
  );
  assert.equal(Object.hasOwn(mode, 'effortMix'), false);
  assert.equal(JSON.stringify(trace).includes('Synthetic task.'), false);
  assert.equal(JSON.stringify(trace).includes('Synthetic completion.'), false);
});

test('a changed model allowlist refuses a queued effort without retrying it', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'shadow', models: MODELS }));
  answering(h, jevResponse('high', { high: 1 }));
  await h.event('session.start', { cwd: '/fixture' });
  await h.event('command.run', { command: 'router', args: 'pin high' });
  await mainTurn(h, 'first');
  const served = h.requests[0];
  await h.event('command.run', { command: 'router', args: 'effort down' });
  assert.ok(h.view().pendingEffort);
  h.settings({ availableModels: ['haiku'] });
  await mainTurn(h, 'changed', false, false);
  assert.equal(h.requests[1].model, step.model, 'the native request passes through rather than substituting a model');
  assert.equal(h.view().reason, 'effort-unavailable');
  const refusal = (await band(h, { bodyColumns: 60 })).line;
  assert.match(refusal, /effort|unavailable/i, 'the refused effort is visible in the band');
  assert.equal(h.view().pendingEffort, null, 'a successfully written refusal consumes the one-turn choice');
  assert.notEqual(served.model, h.requests[1].model);
  h.settings({ availableModels: ['haiku', 'sonnet', 'opus', 'fable'] });
  await drain(h.step({ ...step, turnId: 'changed', index: 1, messageCount: 1 }));
  assert.equal(h.requests[2].model, step.model, 'the same turn remains refused after the allowlist recovers');
  assert.equal(h.view().reason, 'effort-unavailable');
  await h.event('turn.complete', { turnId: 'changed' });
  await mainTurn(h, 'ordinary');
  assert.equal(h.requests[3].model, served.model, 'the next ordinary turn resumes normal routing');
  assert.notEqual(h.requests[3].effort, h.requests[1].effort);
});

test('narrow terminal and desktop bands show and cancel the queued effort', async () => {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ routingEngine: 'shadow', models: MODELS }));
  answering(h, jevResponse('high', { high: 1 }));
  await h.event('session.start', { cwd: '/fixture' });
  await h.event('command.run', { command: 'router', args: 'pin high' });
  await mainTurn(h, 'first');
  await h.event('command.run', { command: 'router', args: 'effort down' });
  const terminal = (await band(h, { bodyColumns: 60 })).line;
  const desktop = texts(
    renderBand(ELEMENTS, DEFAULTS, h.view(), null, { surface: 'desktop', columns: 60 }, quiet),
  ).join(' ');
  assert.match(terminal, /→.*opus.*high.*cache shared/i);
  assert.match(desktop, /→.*opus.*high.*cache shared/i);
  await h.event('command.run', { command: 'router', args: 'effort cancel' });
  assert.equal(h.view().pendingEffort, null);
  const cancelled = (await band(h, { bodyColumns: 60 })).line;
  const desktopCancelled = texts(
    renderBand(ELEMENTS, DEFAULTS, h.view(), null, { surface: 'desktop', columns: 60 }, quiet),
  ).join(' ');
  assert.doesNotMatch(cancelled, /→.*opus.*high/i);
  assert.doesNotMatch(desktopCancelled, /→.*opus.*high/i);
});

test('a refusal reason stays visible at 60 columns', () =>
  eachRow(
    ['effort-unavailable', 'history-incompatible'].flatMap((reason) =>
      ['terminal', 'desktop'].map((surface) => [reason, surface]),
    ),
    ([reason, surface]) => `${surface} retains the ${reason} refusal at 60 columns`,
    ([reason, surface]) => {
      const view = { mode: 'auto', phase: 'ready', reason, nativeModel: 'claude-haiku-5-5', nativeEffort: 'medium' };
      const shown = texts(renderBand(ELEMENTS, DEFAULTS, view, null, { surface, columns: 60 }, quiet)).join(' ');
      const phrase = reason === 'effort-unavailable' ? 'effort unavailable' : 'incompatible history';
      assert.equal(shown.toLowerCase().split(phrase).length - 1, 1, shown);
    },
  ));
