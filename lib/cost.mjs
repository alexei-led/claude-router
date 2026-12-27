import { entryOf, hitChance } from './cache-model.mjs';
import { EFFORTS, modelCache, routeSpec } from './config.mjs';
import { canonicalModel } from './providers.mjs';

// Models that keep one prompt cache across effort levels with an API key or a Claude subscription
// (code.claude.com/docs/en/prompt-caching, "Changing effort level"). A dated snapshot or a `[1m]` suffix is the same
// model. `config.effortSplitsCache`, set by the hook from the session's provider, gives every effort its own cache.
const EFFORT_SHARED_CACHE = [
  'claude-opus-5-6',
  'claude-sonnet-5-6',
  'claude-haiku-5-5',
  'claude-fable-5-1',
  'claude-fable-5-2',
];

const bareId = (id) => canonicalModel(id).replace(/-\d{8}$/, '');

// Model families whose providers cache on their own and report no cache-write tokens. A model of one of them with no
// `cache` of its own, in a profile whose cache is Claude's `explicit` one, is priced as `automatic`: it would otherwise
// pay Claude's write premium. An ID that names a Claude model, or no known family (a custom alias), keeps the profile's.
// A family counts at the start of the ID or after a separator, so `gpt` does not match inside `mygptlike-model`.
const AUTOMATIC_FAMILY = /(?:^|[/:._-])(?:deepseek|glm|kimi|moonshot|gpt|minimax|mimo|qwen|gemini|grok|llama|mistral)/i;
const AUTOMATIC_CACHE = { mode: 'automatic', effortScope: 'unknown', writeMultiplier: {}, ttlMs: {}, warmMarginMs: 0 };

// The cache policy that prices a model id. It follows the model, not the alias: the provider keeps one cache for every
// alias of a model, so the first alias with a `cache` of its own decides.
export function cachePolicy(config, modelId) {
  if (typeof modelId !== 'string') return config.cache;
  const bare = bareId(modelId);
  const own = Object.values(config.models ?? {}).find((model) => model.cache && bareId(model.id) === bare);
  if (!own && config.cache.mode === 'explicit' && !/claude/i.test(modelId) && AUTOMATIC_FAMILY.test(modelId))
    return AUTOMATIC_CACHE;
  return modelCache(config, own);
}

// A reply's counters as the model's cache reported them. Synthetic's Anthropic endpoint repeats the missed input in
// `cache_creation_input_tokens` (claude-proxy passes usage through unchanged), so the next read shows the prompt held
// input + read only. Equal non-zero input and creation are therefore counted once, as a miss, but only where the
// model's cache policy is not `explicit`. Anthropic and the direct Kimi API report the two as separate tokens, and
// a coincidence there would drop a real write.
export function reportedUsage(config, usage) {
  if (!usage || typeof usage.model !== 'string') return usage;
  const { input_tokens: input, cache_creation_input_tokens: creation } = usage;
  if (!(input > 0 && input === creation) || cachePolicy(config, usage.model).mode === 'explicit') return usage;
  return { ...usage, cache_creation_input_tokens: 0 };
}

// Whether `candidate` spends a plan account near its limit. `planPressure` names those accounts; `true`, as older traces
// wrote it, is every plan route.
export function underPressure(candidate, planPressure) {
  if (candidate?.billing !== 'plan') return false;
  return Array.isArray(planPressure) ? planPressure.includes(candidate.account) : planPressure === true;
}

// Whether a move from `current` to `proposed` leaves a full plan account for a route that is not on one.
export const leavesFull = (current, proposed, planFull) =>
  underPressure(current, planFull) && !underPressure(proposed, planFull);

// The highest price of a cache write, times the input price; 1 where the provider charges no premium.
export function maxWriteMultiplier(cache) {
  return cache.mode === 'explicit' ? Math.max(...Object.values(cache.writeMultiplier)) : 1;
}

export function effortSharesCache(config, modelId) {
  const cache = cachePolicy(config, modelId);
  if (typeof modelId !== 'string' || cache.mode === 'disabled') return false;
  if (cache.effortScope === 'shared') return true;
  if (['separate', 'unknown'].includes(cache.effortScope) || config.effortSplitsCache) return false;
  return EFFORT_SHARED_CACHE.includes(bareId(modelId));
}

export function cacheKey(config, modelId, effort) {
  const id = canonicalModel(modelId);
  return effort && !effortSharesCache(config, modelId) ? `${id}@${effort}` : id;
}

