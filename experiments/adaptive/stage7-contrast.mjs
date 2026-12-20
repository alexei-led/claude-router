// Reconstruct the two public receipt sets independently. This module does not run a model or a trial.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const ARMS = ['native', 'effort-first', 'session'];
const SONNET = 'claude-sonnet-5-5';
const OPUS = 'claude-opus-5-5';
// Price schedule used by the recorded runs: fresh, read, one-hour write, output, per million tokens.
const RATES = { [SONNET]: [2, 0.1, 4, 10], [OPUS]: [4, 0.2, 8, 20] };
const TOKENS = ['input', 'read', 'write', 'output'];
const SUMS = ['requests', ...TOKENS, 'ms', 'jev'];
const validCount = (n) => Number.isSafeInteger(n) && n >= 0;
const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);
const percentage = (base, candidate) => (base > 0 ? 100 * (candidate / base - 1) : null);
const modelOf = (pair) => (typeof pair === 'string' ? pair.split('@')[0] : null);
function requireFact(ok, label) {
  if (!ok) throw new Error(`Stage 7 contrast: ${label}`);
}

function price(row, model) {
  const rates = Object.hasOwn(RATES, model) ? RATES[model] : null;
  requireFact(
    rates && TOKENS.every((k) => validCount(row[k])) && row.read + row.write <= row.input,
    'token or model evidence',
  );
  const [input, read, write, output] = rates;
  return ((row.input - row.read - row.write) * input + row.read * read + row.write * write + row.output * output) / 1e6;
}

function decode(rows, fields, length, position, fixedModel = null) {
  requireFact(Array.isArray(fields) && new Set(fields).size === fields.length, 'field header');
  requireFact(Array.isArray(rows) && rows.length === length, 'turn count');
  return rows.map((raw, i) => {
    requireFact(Array.isArray(raw) && raw.length === fields.length, 'row width');
    const row = Object.fromEntries(fields.map((field, j) => [field, raw[j]]));
    requireFact(row[position] === i + 1, 'turn order');
    const model = fixedModel ?? modelOf(row.requestedPair ?? row.pair);
    const usd = price(row, model);
    requireFact(Number.isFinite(row.usd) && Math.abs(row.usd - usd) < 1e-7, 'receipt price mismatch');
    requireFact(
      ['requests', 'ms'].every((k) => validCount(row[k])) &&
        row.requests > 0 &&
        (validCount(row.jev) || (fixedModel === SONNET && position === 'turn' && row.jev === undefined)),
      'request, time or classifier evidence',
    );
    return { ...row, model, usd, jev: row.jev ?? 0 };
  });
}

function summarize(rows) {
  return { turns: rows.length, ...Object.fromEntries([...SUMS, 'usd'].map((key) => [key, sum(rows, key)])) };
}

function grade(rows) {
  requireFact(
    rows.every(
      ([turn, passed, total]) =>
        validCount(turn) && validCount(passed) && validCount(total) && total > 0 && passed <= total,
    ),
    'grade evidence',
  );
  return {
    passed: rows.reduce((n, row) => n + row[1], 0),
    total: rows.reduce((n, row) => n + row[2], 0),
    checkpointsPassed: rows.filter(([, passed, total]) => passed === total).length,
    checkpoints: rows,
  };
}

function ledgerGrades(rows, turns) {
  const checkpoints = rows.filter((row) => row.grade != null);
  requireFact(
    checkpoints.length === turns.length &&
      checkpoints.every((row, i) => row.turn === turns[i] && Array.isArray(row.grade) && row.grade.length === 2),
    'ledger checkpoints',
  );
  return grade(checkpoints.map((row) => [row.turn, ...row.grade]));
}

function routedRows(data, arm) {
  requireFact(ARMS.slice(1).includes(arm), 'unknown routed arm');
  const matches = data.arms.filter((entry) => entry.arm === arm);
  requireFact(matches.length === 1 && data.full[arm]?.mixed === 0, 'routed arm identity or mixed-model turn');
  return decode(matches[0].turns, data.fields, 60, 'turn');
}

function measuredDelta(base, candidate) {
  requireFact(base.turns === candidate.turns, 'unmatched comparison horizon');
  return {
    usd: candidate.usd - base.usd,
    usdPct: percentage(base.usd, candidate.usd),
    ms: candidate.ms - base.ms,
    msPct: percentage(base.ms, candidate.ms),
    wallMs: base.wallMs == null || candidate.wallMs == null ? null : candidate.wallMs - base.wallMs,
    wallMsPct: base.wallMs == null || candidate.wallMs == null ? null : percentage(base.wallMs, candidate.wallMs),
  };
}

