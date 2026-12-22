import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULTS } from '../lib/config.mjs';
import { bindEffort } from '../lib/effort-override.mjs';
import { effortRoute } from '../lib/effort-route.mjs';
import { replayAuto, replayTable } from '../lib/replay.mjs';
import { newTrace, readTrace, storedTrace, traceEvent, traceOperation } from '../lib/replay-trace.mjs';
import { emptyLoop } from '../lib/route.mjs';

const at = 1_800_000_000_000;
const physical = 'claude-haiku-5-5';
const makeRecord = ({ routingEngine = 'table', held = [] } = {}) => {
  const config = { ...DEFAULTS, routingEngine };
  const loop = {
    ...emptyLoop(config, physical),
    turnId: 'before',
    decision: {
      tier: 'medium',
      activity: null,
      floorActivity: null,
      route: { model: 'opus', effort: 'medium' },
      model: 'claude-opus-5-6',
      effort: 'medium',
      reason: 'startup',
      pinned: false,
    },
    route: { model: 'opus', effort: 'medium' },
  };
  const binding = bindEffort(config, { model: 'claude-opus-5-6', effort: 'medium' }, 'up');
  const facts = {
    turnKey: 'turn-1',
    effort: 'medium',
    contextTokens: 1000,
    hasImages: false,
    continuation: false,
    progress: false,
    midTurn: false,
    models: {},
    lastRequest: null,
    historyMeasured: true,
  };
  const base = {
    facts,
    effort: 'medium',
    nativeModel: physical,
    availableModels: undefined,
    held,
    contextKnown: true,
    contextTokens: 1000,
  };
  const first = effortRoute(config, loop, { ...base, facts, engineModel: physical, effortOverride: binding, now: at });
  const choose = traceOperation('choose', at, { ...base, effortOverride: binding }, first);
  const second = effortRoute(config, first, {
    ...base,
    facts: { ...facts, turnKey: 'turn-1' },
    engineModel: physical,
    effortOverride: binding,
    now: at + 1,
  });
  const continuation = traceOperation(
    'continue',
    at + 1,
    { ...base, actualHasImages: false, effortOverride: binding },
    second,
  );
  const record = newTrace(at, { configured: config, config, loop });
  record.events.push(
    traceEvent({
      type: 'request',
      seq: 2,
      at,
      turn: 1,
      index: 0,
      messageCount: 1,
      model: first.decision.model,
      effort: first.decision.effort,
      mode: 'auto',
      engineModel: physical,
      engineEffort: 'medium',
      operations: [choose, continuation],
    }),
  );
  return record;
};

test('packed effort choose and continuation replay through Table and Auto without normal proposals', () => {
  const tableRecord = readTrace(storedTrace(makeRecord()));
  const table = replayTable(tableRecord);
  assert.deepEqual(table.mismatches, []);
  assert.equal(table.rows[0].pair.model, 'claude-opus-5-6');
  assert.equal(table.rows[0].pair.effort, 'high');
  const autoRecord = readTrace(storedTrace(makeRecord({ routingEngine: 'auto' })));
  const autoTable = replayTable(autoRecord);
  assert.deepEqual(autoTable.mismatches, []);
  const auto = replayAuto(autoRecord, autoTable.rows);
  assert.equal(auto[0].pair.model, 'claude-opus-5-6');
  assert.equal(auto[0].pair.effort, 'high');
  assert.equal(auto[0].pinned, true);
  assert.equal(auto[0].reason, 'effort-up');
});

test('refusal replays as native pass-through and survives continuation', () => {
  const record = readTrace(storedTrace(makeRecord({ held: ['claude-opus-5-6'] })));
  const table = replayTable(record);
  assert.deepEqual(table.mismatches, []);
  assert.equal(table.rows[0].pair.model, physical);
  assert.equal(table.rows[0].external, true);
  const auto = replayAuto(record, table.rows);
  assert.equal(auto[0].pair.model, physical);
  assert.equal(auto[0].reason, 'effort-unavailable');
});

test('Auto effort eligibility follows the recorded session mode', () => {
  const record = readTrace(storedTrace(makeRecord({ routingEngine: 'auto' })));
  record.events[0].configured.models.opus.autoUse = { balanced: 'never' };
  const table = replayTable(record);
  table.rows[0].mode = 'quality';
  const [row] = replayAuto(record, table.rows);
  assert.equal(row.reason, 'effort-up');
  assert.equal(row.pair?.model, 'claude-opus-5-6');
});

test('refused effort does not grant recovery eligibility to native passthrough', () => {
  const record = readTrace(storedTrace(makeRecord({ routingEngine: 'auto', held: ['claude-opus-5-6'] })));
  record.events[0].configured.models.haiku.autoUse = { balanced: 'recovery' };
  const table = replayTable(record);
  const [row] = replayAuto(record, table.rows);
  assert.equal(row.reason, 'mode-excluded');
  assert.equal(row.pair, null);
});