export function clampEffort(wanted, supported) {
  if (!wanted || supported.length === 0) return null;
  if (supported.includes(wanted)) return wanted;
  for (let i = EFFORTS.indexOf(wanted); i >= 0; i -= 1) if (supported.includes(EFFORTS[i])) return EFFORTS[i];
  return EFFORTS.find((effort) => supported.includes(effort));
}

// The price of a prompt token that a later turn sends again: a cache read, or plain input on a model that caches
// nothing. `rates` are the model's own unless the caller has them for a context size and hour.
const repeatRate = (config, model, rates = model) =>
  cachePolicy(config, model.id).mode === 'disabled' ? rates.input : rates.cacheRead;

// Whether model `a` costs less per turn than model `b`. Almost every input token of a session is a repeated one, so
// repeatRate decides and the input price breaks a tie. Limit: list rates only; a long-context or off-peak
// multiplier can reverse the order at a given context size or hour. Price through ratesAt if a caller needs that.
export function cheaperPerTurn(config, a, b) {
  const [first, second] = [repeatRate(config, a), repeatRate(config, b)];
  return first !== second ? first < second : a.input < b.input;
}

// The one place a model's list prices become rates: per million tokens for a request whose prompt (input, cache read
// and cache write) is `promptTokens` at time `at`, with the model's long-context multiplier above its threshold and
// its off-peak multiplier outside peak hours. Every estimate prices through here.
// True when `at` (ms) falls outside the model's peak hours. An unknown time is peak: the higher bound.
export function isOffPeak(model, at) {
  if (!model.offPeak || !Number.isFinite(at)) return false;
  const time = new Date(at);
  const hour = time.getUTCHours();
  const peak =
    model.offPeak.peakDays.includes(time.getUTCDay()) &&
    model.offPeak.peakHoursUtc.some(([from, to]) => hour >= from && hour < to);
  return !peak;
}

export function ratesAt(model, promptTokens, at) {
  const k =
    (model.longContext && promptTokens > model.longContext.above ? model.longContext.multiplier : 1) *
    (isOffPeak(model, at) ? model.offPeak.multiplier : 1);
  return {
    input: model.input * k,
    cacheRead: model.cacheRead * k,
    output: Number.isFinite(model.output) ? model.output * k : undefined,
  };
}

export function nextContextTokens(facts) {
  const previous = facts.lastRequest ? facts.lastRequest.tokens + facts.lastRequest.outputTokens : 0;
  return Math.max(previous, Number.isFinite(facts.contextTokens) ? facts.contextTokens : 0);
}

// Functions below take a route { model, effort }, not a tier: one tier can run on different routes.
export function routeEffort(config, route, sentEffort) {
  const model = routeSpec(config, route);
  if (model.efforts.length === 0) return null;
  if (route.effort) return clampEffort(route.effort, model.efforts);
  if (typeof sentEffort === 'number' && Number.isFinite(sentEffort)) return sentEffort;
  return clampEffort(sentEffort, model.efforts);
}

export function routeCacheKey(config, route, sentEffort) {
  return cacheKey(config, routeSpec(config, route).id, routeEffort(config, route, sentEffort));
}

// An explicit cache: `state.ttl` is the lifetime the entry was written under (the session's, see sessionCacheTtl); a
// state without one counts as five minutes. `requests` is the main conversation's request count now: `state.requests`
// is its count at the model's last reply, and the cache is lost to the lookback once more than `cache.lookbackRequests`
// others came between (never where it is null). An automatic cache has no certainty to offer: it counts as warm when
// a read is likelier than not (hitChance), from its lifetime, its lookback if it has one and what `entry` says was
// learned from its replies.
export function isWarm(state, now, cache, requests, entry) {
  if (cache.mode === 'disabled') return false;
  if (cache.mode === 'automatic') return hitChance(cache, entry, state, now, requests) >= 0.5;
  const away = Number.isFinite(requests) && Number.isFinite(state?.requests) ? requests - state.requests : 0;
  return Boolean(
    state?.prefixTokens > 0 &&
      now >= state.lastAt &&
      now < state.lastAt + (cache.ttlMs[state.ttl] ?? cache.ttlMs['5m']) - cache.warmMarginMs &&
      !(away > (cache.lookbackRequests ?? Number.POSITIVE_INFINITY)),
  );
}

export function cacheState(state, now, cache, requests, entry) {
  return isWarm(state, now, cache, requests, entry) ? 'fresh' : 'unknown';
}

// The share of the next prompt of `tokens` that the cash cap counts as a cold write: all of it without a warm entry,
// none of it on one. A keep-warm ping renews only `prefixTokens` of an entry, and `restAt` is when the lifetime of the
// rest began: once that is over, what the ping did not read counts. `warm` says whether an entry is.
export function coldShare(state, tokens, warm) {
  if (!warm(state)) return 1;
  if (state.restAt === undefined || warm({ ...state, lastAt: state.restAt })) return 0;
  return tokens > state.prefixTokens ? (tokens - state.prefixTokens) / tokens : 0;
}

