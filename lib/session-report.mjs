import { metricsAfterReset } from './activity-stats.mjs';
import { decisionsAfterReset } from './decisions.mjs';
import { summarize, usageAfterReset } from './usage.mjs';

// The usage ledger keeps priced replies. Only recent decision ends have both counts for the same turns.
// Never print a row, a route name or error details: users can paste the report into an issue.
export function sessionReport({ usage, metrics, decisions, resetAt, pending }) {
  const { observed } = summarize(usageAfterReset(usage, resetAt), { from: null, to: null });
  const { moves, escalated, overridden, interrupted } = metricsAfterReset(metrics, resetAt).afterDown;
  let replies = 0;
  let priced = 0;
  for (const row of decisionsAfterReset(decisions, resetAt).rows) {
    if (row.kind !== 'end' || row.priced < 0 || row.requests < row.priced) continue;
    replies += row.requests;
    priced += row.priced;
  }
  const cost = observed.replies ? `$${observed.routedUsd.toFixed(6)}` : 'unknown';
  return [
    'Router · this session · recorded main replies only',
    `Priced replies: ${observed.replies} · estimated cost: ${cost} (not a bill)`,
    ...(pending ? [`Pending priced replies: ${pending} (excluded)`] : []),
    replies ? `Recent decisions: ${priced} of ${replies} replies priced` : 'Recent decisions: no recorded replies',
    `Cheaper moves: ${moves} · ${escalated} escalated · ${overridden} overridden · ${interrupted} interrupted`,
  ].join('\n');
}
