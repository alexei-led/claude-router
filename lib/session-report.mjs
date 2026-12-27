import { metricsAfterReset } from './activity-stats.mjs';
import { compactSummary } from './compact-shadow.mjs';
import { consultSummary, consultsAfterReset } from './consultant.mjs';
import { decisionsAfterReset } from './decisions.mjs';
import { summarize, usageAfterReset } from './usage.mjs';

// The usage ledger keeps priced replies. Only recent decision ends have both counts for the same turns.
// Never print a row, a route name or error details: users can paste the report into an issue.
export function sessionReport({ usage, metrics, decisions, resetAt, pending, consults = null }) {
  const { observed } = summarize(usageAfterReset(usage, resetAt), { from: null, to: null });
  const { moves, escalated, overridden, interrupted } = metricsAfterReset(metrics, resetAt).afterDown;
  let replies = 0;
  let priced = 0;
  const { rows } = decisionsAfterReset(decisions, resetAt);
  const compaction = compactSummary(rows);
  for (const row of rows) {
    if (row.kind !== 'end' || row.priced < 0 || row.requests < row.priced) continue;
    replies += row.requests;
    priced += row.priced;
  }
  const cost = observed.replies ? `$${observed.routedUsd.toFixed(6)}` : 'unknown';
  const consult = consultSummary(consults && consultsAfterReset(consults, resetAt));
  const skips = Object.entries(consult.skipped).map(([reason, n]) => `${reason} ${n}`);
  return [
    'Router · this session · recorded main replies only',
    `Priced replies: ${observed.replies} · estimated cost: ${cost} (not a bill)`,
    ...(pending ? [`Pending priced replies: ${pending} (excluded)`] : []),
    replies ? `Recent decisions: ${priced} of ${replies} replies priced` : 'Recent decisions: no recorded replies',
    `Cheaper moves: ${moves} · ${escalated} escalated · ${overridden} overridden · ${interrupted} interrupted`,
    ...(compaction ? [compaction] : []),
    ...(consult.asked || skips.length
      ? [
          `Consultant: ${consult.asked} asked · ${consult.advice} advice · ${consult.held} held · ${consult.switched} switched · ${consult.unseen} unseen · ${consult.failed} failed · estimated cost: $${consult.usd.toFixed(6)}`,
          ...(skips.length ? [`Consultant skipped: ${skips.join(', ')}`] : []),
        ]
      : []),
  ].join('\n');
}