function ledgerDelta(base, candidate) {
  const gradeChanges = [];
  requireFact(base.grade.checkpoints.length === candidate.grade.checkpoints.length, 'unmatched ledger grades');
  for (const [i, [turn, passed, total]] of base.grade.checkpoints.entries()) {
    const [otherTurn, otherPassed, otherTotal] = candidate.grade.checkpoints[i];
    requireFact(turn === otherTurn && total === otherTotal, 'unmatched ledger grade denominator');
    if (passed !== otherPassed) gradeChanges.push({ turn, from: [passed, total], to: [otherPassed, otherTotal] });
  }
  return { ...measuredDelta(base, candidate), gradeChanges };
}

export function compareLedger(data) {
  const b = routedRows(data, 'effort-first');
  const c = routedRows(data, 'session');
  const native = decode(data.controls.verifiedPrefix, data.controls.fields, 54, 'turn', SONNET);
  const partial = data.controls.interrupted.find((attempt) => attempt.verifiedTurns === 54 && attempt.stopTurn === 55);
  requireFact(
    partial?.grades?.length === 3 && partial.grades.every((row) => Array.isArray(row) && row.length === 2),
    'native prefix grades',
  );
  const prefix = [15, 30, 45];
  const full = [...prefix, 55];
  const native54 = {
    ...summarize(native),
    grade: grade(partial.grades.map((row, i) => [prefix[i], ...row])),
    wallMs: null,
  };
  const summarizeRouted = (rows, checkpoints, wallMs = null) => ({
    ...summarize(rows),
    grade: ledgerGrades(rows, checkpoints),
    wallMs,
  });
  const release54 = summarizeRouted(b.slice(0, 54), prefix);
  const session54 = summarizeRouted(c.slice(0, 54), prefix);
  requireFact(validCount(data.full['effort-first'].wallMs) && validCount(data.full.session.wallMs), 'routed wall time');
  const release60 = summarizeRouted(b, full, data.full['effort-first'].wallMs);
  const session60 = summarizeRouted(c, full, data.full.session.wallMs);
  return {
    native54,
    release54,
    session54,
    release60,
    session60,
    releaseVsNative54: ledgerDelta(native54, release54),
    sessionVsNative54: ledgerDelta(native54, session54),
    sessionVsRelease60: ledgerDelta(release60, session60),
    limitations: { nativeStopTurn: 55, nativePostStopGradeExcluded: true, replicated: false, classifierCashUsd: null },
  };
}

// Only the two first requests lose a fraction of their recorded reads. Later requests, grades and time are not simulated.
export function returnSensitivity(data, arm) {
  const all = routedRows(data, arm);
  const middle = all.slice(15, 29);
  requireFact(
    [all[14], ...middle, all[29]].every(({ model }) => model === OPUS),
    'round-trip observed Opus episode',
  );
  const matches = data.returnInputs.filter((entry) => entry.arm === arm);
  requireFact(matches.length === 1, 'round-trip input identity');
  const firstRead = (turn) => {
    const first = matches[0].first.filter((row) => row.turn === turn);
    requireFact(first.length === 1 && first[0].model === OPUS, 'round-trip first request');
    price(first[0], OPUS);
    requireFact(
      TOKENS.every((k) => first[0][k] <= all[turn - 1][k]),
      'first request outside turn counters',
    );
    return first[0].read;
  };
  const entryRead = firstRead(16);
  const reentryRead = firstRead(30);
  const premium = (read, model) => (read * (RATES[model][2] - RATES[model][1])) / 1e6;
  const stayUsd = sum(middle, 'usd');
  const hotSonnetUsd = middle.reduce((total, row) => total + price(row, SONNET), 0);
  const coldEntryPremiumUsd = premium(entryRead, SONNET);
  const coldReentryPremiumUsd = premium(reentryRead, OPUS);
  const observedReentryTurnUsd = all[29].usd;
  const miss = Object.entries({ hot: 0, partial: 0.5, cold: 1 });
  const scenarios = miss.flatMap(([entry, entryMissFraction]) =>
    miss.map(([reentry, reentryMissFraction]) => {
      const modeledUsd =
        hotSonnetUsd + entryMissFraction * coldEntryPremiumUsd + reentryMissFraction * coldReentryPremiumUsd;
      return { entry, reentry, entryMissFraction, reentryMissFraction, deltaUsd: modeledUsd - stayUsd };
    }),
  );
  const breakEven = (saving, charge) => (charge > 0 && saving >= 0 && saving <= charge ? saving / charge : null);
  const savings = stayUsd - hotSonnetUsd;
  return {
    arm,
    window: [16, 29],
    reentryTurn: 30,
    requests: sum(middle, 'requests'),
    requestsAwayOnSonnetReturn: all[14].requests,
    stayUsd,
    hotSonnetUsd,
    entryRead,
    reentryRead,
    coldEntryPremiumUsd,
    coldReentryPremiumUsd,
    observedReentryTurnUsd,
    scenarios,
    crossover: {
      hotEntryReentryMissFraction: breakEven(savings, coldReentryPremiumUsd),
      partialEntryReentryMissFraction: breakEven(savings - coldEntryPremiumUsd / 2, coldReentryPremiumUsd),
      coldEntryReentryMissFraction: breakEven(savings - coldEntryPremiumUsd, coldReentryPremiumUsd),
      equalMissFraction: breakEven(savings, coldEntryPremiumUsd + coldReentryPremiumUsd),
    },
    modeled: true,
    assumptions: {
      fixedObservedRequestsAndTokens: true,
      firstRequestReadsReplacedWithOneHourWrites: true,
      modeledTimeAndGrade: null,
    },
  };
}