// What was learned for a model id (cache-model.mjs), from the facts a decision reads.
export const learnedFor = (facts, modelId) => entryOf(facts.learned, modelId);

// Bounds are scenarios, never an independent ledger. Unknown incumbent cache can still be served.
export function inputBounds(config, route, tokens, facts, now) {
  const spec = routeSpec(config, route);
  const cache = cachePolicy(config, spec.id);
  const model = ratesAt(spec, tokens, now);
  const key = routeCacheKey(config, route, facts.effort);
  const state = facts.models[key];
  const prefix = Math.min(state?.prefixTokens ?? tokens, tokens);
  const entry = learnedFor(facts, spec.id);
  const fresh = isWarm(state, now, cache, facts.requests, entry);
  if (cache.mode === 'disabled') return { min: (model.input * tokens) / 1e6, max: (model.input * tokens) / 1e6 };
  if (cache.mode === 'automatic') {
    const chance = hitChance(cache, entry, state, now, facts.requests);
    // A model not seen here, or out of its lookback, could hit anywhere from nothing to the whole prompt. One seen
    // within reach reads its prefix with the chance learned from its replies, and pays for the rest at the input price.
    if (chance === 0) return { min: (model.cacheRead * tokens) / 1e6, max: (model.input * tokens) / 1e6 };
    const hit = model.cacheRead * prefix + model.input * (tokens - prefix);
    return { min: hit / 1e6, max: (chance * hit + (1 - chance) * model.input * tokens) / 1e6 };
  }
  const maximumWrite = model.input * maxWriteMultiplier(cache);
  return {
    min: (model.cacheRead * prefix + model.input * (tokens - prefix)) / 1e6,
    max: fresh ? (model.cacheRead * prefix + maximumWrite * (tokens - prefix)) / 1e6 : (maximumWrite * tokens) / 1e6,
  };
}

export function coldWriteUsd(config, alias, tokens, now) {
  const model = config.models[alias];
  return (ratesAt(model, tokens, now).input * maxWriteMultiplier(cachePolicy(config, model.id)) * tokens) / 1e6;
}

// The return rule (policy.returnRule). A model with an explicit cache and a lookback limit loses its cache once more than
// `lookbackRequests` other requests come between, so leaving it means a full write if the way back comes late. How
// often Router comes back, and how often late, is not learned yet: the defaults are the 60 days of one developer's
// Claude Code sessions (224 returns in 550 switches; of 478 returns to a model, 44% came after more than six requests).
export const RETURN_CHANCE = 0.4;
export const LATE_RETURN_SHARE = 0.45;
// Requests before the limit in which a return still counts as "now": the last warm request and the one before it, so
// that the vote gate (two votes by default) can still be met inside the window.
const RETURN_WINDOW = 2;

// What a later full write of `state`'s prefix costs beyond a read, at the model's own prices.
function lateReturnWriteUsd(config, route, state, tokens, now) {
  const spec = routeSpec(config, route);
  const cache = cachePolicy(config, spec.id);
  const prefix = Math.min(state.prefixTokens, tokens);
  const rates = ratesAt(spec, prefix, now);
  return ((rates.input * maxWriteMultiplier(cache) - rates.cacheRead) * prefix) / 1e6;
}

// The part of a switch's cost that comes from the way back, in USD: positive when the switch leaves a warm cache that a
// late return would lose, negative when the candidate is such a cache on its last warm requests, so that returning now
// saves the late write that staying would risk. Zero unless `config.policy.returnRule` is 'apply', and only for an
// explicit cache with a lookback limit. `decide` adds it to the tax of a move; its votes and dwell still gate the move.
export function returnAdjustmentUsd(config, candidate, incumbent, facts, now) {
  if (config.policy?.returnRule !== 'apply') return 0;
  const [candidateKey, incumbentKey] = [
    routeCacheKey(config, candidate, facts.effort),
    routeCacheKey(config, incumbent, facts.effort),
  ];
  if (candidateKey === incumbentKey) return 0;
  const tokens = nextContextTokens(facts);
  const expected = RETURN_CHANCE * LATE_RETURN_SHARE;
  const lookbackOf = (route) => {
    const cache = cachePolicy(config, routeSpec(config, route).id);
    return cache.mode === 'explicit' && Number.isFinite(cache.lookbackRequests) ? cache : null;
  };
  let usd = 0;
  const left = lookbackOf(incumbent);
  const leftState = facts.models[incumbentKey];
  if (left && isWarm(leftState, now, left, facts.requests)) {
    usd += expected * lateReturnWriteUsd(config, incumbent, leftState, tokens, now);
  }
  const back = lookbackOf(candidate);
  const backState = facts.models[candidateKey];
  if (back && isWarm(backState, now, back, facts.requests)) {
    const away = facts.requests - backState.requests;
    if (away >= back.lookbackRequests - (RETURN_WINDOW - 1))
      usd -= expected * lateReturnWriteUsd(config, candidate, backState, tokens, now);
  }
  return usd;
}

