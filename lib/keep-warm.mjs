// Keeping the main conversation's prompt cache alive while a tool runs: one $.model.fork reads the cached prefix
// shortly before its lifetime ends, which renews it. Pure: the hook times and sends the ping.

import { cachePolicy, ratesAt } from './cost.mjs';
import { canonicalModel } from './providers.mjs';
import { modelSpec } from './savings.mjs';
import { takesEffortPerMessage } from './wire-effort.mjs';

// Under this a rewrite costs a few cents at most, about what a ping's own reply can cost.
export const KEEP_WARM_MIN_TOKENS = 20_000;
export const KEEP_WARM_LEAD_MS = 60_000;
export const KEEP_WARM_PROMPT = 'Reply with the single word ok. Do not think it over and do not call any tool.';

// What keeping the last request's prefix warm is worth: `pingUsd` one cache read of it, `rewriteUsd` what writing it
// again costs above that read. Null where no ping can pay: a model whose cache lifetime or price is not known, a fork
// that may not read its cache at another effort (only 5.x Claude takes effort per message), a reply that did not
// use the cache, or a small or unknown prefix.
export function keepWarmPlan(config, usage, ttl, at) {
  const model = modelSpec(config, usage?.model);
  // Without an output price a ping's cost is unknown, so nothing could stop the pings or show them.
  if (!Number.isFinite(model?.output) || !takesEffortPerMessage(canonicalModel(model.id))) return null;
  const cache = cachePolicy(config, model.id);
  const ttlMs = cache.ttlMs?.[ttl];
  const write = cache.writeMultiplier?.[ttl];
  if (cache.mode !== 'explicit' || !Number.isFinite(ttlMs) || !Number.isFinite(write)) return null;
  const { input_tokens: input, cache_read_input_tokens: read, cache_creation_input_tokens: created } = usage;
  const prefix = input + read + created + usage.output_tokens;
  if (!(read + created > 0 && prefix >= KEEP_WARM_MIN_TOKENS)) return null;
  const rates = ratesAt(model, prefix, at);
  const pingUsd = (rates.cacheRead * prefix) / 1e6;
  return {
    ttlMs,
    prefix,
    output: usage.output_tokens,
    pingUsd,
    rewriteUsd: (rates.input * write * prefix) / 1e6 - pingUsd,
  };
}

// Pings stop before they would cost as much as the rewrite they avoid.
export const worthPing = (plan, spentUsd) => spentUsd + plan.pingUsd < plan.rewriteUsd;

// Why a ping ends the pinging, or null when it read the conversation from the cache. A fork may make two requests and
// sums them: after a miss the second reads what the first wrote, so a large write is a miss too. A hit writes little
// beyond the last reply.
export function pingFailure(result, plan) {
  if (!result?.isAnswered) return 'failed';
  const { cache_read_input_tokens: read, cache_creation_input_tokens: created } = result.usage ?? {};
  return read >= plan.prefix / 2 && !(created > plan.output + plan.prefix / 4) ? null : 'no cache';
}
