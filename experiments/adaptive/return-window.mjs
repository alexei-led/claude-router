// Offline synthetic early-return contrasts; never authorizes a live move.
import { cachePolicy, routeCacheKey } from '../../lib/cost.mjs';
import { routeSpec } from '../../lib/config.mjs';
import { generateEpisodeComparison } from './episode-generator.mjs';

export const RETURN_AWAY = Object.freeze([1, 6, 7, 8, 9, 20]);
const record = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const integer = (n) => Number.isSafeInteger(n) && n >= 0;

/** Each distance is the actual main-request cursor difference on the first return request.
 * `other` is extra episode cost only; generated request costs include each cache miss once.
 */
export function simulateReturnWindow(config, input) {
  if (!record(config) || !record(config.models) || !record(input) || !record(input.initial) ||
      !record(input.initial.models) || !record(input.incumbent) || !record(input.returnRoute) ||
      !integer(input.initial.requests) || input.initial.requests < 20 || !integer(input.initial.at) ||
      !integer(input.returnPrefixTokens) || !Array.isArray(input.agesMs) || !input.agesMs.length || input.agesMs.length > 4 ||
      input.agesMs.some((age) => !integer(age) || age > input.initial.at) || !Array.isArray(input.steps) || !input.steps.length)
    return { status: 'unknown', reason: 'input' };
  try {
    const target = routeSpec(config, input.returnRoute);
    if (!target) return { status: 'unknown', reason: 'return-route' };
    const cache = cachePolicy(config, target.id);
    if (cache.mode === 'explicit' && (!record(cache.ttlMs) || !Object.hasOwn(cache.ttlMs, input.ttl)))
      return { status: 'unknown', reason: 'ttl' };
    const key = routeCacheKey(config, input.returnRoute);
    const results = [];
    for (const ageMs of input.agesMs) for (const away of RETURN_AWAY) {
      const models = structuredClone(input.initial.models);
      models[key] = { prefixTokens: input.returnPrefixTokens, lastAt: input.initial.at - ageMs,
        requests: input.initial.requests - away, ...(cache.mode === 'explicit' ? { ttl: input.ttl } : {}) };
      const generated = generateEpisodeComparison(config, {
        incumbent: input.incumbent, guards: input.guards, initial: { ...input.initial, models },
        actions: [
          { id: 'stay', kind: 'stay', route: input.incumbent, constraints: input.stayConstraints, other: input.stayOther },
          { id: 'return', kind: 'return', route: input.returnRoute, constraints: input.returnConstraints, other: input.returnOther },
        ],
        steps: input.steps, reversalRisk: 'possible', writeEvidence: input.writeEvidence,
        reentry: input.reentry, expiredReturnDelayMs: input.expiredReturnDelayMs,
      });
      results.push({ away, ageMs, generated });
    }
    return { status: 'simulated', results };
  } catch {
    return { status: 'unknown', reason: 'scenario-input' };
  }
}
