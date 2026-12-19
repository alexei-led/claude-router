import assert from 'node:assert/strict';
import test from 'node:test';
import { renderBand } from '../lib/band.mjs';
import { DEFAULTS } from '../lib/config.mjs';
import { addTurnRow, decisionLines, decisionRow, readDecisions } from '../lib/decisions.mjs';
import { renderPanel } from '../lib/panel.mjs';
import { bandSegments } from '../lib/ui/model/band.mjs';
import { decisionsOf } from '../lib/ui/model/decisions.mjs';
import { controls, ELEMENTS, quiet } from './harness.mjs';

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

test('all automatic policies show one Auto chip; Table and Shadow retain their controls', () => {
  for (const autoPolicy of ['classic', 'effort-first', 'goal-first', 'session', 'episode'])
    assert.ok(chip({ ...classic, autoPolicy }).includes(' auto '), autoPolicy);
  assert.ok(!chip({ ...effort, routingEngine: 'table' }).includes(' auto '));
  assert.ok(chip({ ...effort, routingEngine: 'shadow' }).includes(' shadow '));
});

test('normal surfaces hide internal policy labels while diagnostics retain them', () => {
  for (const autoPolicy of ['effort-first', 'goal-first', 'session', 'episode']) {
    const config = { ...classic, autoPolicy };
    const decision = row({ policy: autoPolicy, targetReason: autoPolicy, move: 'startup' }, 'startup');
    const stored = readDecisions({ version: 1, since: 1, rows: [decision] }).rows;
    assert.ok(decisionLines(stored)[0].includes(autoPolicy));
    assert.match(decisionsOf(config, stored).turns[0].why, /preferred target/);
    const routeSnapshot = {
      engine: 'auto',
      route: 'sonnet@high',
      targetReason: autoPolicy,
      outcome: 'meets-demand',
      demand: 1,
      requirement: 1,
      capability: 1,
      dwellAllowed: true,
      checkpoint: 'met',
      candidates: [],
    };
    for (const surface of ['terminal', 'desktop']) {
      const options = { surface, columns: 160, now: 100 };
      const actions = new Proxy({}, { get: () => () => {} });
      const panel = JSON.stringify(
        renderPanel(ELEMENTS, config, { ...view, routeSnapshot, decisionRows: stored }, null, actions, options),
      );
      const band = JSON.stringify(renderBand(ELEMENTS, config, view, null, options, actions));
      const forbidden =
        autoPolicy === 'session'
          ? /Session Auto|session target|auto · session|· session ·/
          : new RegExp(autoPolicy, 'i');
      assert.doesNotMatch(panel, forbidden, `${surface} ${autoPolicy}`);
      assert.doesNotMatch(band, forbidden, `${surface} ${autoPolicy}`);
      assert.match(panel, /preferred route/);
      assert.match(band, /auto/);
    }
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
  assert.match(held, /preferred target/);
  assert.match(selected, /preferred target/);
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
    assert.doesNotMatch(JSON.stringify(panel), /Effort-first Auto/);
    assert.match(JSON.stringify(band), /auto/);
    assert.doesNotMatch(JSON.stringify(band), /effort-first/);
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

test('normal picker offers Table and Auto; active Shadow stays visible and can be exited on both surfaces', () => {
  for (const surface of ['terminal', 'desktop']) {
    for (const engine of ['table', 'auto', 'shadow']) {
      const picked = [];
      const tree = renderPanel(
        ELEMENTS,
        { ...DEFAULTS, routingEngine: engine },
        view,
        null,
        { ...quiet, engine: (value) => picked.push(value) },
        { surface, columns: 160 },
      );
      const text = JSON.stringify(tree);
      const buttons = controls(tree).filter((one) => one.key === 'engine-table' || one.key === 'engine-auto');
      assert.equal(buttons.length, 2, `${surface} ${engine}`);
      for (const button of buttons) button.onPress();
      assert.deepEqual(picked, ['table', 'auto']);
      assert.match(text, /engine-table/);
      assert.match(text, /engine-auto/);
      if (engine === 'shadow') assert.match(text, /engine-shadow/);
      else assert.doesNotMatch(text, /engine-shadow/);
    }
  }
});
