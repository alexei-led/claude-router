// Compacting before a model switch, weighed in shadow only: what Router would have done, recorded beside what the
// switch really wrote. Router never compacts and no route depends on this. A real version would have to defer the
// switch until after turn.complete, because $.session.compact is refused during a turn. Lost decisions and constraints
// are not priced.
import { entryOf } from './cache-model.mjs';
import { cacheKey, cachePolicy, isWarm, maxWriteMultiplier, ratesAt } from './cost.mjs';
import { modelSpec } from './savings.mjs';

// Sizes and times are medians over 305 compactions (seconds: median and p90). The last two are the bar for "would
// compact", chosen and not measured.
export const COMPACTION = {
  summaryOutputTokens: 4_500,
  compactedTokens: 37_000,
  seconds: 44,
  slowSeconds: 66,
  minContextTokens: 150_000,
  // The saving as a share of what the switch with the full context costs over the horizon.
  minSavingShare: 0.25,
};

// The first condition that failed, or `would-compact`.
const CODES = ['would-compact', 'unpriced', 'small-context', 'mid-turn', 'failing', 'no-clear-saving'];

function priced(config, id, tokens, at, ttl) {
  const spec = modelSpec(config, id);
  if (!spec) return null;
  const cache = cachePolicy(config, spec.id);
  const rates = ratesAt(spec, tokens, at);
  const multiplier = cache.mode === 'explicit' ? (cache.writeMultiplier[ttl] ?? maxWriteMultiplier(cache)) : 1;
  return {
    id: spec.id,
    cache,
    write: rates.input * multiplier,
    read: cache.mode === 'disabled' ? rates.input : rates.cacheRead,
    output: rates.output,
  };
}

// The price of sending `tokens` once, and the part of them that is not in the model's warm cache.
function prompt(model, state, tokens, { at, requests, learned }) {
  const warm = isWarm(state, at, model.cache, requests, entryOf(learned, model.id));
  const held = warm ? Math.min(state.prefixTokens, tokens) : 0;
  return { usd: (model.read * held + model.write * (tokens - held)) / 1e6, written: tokens - held };
}

// "Switch with the full context" against "compact on the current model, then switch", for `tokens` of context and
// `horizon` requests on the new model. `from` and `to` are { id, effort }, `states` the loop's cache states by key.
export function compactProposal({
  config,
  from,
  to,
  tokens,
  states,
  requests,
  learned,
  at,
  ttl,
  horizon,
  turnStart,
  failing,
}) {
  const ctx = Math.round(tokens);
  const small = Math.min(COMPACTION.compactedTokens, ctx);
  const current = priced(config, from.id, ctx, at, ttl);
  const full = priced(config, to.id, ctx, at, ttl);
  const compacted = priced(config, to.id, small, at, ttl);
  if (!current || !full || !compacted || current.output === undefined) return { code: 'unpriced', ctx };
  const stateOf = (route) => states[cacheKey(config, route.id, route.effort)];
  const seen = { at, requests, learned };
  const first = prompt(full, stateOf(to), ctx, seen);
  const later = (model, size) => ((horizon - 1) * model.read * size) / 1e6;
  const switched = first.usd + later(full, ctx);
  // The summary call reads the current model's cache (cold: writes it); the new model then writes the smaller context.
  const summary =
    prompt(current, stateOf(from), ctx, seen).usd + (current.output * COMPACTION.summaryOutputTokens) / 1e6;
  const usd = switched - (summary + (compacted.write * small) / 1e6 + later(compacted, small));
  const code =
    ctx < COMPACTION.minContextTokens
      ? 'small-context'
      : !turnStart
        ? 'mid-turn'
        : failing
          ? 'failing'
          : !(usd > 0 && usd >= switched * COMPACTION.minSavingShare)
            ? 'no-clear-saving'
            : 'would-compact';
  return { code, ctx, write: Math.round(first.written), usd: Number(usd.toFixed(4)) };
}

const tokenCount = (n) => Number.isSafeInteger(n) && n >= 0;

// A stored record's known fields, or null when it has no readable code.
export function readCompact(value) {
  if (!value || !CODES.includes(value.code)) return null;
  const { code, ctx, write, usd, wrote } = value;
  return {
    code,
    ...(tokenCount(ctx) ? { ctx } : {}),
    ...(tokenCount(write) ? { write } : {}),
    ...(Number.isFinite(usd) ? { usd } : {}),
    ...(tokenCount(wrote) ? { wrote } : {}),
  };
}

const k = (tokens) => (tokens === undefined ? '?' : `${Math.round(tokens / 1000)}k`);
const dollars = (usd) => (usd === undefined ? 'unknown' : `${usd < 0 ? '-' : ''}$${Math.abs(usd).toFixed(4)}`);

// What `/router decisions` shows on the row of a switch.
export function compactLine(record) {
  const compact = readCompact(record);
  if (!compact) return null;
  const verdict =
    compact.code === 'would-compact'
      ? `would compact (adds about ${COMPACTION.seconds} s, p90 ${COMPACTION.slowSeconds} s)`
      : `would not compact (${compact.code})`;
  return `shadow: ${verdict}; context ${k(compact.ctx)}, est. saving ≈${dollars(compact.usd)}; switch write predicted ${k(compact.write)}, actual ${k(compact.wrote)} (nothing compacted)`;
}

// The report's line over the recorded switches, or null when there are none. No route or model names.
export function compactSummary(rows) {
  const all = rows.map((row) => readCompact(row.compact)).filter(Boolean);
  if (!all.length) return null;
  const would = all.filter((one) => one.code === 'would-compact');
  const both = all.filter((one) => one.write !== undefined && one.wrote !== undefined);
  const sum = (list, field) => list.reduce((total, one) => total + (one[field] ?? 0), 0);
  const failed = CODES.slice(1)
    .map((code) => [code, all.filter((one) => one.code === code).length])
    .filter(([, n]) => n)
    .map(([code, n]) => `${code} ${n}`);
  return [
    `Compaction shadow (nothing compacted): ${all.length} switch${all.length === 1 ? '' : 'es'} weighed`,
    `${would.length} would compact (est. saving ≈${dollars(sum(would, 'usd'))})`,
    ...(failed.length ? [`not: ${failed.join(', ')}`] : []),
    ...(both.length ? [`switch write predicted ${k(sum(both, 'write'))}, actual ${k(sum(both, 'wrote'))}`] : []),
  ].join(' · ');
}
