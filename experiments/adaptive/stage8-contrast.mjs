// Offline sensitivity only: the receipts do not measure the retry branch.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const fields = ['k', 'pair', 'requests', 'input', 'read', 'write', 'write5m', 'output', 'usd', 'ms', 'grade', 'served'];
const count = (n) => Number.isSafeInteger(n) && n >= 0;
function requireFact(ok, message) {
  if (!ok) throw new Error(`Stage 8 contrast: ${message}`);
}

function hardTurn(data, arm, code, model) {
  requireFact(Array.isArray(data.fields) && new Set(data.fields).size === data.fields.length, 'fields');
  requireFact(fields.every((field) => data.fields.includes(field)), 'missing fields');
  const rows = data.rows?.filter((row) => row.arm === arm && row.probe === false);
  requireFact(rows?.length === 1 && rows[0].turns?.length === 16, 'scored arm');
  const raw = rows[0].turns[14];
  requireFact(Array.isArray(raw) && raw.length === data.fields.length, 'row width');
  const row = Object.fromEntries(data.fields.map((key, i) => [key, raw[i]]));
  requireFact(
    row.k === 15 && row.pair === `${model}@xhigh` && data.served?.[code] === model &&
      typeof row.served === 'string' && row.served.length === row.requests &&
      [...row.served].every((served) => served === code),
    'model or turn',
  );
  requireFact(
    ['requests', 'input', 'read', 'write', 'write5m', 'output', 'ms'].every((key) => count(row[key])) &&
      row.requests > 0 && row.ms > 0 && row.read + row.write <= row.input && row.write5m <= row.write &&
      Array.isArray(row.grade) && row.grade.length === 4 && row.grade[0] === 7 && row.grade[1] === 7 &&
      row.grade[2] === true && row.grade[3] === true,
    'usage or grade',
  );
  const rate = code === 'S' ? 2 : 4;
  const usd = rate * (row.input - row.read - row.write + 0.05 * row.read + 1.25 * row.write5m +
    2 * (row.write - row.write5m) + 5 * row.output) / 1e6;
  requireFact(Number.isFinite(row.usd) && row.usd > 0 && Math.abs(row.usd - usd) < 1e-7, 'price mismatch');
  return { usd, ms: row.ms, requests: row.requests };
}

// q is the probability that the first attempt needs the one allowed retry, not an observed rate.
// Cost or time of the fallback equals the observed direct arm plus the specified incremental penalty.
export function breakEven(first, direct, extra) {
  requireFact([first, direct, extra].every((n) => Number.isFinite(n) && n >= 0) && direct > 0, 'bounds');
  const q = (direct - first) / (direct + extra);
  return { first, direct, extra, retry: direct + extra, q, feasible: q >= 0 && q <= 1 };
}

export function analyze(data) {
  const sonnet = hardTurn(data, 'effort-only', 'S', 'claude-sonnet-5-5');
  const opus = hardTurn(data, 'episode', 'O', 'claude-opus-5-5');
  // These are illustrative exogenous stress assumptions, not observed cache misses or latency bounds.
  return {
    sonnet,
    opus,
    cost: [0, 0.1, 0.25].map((extra) => breakEven(sonnet.usd, opus.usd, extra)),
    time: [0, 30000, 120000].map((extra) => breakEven(sonnet.ms, opus.ms, extra)),
    observedFailureProbability: null,
    retryObserved: false,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const data = JSON.parse(readFileSync(new URL('../mod-router/results/stage7-screen.json', import.meta.url), 'utf8'));
  console.log(JSON.stringify(analyze(data), null, 2));
}