export function comparePilot(data) {
  const scored = data.sessions.filter((cell) => cell.repeat !== 0);
  const cells = new Map();
  for (const { arm, id, repeat, turns, wallMs } of scored) {
    requireFact(
      ARMS.includes(arm) && typeof id === 'string' && id && [1, 2].includes(repeat) && validCount(wallMs),
      'pilot cell',
    );
    const key = JSON.stringify([id, repeat]);
    const group = cells.get(key) ?? {};
    requireFact(!Object.hasOwn(group, arm), 'duplicate pilot cell');
    const rows = decode(turns, data.fields, 4, 'k', SONNET);
    requireFact(
      rows.every(
        (row, i) => modelOf(row.pair) === SONNET && (i % 2 ? typeof row.grade === 'boolean' : row.grade === null),
      ),
      'pilot model or grade',
    );
    group[arm] = { rows, wallMs };
    cells.set(key, group);
  }
  requireFact(
    cells.size === 6 &&
      new Set(scored.map(({ id }) => id)).size === 3 &&
      [...cells.values()].every((g) => ARMS.every((arm) => Object.hasOwn(g, arm))),
    'incomplete pilot matrix',
  );
  const groups = [...cells.values()];
  const totals = Object.fromEntries(
    ARMS.map((arm) => {
      const rows = groups.flatMap((group) => group[arm].rows);
      return [
        arm,
        {
          ...summarize(rows),
          sessions: groups.length,
          wallMs: groups.reduce((n, group) => n + group[arm].wallMs, 0),
          checksPassed: rows.filter((row) => row.grade === true).length,
          checks: rows.filter((row) => row.grade !== null).length,
        },
      ];
    }),
  );
  const compare = (base, candidate) => ({
    ...measuredDelta(totals[base], totals[candidate]),
    cheaper: groups.filter((group) => sum(group[candidate].rows, 'usd') < sum(group[base].rows, 'usd')).length,
    faster: groups.filter((group) => sum(group[candidate].rows, 'ms') < sum(group[base].rows, 'ms')).length,
    gradeChanges: groups.reduce(
      (n, group) => n + group[candidate].rows.filter((row, i) => row.grade !== group[base].rows[i].grade).length,
      0,
    ),
  });
  return {
    ...totals,
    releaseVsNative: compare('native', 'effort-first'),
    sessionVsNative: compare('native', 'session'),
    sessionVsRelease: compare('effort-first', 'session'),
    limitations: { diagnosticMessagesInHistory: true, classifierCashUsd: null },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const read = (name) =>
    JSON.parse(readFileSync(new URL(`../mod-router/results/${name}.json`, import.meta.url), 'utf8'));
  const ledger = read('stage6-ledger');
  const pilot = read('router-2-session-pilot');
  console.log(
    JSON.stringify(
      {
        costUnit: 'Claude list-price equivalent USD, not cash',
        timeUnit: 'milliseconds',
        ledger: compareLedger(ledger),
        sensitivity: ARMS.slice(1).map((arm) => returnSensitivity(ledger, arm)),
        pilot: comparePilot(pilot),
        pooled: false,
      },
      null,
      2,
    ),
  );
}
