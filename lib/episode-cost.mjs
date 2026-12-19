// Fixed-context synthetic bounds, not a bill, capability decision, or permission to move.
import { EFFORTS } from './config.mjs';
import {
  cachePolicy,
  effortSharesCache,
  inputBounds,
  maxWriteMultiplier,
  nextContextTokens,
  ratesAt,
  routeCacheKey,
} from './cost.mjs';

const MAX_HORIZON = 64;
const MARGIN_USD = 0.000001;
const record = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const integer = (x) => Number.isSafeInteger(x) && x >= 0;
const unknown = (reason) => ({ status: 'unknown', reason });

function routeInfo(config, route, facts, now, context) {
  if (!record(route) || typeof route.model !== 'string' || !Object.hasOwn(config.models, route.model)) return null;
  const spec = config.models[route.model];
  if (!record(spec) || typeof spec.id !== 'string' || !Array.isArray(spec.efforts)) return null;
  if (
    spec.efforts.length
      ? !EFFORTS.includes(route.effort) || !spec.efforts.includes(route.effort)
      : route.effort !== null
  )
    return null;
  const cache = cachePolicy(config, spec.id);
  if (!cache || !['explicit', 'disabled'].includes(cache.mode)) return null;
  if (
    cache.mode === 'explicit' &&
    (!['auto', 'shared', 'separate'].includes(cache.effortScope) ||
      (cache.effortScope === 'auto' && !config.effortSplitsCache && !effortSharesCache(config, spec.id)) ||
      !record(cache.writeMultiplier) ||
      !Object.values(cache.writeMultiplier).length ||
      !Object.values(cache.writeMultiplier).every(
        (value) => typeof value === 'number' && Number.isFinite(value) && value > 0,
      ) ||
      !record(cache.ttlMs) ||
      !Number.isFinite(cache.ttlMs['5m']) ||
      cache.ttlMs['5m'] <= 0 ||
      !Number.isFinite(cache.warmMarginMs) ||
      cache.warmMarginMs < 0 ||
      (cache.lookbackRequests != null && !integer(cache.lookbackRequests)))
  )
    return null;
  const rates = ratesAt(spec, context, now);
  if (
    typeof rates.output !== 'number' ||
    !Number.isFinite(rates.output) ||
    rates.output <= 0 ||
    ![rates.input, rates.cacheRead].every((value) => Number.isFinite(value) && value > 0)
  )
    return null;
  const multiplier = maxWriteMultiplier(cache);
  if (!Number.isFinite(multiplier) || multiplier <= 0) return null;
  const key = routeCacheKey(config, route, facts.effort);
  const state = facts.models[key];
  if (
    state !== undefined &&
    (!record(state) ||
      !integer(state.prefixTokens) ||
      !integer(state.lastAt) ||
      state.lastAt > now ||
      (state.requests !== undefined &&
        (!integer(state.requests) || (integer(facts.requests) && state.requests > facts.requests))) ||
      (cache.mode === 'explicit' &&
        state.ttl !== undefined &&
        (!Object.hasOwn(cache.ttlMs, state.ttl) ||
          !Number.isFinite(cache.ttlMs[state.ttl]) ||
          cache.ttlMs[state.ttl] <= 0)))
  )
    return null;
  const bound = inputBounds(config, route, context, facts, now);
  if (!Number.isFinite(bound.min) || !Number.isFinite(bound.max) || bound.min < 0 || bound.max < bound.min) return null;
  const cold = (rates.input * multiplier * context) / 1e6;
  const repeat = ((cache.mode === 'disabled' ? rates.input : rates.cacheRead) * context) / 1e6;
  const cursorKnown = integer(facts.requests) && integer(state?.requests) && state.requests <= facts.requests;
  const uncertainLookback = cache.mode === 'explicit' && Number.isFinite(cache.lookbackRequests) && !cursorKnown;
  return {
    key,
    outputRate: rates.output,
    firstMin: bound.min,
    firstMax: uncertainLookback ? Math.max(bound.max, cold) : bound.max,
    cold,
    repeat,
  };
}

/** Compare both actions for the same number of requests, then model a possible cold re-entry.
 * A one-request episode is an adverse short-work scenario. Future requests assume the same context and rates and
 * full reuse after the first request; outputTokens is fixed on both routes. No probability or second switch tax.
 */
export function episodeCost(config, input) {
  if (
    !record(config) ||
    !record(config.models) ||
    !record(input) ||
    !record(input.facts) ||
    !record(input.facts.models)
  )
    return unknown('input');
  const { from, to, facts, now, horizon, outputTokens } = input;
  if (
    !integer(now) ||
    !Number.isSafeInteger(horizon) ||
    horizon < 1 ||
    horizon > MAX_HORIZON ||
    !integer(outputTokens) ||
    (facts.contextTokens != null && !integer(facts.contextTokens)) ||
    (facts.requests !== undefined && !integer(facts.requests)) ||
    (facts.lastRequest != null &&
      (!record(facts.lastRequest) || !integer(facts.lastRequest.tokens) || !integer(facts.lastRequest.outputTokens)))
  )
    return unknown('input');
  const context = nextContextTokens(facts);
  if (!integer(context) || context === 0) return unknown('context');
  try {
    const a = routeInfo(config, from, facts, now, context),
      b = routeInfo(config, to, facts, now, context);
    if (!a || !b) return unknown('route-or-cost');
    const first = b.firstMax - a.firstMin + ((b.outputRate - a.outputRate) * outputTokens) / 1e6;
    const later = b.repeat - a.repeat + ((b.outputRate - a.outputRate) * outputTokens) / 1e6;
    const reentry = a.key === b.key ? 0 : Math.max(0, a.cold - a.repeat);
    const noReturnUsd = first + (horizon - 1) * later;
    const coldReentryUsd = noReturnUsd + reentry;
    const shortNoReturnUsd = first;
    const shortColdReentryUsd = first + reentry;
    // A brief follow-up may produce no useful output. Stress a missed home prefix
    // and expiry on each later request against the cheapest way to stay.
    const adverseOutput = Math.max(0, ((b.outputRate - a.outputRate) * outputTokens) / 1e6);
    const miss = Math.max(b.firstMax, b.cold) - a.firstMin + adverseOutput;
    const expiryUsd = miss + (horizon - 1) * (Math.max(b.cold, b.repeat) - a.repeat + adverseOutput) + reentry;
    const shortMissUsd = miss + reentry;
    const values = [noReturnUsd, coldReentryUsd, shortNoReturnUsd, shortColdReentryUsd, expiryUsd, shortMissUsd];
    if (!values.every(Number.isFinite)) return unknown('cost');
    return {
      status: values.every((value) => value < -MARGIN_USD) ? 'favorable' : 'keep',
      noReturnUsd,
      coldReentryUsd,
      shortNoReturnUsd,
      shortColdReentryUsd,
      expiryUsd,
      shortMissUsd,
      horizon,
    };
  } catch {
    return unknown('route-or-cost');
  }
}
