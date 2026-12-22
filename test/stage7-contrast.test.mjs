import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { profile } from '../experiments/adaptive/stage6-client.mjs';
import { compareLedger, comparePilot, returnSensitivity } from '../experiments/adaptive/stage7-contrast.mjs';
import { loadConfig } from '../lib/config.mjs';
import { routeCacheKey } from '../lib/cost.mjs';
import { episodeCost } from '../lib/episode-cost.mjs';

const ledger = JSON.parse(
  readFileSync(new URL('../experiments/mod-router/results/stage6-ledger.json', import.meta.url)),
);
const pilot = JSON.parse(
  readFileSync(new URL('../experiments/mod-router/results/router-2-session-pilot.json', import.meta.url)),
);
const decode = (rows, fields) => rows.map((row) => Object.fromEntries(fields.map((field, i) => [field, row[i]])));
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);
const price = (r, rate) => (rate * (r.input - r.read - r.write + 0.05 * r.read + 2 * r.write + 5 * r.output)) / 1e6;

test('stage 6 comparisons use only the verified native prefix and the full routed pair', () => {
  const result = compareLedger(ledger);
  assert.equal(result.native54.turns, 54);
  assert.equal(result.native54.grade.passed, 25);
  assert.equal(result.native54.grade.total, 26);
  assert.equal(result.session54.grade.passed, 26);
  assert.equal(result.release60.grade.passed, 35);
  assert.equal(result.session60.grade.passed, 35);
  const native = decode(ledger.controls.verifiedPrefix, ledger.controls.fields);
  near(
    result.native54.usd,
    native.reduce((sum, row) => sum + price(row, 2), 0),
  );
  assert.equal(
    result.native54.ms,
    native.reduce((sum, row) => sum + row.ms, 0),
  );
  near(result.sessionVsNative54.usdPct, 100 * (result.session54.usd / result.native54.usd - 1));
  near(result.sessionVsRelease60.msPct, 100 * (result.session60.ms / result.release60.ms - 1));
  assert.deepEqual(result.sessionVsNative54.gradeChanges, [{ turn: 15, from: [6, 7], to: [7, 7] }]);
});

test('return scenarios are calculated from recorded token counts and first-request reads once', () => {
  for (const arm of ['effort-first', 'session']) {
    const rows = decode(ledger.arms.find((entry) => entry.arm === arm).turns, ledger.fields);
    const selected = rows.filter((row) => row.turn >= 16 && row.turn <= 29);
    const first = ledger.returnInputs.find((entry) => entry.arm === arm).first;
    const entry = first.find((row) => row.turn === 16);
    const reentry = first.find((row) => row.turn === 30);
    const stay = selected.reduce((sum, row) => sum + price(row, 4), 0);
    const hot = selected.reduce((sum, row) => sum + price(row, 2), 0) - stay;
    const entryPremium = (entry.read * 3.9) / 1e6;
    const backPremium = (reentry.read * 7.8) / 1e6;
    const actual = returnSensitivity(ledger, arm);
    near(actual.stayUsd, stay);
    near(actual.coldEntryPremiumUsd, entryPremium);
    near(actual.coldReentryPremiumUsd, backPremium);
    near(actual.scenarios.find((s) => s.entry === 'hot' && s.reentry === 'hot').deltaUsd, hot);
    near(
      actual.scenarios.find((s) => s.entry === 'cold' && s.reentry === 'cold').deltaUsd,
      hot + entryPremium + backPremium,
    );
    near(
      actual.scenarios.find((s) => s.entry === 'partial' && s.reentry === 'partial').deltaUsd,
      hot + (entryPremium + backPremium) / 2,
    );
    near(actual.crossover.coldEntryReentryMissFraction, -(hot + entryPremium) / backPremium);
  }
});

test('four-turn pilot is reconciled independently from scored receipt counters', () => {
  const result = comparePilot(pilot);
  for (const arm of ['native', 'effort-first', 'session']) {
    const cells = pilot.sessions.filter((s) => s.arm === arm && s.repeat > 0);
    const rows = cells.flatMap((s) => decode(s.turns, pilot.fields));
    assert.equal(result[arm].sessions, 6);
    assert.equal(result[arm].turns, 24);
    assert.equal(result[arm].checksPassed, 12);
    near(
      result[arm].usd,
      rows.reduce((sum, row) => sum + price(row, 2), 0),
    );
    assert.equal(
      result[arm].ms,
      rows.reduce((sum, row) => sum + row.ms, 0),
    );
  }
  assert.equal(result.limitations.diagnosticMessagesInHistory, true);
});

