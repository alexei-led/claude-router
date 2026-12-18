import assert from 'node:assert/strict';
import test from 'node:test';
import { renderBand } from '../lib/band.mjs';
import { DEFAULTS } from '../lib/config.mjs';
import { addTurnRow, decisionLines, decisionRow, readDecisions } from '../lib/decisions.mjs';
import { renderPanel } from '../lib/panel.mjs';
import { bandSegments } from '../lib/ui/model/band.mjs';
import { decisionsOf } from '../lib/ui/model/decisions.mjs';
import { ELEMENTS, quiet } from './harness.mjs';

const classic = { ...DEFAULTS, routingEngine: 'auto' };
const effort = { ...classic, autoPolicy: 'effort-first' };
const view = {
  mode: 'auto',
  phase: 'routed',
  tab: 'now',
  tier: 'low',
  selectedModel: 'claude-sonnet-5-5',
  effort: 'high',
};
const chip = (config) =>
  bandSegments(config, view, null, quiet)
    .flatMap((s) => s.parts)
    .filter((p) => p.chip)
    .map((p) => p.text);
const row = (auto, reason = 'dwell-held') =>
  decisionRow({
    at: 1,
    kind: 'start',
    engine: 'auto',
    decision: {
      tier: 'low',
      model: 'claude-sonnet-5-5',
      effort: 'high',
      reason,
      auto,
    },
  });

test('only effective effort-first Auto changes the engine chip', () => {
  assert.ok(chip(effort).includes(' auto · effort-first '));
  for (const config of [
    classic,
    { ...classic, autoPolicy: 'bad' },
    { ...effort, routingEngine: 'shadow' },
    { ...effort, routingEngine: 'table' },
  ])
    assert.ok(!chip(config).some((value) => value.includes('effort-first')));
});

test('goal-first identifies the policy on both surfaces and keeps the recorded target reason', () => {
  const config = { ...classic, autoPolicy: 'goal-first' };
  const decision = row({ policy: 'goal-first', targetReason: 'goal-first', move: 'startup' }, 'startup');
  const stored = readDecisions({ version: 1, since: 1, rows: [decision] }).rows;
  assert.match(decisionLines(stored)[0], /goal-first.*target.*goal-first/);
  assert.match(decisionsOf(config, stored).turns[0].why, /goal-first target/);
  for (const surface of ['terminal', 'desktop']) {
    const options = { surface, columns: 160, now: 100 };
    const actions = new Proxy({}, { get: () => () => {} });
    assert.match(JSON.stringify(renderPanel(ELEMENTS, config, view, null, actions, options)), /Goal-first Auto/);
    assert.match(JSON.stringify(renderBand(ELEMENTS, config, view, null, options, actions)), /auto · goal-first/);
  }
});

test('decision records accept only exact codes and keep classic shapes', () => {
  const valid = row({ policy: 'effort-first', targetReason: 'effort-first', move: 'dwell-held' });
  assert.equal(valid.auto.policy, 'effort-first');
  assert.equal(valid.auto.targetReason, 'effort-first');
  assert.deepEqual(readDecisions({ version: 1, since: 1, rows: [valid] }).rows[0], valid);
  for (const bad of ['effort-first<script>', '', {}, null]) {
    const invalid = row({ policy: bad, targetReason: bad });
    assert.equal('policy' in invalid.auto, false);
    assert.equal(invalid.auto.targetReason, null);
    const read = readDecisions({
      version: 1,
      since: 1,
      rows: [{ ...valid, auto: { ...valid.auto, policy: bad, targetReason: bad } }],
    }).rows[0];
    assert.equal('policy' in read.auto, false);
    assert.equal(read.auto.targetReason, null);
  }
  assert.equal('policy' in row({}).auto, false);
  const shadow = decisionRow({
    at: 1,
    kind: 'start',
    engine: 'shadow',
    alt: { policy: 'effort-first', targetReason: 'effort-first' },
  });
  assert.equal('policy' in shadow.alt, false);
  assert.equal(shadow.alt.targetReason, null);
});

