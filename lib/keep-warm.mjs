// Keeping part of the main conversation's prompt cache alive while a tool runs: one $.model.fork, shortly before the
// cache lifetime ends. Measured: the fork does not carry the pending reply and marks no cache on its last message, so
// it reads (and renews) only up to an earlier cache mark and sends the rest uncached. Pure: the hook times and sends.

import { cachePolicy, ratesAt } from './cost.mjs';
import { canonicalModel } from './providers.mjs';
import { modelSpec } from './savings.mjs';
import { takesEffortPerMessage } from './wire-effort.mjs';

// Under this a rewrite costs a few cents at most, about what a ping's own reply can cost.
export const KEEP_WARM_MIN_TOKENS = 20_000;
export const KEEP_WARM_LEAD_MS = 60_000;
export const KEEP_WARM_PROMPT = 'Reply with the single word ok. Do not think it over and do not call any tool.';
// The reply assumed before a ping has been priced. Measured replies were 4 to 17 tokens; the rest also covers the
// ping's own line, which is sent uncached.
const KEEP_WARM_REPLY_TOKENS = 200;

// What keeping the cache warm is worth: `pingUsd` the next ping, `rewriteUsd` what writing the renewed part again
// costs above reading it. Before a wait's first ping both come from the last main request `usage`: the part it read is
// taken as renewed, and all it wrote or sent uncached as the ping's uncached rest. Measured pings read at least what
// that request read, so neither number flatters the ping. After one, `last` is what it really read and cost. Null where
// no ping can pay: a model whose cache lifetime or price is not known, a fork that may not read its cache at another
// effort (only 5.x Claude takes effort per message), or a small or unknown cached part.
/** @param {{ read: number, usd: number } | null} [last] */
export function keepWarmPlan(config, usage, ttl, at, last = null) {
  const model = modelSpec(config, usage?.model);
  // Without an output price a ping's cost is unknown, so nothing could stop the pings or show them.
  if (!Number.isFinite(model?.output) || !takesEffortPerMessage(canonicalModel(model.id))) return null;
  const cache = cachePolicy(config, model.id);
  const ttlMs = cache.ttlMs?.[ttl];
  const write = cache.writeMultiplier?.[ttl];
  if (cache.mode !== 'explicit' || !Number.isFinite(ttlMs) || !Number.isFinite(write)) return null;
  const { input_tokens: input, cache_read_input_tokens: read, cache_creation_input_tokens: created } = usage;
  const prompt = input + read + created;
  const renewed = last?.read ?? read;
  if (!(renewed >= KEEP_WARM_MIN_TOKENS && Number.isFinite(prompt))) return null;
  const rates = ratesAt(model, prompt, at);
  const estimate =
    rates.cacheRead * read + rates.input * (input + created) + (rates.output ?? 0) * KEEP_WARM_REPLY_TOKENS;
  return {
    ttlMs,
    prompt,
    pingUsd: last?.usd ?? estimate / 1e6,
    rewriteUsd: ((rates.input * write - rates.cacheRead) * renewed) / 1e6,
  };
}

// Pings stop before they would cost as much as the rewrite they avoid.
export const worthPing = (plan, spentUsd) => spentUsd + plan.pingUsd < plan.rewriteUsd;

// Why a ping ends the pinging, or null when most of what it sent came from the cache and that part is large enough to
// keep. A fork may make two requests and sums them: after a miss the second reads what the first wrote, which the
// price rule then stops on.
export function pingFailure(result) {
  if (!result?.isAnswered) return 'failed';
  const {
    input_tokens: uncached,
    cache_read_input_tokens: read,
    cache_creation_input_tokens: written,
  } = result.usage ?? {};
  if (!(read >= KEEP_WARM_MIN_TOKENS)) return 'too little read from cache';
  return read >= (read + uncached + written) / 2 ? null : 'mostly uncached';
}
