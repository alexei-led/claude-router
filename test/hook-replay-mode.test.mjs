import assert from 'node:assert/strict';
import test from 'node:test';
import { replayAuto, replayTable } from '../lib/replay.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, step, traceOf } from './harness.mjs';
import { jevResponse } from './helpers.mjs';
import { eachRow } from './table.mjs';

test('effort replay follows session eligibility', () =>
  eachRow(
    [
      ['quality', { balanced: 'never' }, true],
      ['cost', { cost: 'never' }, false],
    ],
    ([mode]) => `effort replay follows ${mode} session eligibility`,
    async ([mode, autoUse, accepted]) => {
      const runs = [];
      for (const routingEngine of ['shadow', 'auto']) {
        const h = harness(JEV_KEY);
        h.files.set(CONFIG, JSON.stringify({ routingEngine, models: { haiku: { autoUse } } }));
        answering(h, jevResponse('low', { low: 1 }));
        await h.event('session.start', { cwd: '/fixture' });
        await h.event('command.run', { command: 'router', args: 'off' });
        await h.event('turn.start', { turnId: 'first', text: 'Synthetic task' });
        await drain(h.step({ ...step, turnId: 'first', effort: 'medium' }));
        await h.event('turn.complete', { turnId: 'first' });
        await h.event('command.run', { command: 'router', args: 'on' });
        await h.event('command.run', { command: 'router', args: `mode ${mode}` });
        await h.event('command.run', { command: 'router', args: 'effort up' });
        await h.event('turn.start', { turnId: 'effort', text: 'Synthetic continuation' });
        await drain(h.step({ ...step, turnId: 'effort', effort: 'medium' }));
        await h.event('turn.complete', { turnId: 'effort' });
        runs.push({ requests: h.requests, trace: traceOf(h), view: h.view() });
      }
      for (const run of runs) {
        assert.equal(run.requests[0].model, 'claude-haiku-5-5');
        assert.equal(run.requests[0].effort, 'medium');
      }
      const trace = runs[0].trace;
      const rows = replayAuto(trace, replayTable(trace).rows);
      const row = rows.at(-1);
      if (accepted) {
        assert.equal(row.reason, 'effort-up');
        assert.deepEqual(row.pair, { model: runs[1].requests[1].model, effort: runs[1].requests[1].effort });
        assert.equal(row.pinned, true);
      } else {
        assert.equal(runs[1].view.reason, 'effort-unavailable');
        assert.equal(runs[1].requests.length, 1, 'native request is blocked by Auto eligibility');
        assert.equal(row.reason, 'mode-excluded');
        assert.equal(row.pair, null);
      }
    },
  ));