test('incomplete or malformed inputs cannot produce a complete comparison', () => {
  const missing = structuredClone(ledger);
  missing.controls.verifiedPrefix.pop();
  assert.throws(() => compareLedger(missing));
  const corrupt = structuredClone(ledger);
  corrupt.arms[0].turns[15][ledger.fields.indexOf('read')] = -1;
  assert.throws(() => returnSensitivity(corrupt, 'effort-first'));
  const partialPilot = structuredClone(pilot);
  partialPilot.sessions.find((session) => session.repeat > 0).turns.pop();
  assert.throws(() => comparePilot(partialPilot));
  assert.throws(() => returnSensitivity(ledger, 'native'));
});

test('the recorded crossover reverses the sign and does not model time or grades', () => {
  for (const arm of ['effort-first', 'session']) {
    const analysis = returnSensitivity(ledger, arm);
    assert.equal(analysis.scenarios.length, 9);
    const scenario = (entry, reentry) => analysis.scenarios.find((s) => s.entry === entry && s.reentry === reentry);
    assert.ok(scenario('cold', 'hot').deltaUsd < 0);
    assert.ok(scenario('cold', 'cold').deltaUsd > 0);
    const fraction = analysis.crossover.coldEntryReentryMissFraction;
    assert.ok(fraction > 0 && fraction < 1);
    near(scenario('cold', 'hot').deltaUsd + fraction * analysis.coldReentryPremiumUsd, 0);
    assert.equal(analysis.assumptions.modeledTimeAndGrade, null);
  }
});

test('reconstructed deltas match both committed reports without pooling', () => {
  const ledgerReport = compareLedger(ledger);
  const pilotReport = comparePilot(pilot);
  const round = (n) => Number(n.toFixed(2));
  for (const key of ['releaseVsNative54', 'sessionVsNative54', 'sessionVsRelease60']) {
    const receiptKey = key === 'releaseVsNative54' ? 'effort-firstVsNative54' : key;
    assert.equal(round(ledgerReport[key].usdPct), ledger.comparisons[receiptKey].usd);
    assert.equal(round(ledgerReport[key].msPct), ledger.comparisons[receiptKey].ms);
  }
  for (const [key, baseline, candidate] of [
    ['releaseVsNative', 'native', 'effort-first'],
    ['sessionVsNative', 'native', 'session'],
    ['sessionVsRelease', 'effort-first', 'session'],
  ]) {
    const pair = pilot.pairs.find(({ a, b }) => a === baseline && b === candidate);
    assert.equal(round(pilotReport[key].usdPct), pair.deltaUsdPct);
    assert.equal(round(pilotReport[key].msPct), pair.deltaMsPct);
    assert.equal(pilotReport[key].cheaper, pair.cheaper);
    assert.equal(pilotReport[key].faster, pair.faster);
    assert.equal(pilotReport[key].gradeChanges, 0);
  }
  assert.equal(ledgerReport.sessionVsNative54.wallMs, null);
  assert.equal(ledgerReport.sessionVsRelease60.wallMs, ledger.full.session.wallMs - ledger.full['effort-first'].wallMs);
});

test('the live cost gate refuses both observed turn-16 contexts even with long, output-heavy work', () => {
  // The recorded run was on 5.5; the live gate knows only the current ids, so run its contexts through those.
  const recorded = profile('episode');
  const userFile = {
    ...recorded,
    models: {
      sonnet: { ...recorded.models.sonnet, id: 'claude-sonnet-5-6' },
      opus: { ...recorded.models.opus, id: 'claude-opus-5-6' },
    },
  };
  const config = loadConfig({ provider: 'stage7', userFile });
  const from = { model: 'opus', effort: 'xhigh' },
    to = { model: 'sonnet', effort: 'low' };
  const now = 100000;
  for (const { arm, first } of ledger.returnInputs) {
    const entry = first.find((r) => r.turn === 16);
    const away = returnSensitivity(ledger, arm).requestsAwayOnSonnetReturn;
    const facts = {
      contextTokens: entry.input,
      requests: away + 1,
      models: {
        [routeCacheKey(config, from)]: { lastAt: now, requests: away + 1, prefixTokens: entry.read },
        [routeCacheKey(config, to)]: { lastAt: now, requests: 1, prefixTokens: entry.input },
      },
    };
    for (const horizon of [1, 5, returnSensitivity(ledger, arm).requests, 64]) {
      for (const outputTokens of [0, entry.output, 65536]) {
        const cost = episodeCost(config, { from, to, now, facts, horizon, outputTokens });
        assert.equal(cost.status, 'keep');
        near(cost.shortMissUsd, (7.8 * entry.input + 3.8 * entry.read) / 1e6);
      }
    }
  }
});
