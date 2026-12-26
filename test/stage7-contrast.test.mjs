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
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);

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