test('decision lines distinguish a held target from a selected target without claiming a reply', () => {
  const auto = { policy: 'effort-first', targetReason: 'effort-first', move: 'dwell-held' };
  const held = decisionsOf(effort, [row(auto, 'dwell-held')]).turns[0].why;
  const selected = decisionsOf(effort, [row({ ...auto, move: 'downgrade' }, 'downgrade')]).turns[0].why;
  assert.match(held, /effort-first target/);
  assert.match(selected, /effort-first target/);
  assert.notEqual(held, selected);
  assert.match(decisionLines([row(auto)])[0], /effort-first.*target.*dwell-held/);
  assert.doesNotMatch(decisionLines([row({})])[0], /effort-first/);
  assert.doesNotMatch(decisionsOf(classic, [row({})]).turns[0].why, /effort-first/);
  const before = { ...row({}), kind: 'review' };
  const after = { ...row(auto), kind: 'review' };
  assert.equal(addTurnRow([before], after).length, 2);
});

test('terminal and graphical surfaces render the shared explanation without mutation or actions', () => {
  const originalConfig = structuredClone(effort);
  const originalView = structuredClone(view);
  let writes = 0;
  const actions = new Proxy(
    {},
    {
      get: () => () => {
        writes++;
      },
    },
  );
  for (const surface of ['terminal', 'desktop']) {
    const panel = renderPanel(ELEMENTS, effort, view, null, actions, { surface, columns: 160, now: 100 });
    const band = renderBand(ELEMENTS, effort, view, null, { surface, columns: 160, now: 100 }, actions);
    assert.match(JSON.stringify(panel), /Effort-first Auto/);
    assert.match(JSON.stringify(band), /auto · effort-first/);
  }
  assert.equal(writes, 0);
  assert.deepEqual(effort, originalConfig);
  assert.deepEqual(view, originalView);
});

test('untrusted policy and target strings do not leak into the active pane', () => {
  const snapshot = {
    engine: 'auto',
    route: 'sonnet@high',
    targetReason: 'effort-first private-text',
    outcome: 'meets-demand',
    demand: 1,
    requirement: 1,
    capability: 1,
    dwellAllowed: false,
    checkpoint: 'waiting',
    candidates: [],
  };
  const tree = renderPanel(ELEMENTS, effort, { ...view, routeSnapshot: snapshot }, null, quiet, { columns: 160 });
  assert.doesNotMatch(JSON.stringify(tree), /private-text/);
});

test('effort-first reviews coalesce only when the target assessment is unchanged', () => {
  const auto = {
    policy: 'effort-first',
    targetReason: 'effort-first',
    route: 'sonnet@medium',
    demand: 2,
    requirement: 2,
    capability: 2,
    outcome: 'meets-demand',
    move: 'dwell-held',
    reason: 'same-demand',
    headroom: false,
  };
  const review = (a, at) => ({ ...row(a), kind: 'review', at });
  const first = review(auto, 1);
  const same = addTurnRow([first], review(auto, 2));
  assert.equal(same.length, 1);
  assert.equal(same[0].n, 2);
  assert.deepEqual([same[0].at, same[0].last], [1, 2]);
  for (const [field, value] of Object.entries({
    route: 'sonnet@low',
    demand: 1.5,
    requirement: 1.5,
    capability: 1.5,
    outcome: 'declared-below-demand',
    move: 'downgrade-held',
    reason: 'downgrade',
    headroom: true,
    targetReason: 'prefer-plan',
  })) {
    const result = addTurnRow([first], review({ ...auto, [field]: value }, 2));
    assert.equal(result.length, 2, field);
    assert.equal(result[0].auto[field], first.auto[field], field);
  }
});

test('classic and shadow review coalescing retains its existing contract', () => {
  const review = (extra, at) => ({ ...row({ route: 'sonnet@medium', demand: 2, ...extra }), kind: 'review', at });
  assert.equal(addTurnRow([review({}, 1)], review({ route: 'sonnet@low', demand: 1 }, 2)).length, 1);
  const shadow = (route, at) =>
    decisionRow({
      at,
      kind: 'review',
      engine: 'shadow',
      decision: { model: 'claude-sonnet-5-5', effort: 'high' },
      alt: { route },
    });
  assert.equal(addTurnRow([shadow('sonnet@medium', 1)], shadow('sonnet@low', 2)).length, 2);
  assert.equal(addTurnRow([shadow('sonnet@medium', 1)], shadow('sonnet@medium', 2)).length, 1);
});