// Routes that share a cache key (one model at two efforts, where effort keeps the cache) write the same new tokens
// to the same cache: switching between them costs no write. Bounding them apart would charge the new tokens as a tax.
export function switchingTaxUsd(config, candidate, incumbent, facts, now) {
  if (routeCacheKey(config, candidate, facts.effort) === routeCacheKey(config, incumbent, facts.effort)) return 0;
  const tokens = nextContextTokens(facts);
  return (
    inputBounds(config, candidate, tokens, facts, now).max - inputBounds(config, incumbent, tokens, facts, now).min
  );
}

// The next request on `candidate` against `incumbent` as a range: the input bounds crossed, plus the output difference
// at the last reply's length when both routes have an output price, as switchEconomics compares.
export function nextTurnRange(config, candidate, incumbent, facts, now) {
  const tokens = nextContextTokens(facts);
  const proposed = inputBounds(config, candidate, tokens, facts, now);
  const current = inputBounds(config, incumbent, tokens, facts, now);
  const [to, from] = [
    ratesAt(routeSpec(config, candidate), tokens, now),
    ratesAt(routeSpec(config, incumbent), tokens, now),
  ];
  const outputTokens = facts.lastRequest?.outputTokens ?? 0;
  const output =
    to.output !== undefined && from.output !== undefined && to.output > 0 && from.output > 0
      ? ((to.output - from.output) * outputTokens) / 1e6
      : 0;
  return { minUsd: proposed.min - current.max + output, maxUsd: proposed.max - current.min + output };
}

const isAutomatic = (config, route) => cachePolicy(config, routeSpec(config, route).id).mode === 'automatic';

// Null when both caches are automatic: neither side's hits can be told from its misses. Beside an explicit cache, an
// automatic one costs a full miss on the first turn and, like the explicit one, cache reads after it; a disabled one
// costs its whole input on every turn.
export function switchEconomics(config, candidate, incumbent, facts, now) {
  if (isAutomatic(config, candidate) && isAutomatic(config, incumbent)) return null;
  const tokens = nextContextTokens(facts);
  const [to, from] = [routeSpec(config, candidate), routeSpec(config, incumbent)];
  const [proposed, current] = [ratesAt(to, tokens, now), ratesAt(from, tokens, now)];
  if (proposed.output === undefined || current.output === undefined) return null;
  if (!(proposed.output > 0) || !(current.output > 0)) return null;
  const outputTokens = facts.lastRequest?.outputTokens ?? 0;
  const output = ((proposed.output - current.output) * outputTokens) / 1e6;
  const nextTurnUsd = switchingTaxUsd(config, candidate, incumbent, facts, now) + output;
  const repeated = repeatRate(config, to, proposed) - repeatRate(config, from, current);
  const laterTurnUsd = (repeated * tokens) / 1e6 + output;
  const paybackTurns =
    nextTurnUsd <= 0 && laterTurnUsd <= 0
      ? 0
      : nextTurnUsd > 0 && laterTurnUsd < 0
        ? Math.ceil(nextTurnUsd / -laterTurnUsd)
        : null;
  return { nextTurnUsd, laterTurnUsd, paybackTurns, outputTokens };
}

export function downgradeTaxUsd(config, candidate, incumbent, facts, now, turns) {
  // Same-model effort changes trade generated tokens and latency, not per-token rates. Input-only payback cannot
  // evaluate that saving. Keep votes, dwell and the cold-input cap; the displayed cache bounds still allow a miss.
  if (
    isAutomatic(config, candidate) &&
    canonicalModel(routeSpec(config, candidate).id) === canonicalModel(routeSpec(config, incumbent).id)
  )
    return 0;
  const estimate = switchEconomics(config, candidate, incumbent, facts, now);
  if (!estimate) return Math.max(0, switchingTaxUsd(config, candidate, incumbent, facts, now));
  return Math.max(0, estimate.nextTurnUsd + (turns - 1) * estimate.laterTurnUsd);
}
