// Offline synthetic comparisons only. Each action supplies every request and all non-request costs.
import { routeSpec } from '../../lib/config.mjs';
import { cachePolicy, inputBounds, maxWriteMultiplier, nextContextTokens, ratesAt, routeCacheKey } from '../../lib/cost.mjs';

const validRange = (r) => r && Number.isFinite(r.min) && Number.isFinite(r.max) && r.min >= 0 && r.max >= r.min;
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const optionalNumber = (value) => value === undefined || (Number.isFinite(value) && value >= 0);

function validFacts(facts) {
  if (!record(facts) || !record(facts.models) || !optionalNumber(facts.contextTokens) || !optionalNumber(facts.requests)) return false;
  if (facts.lastRequest !== undefined && (!record(facts.lastRequest) ||
    !Number.isFinite(facts.lastRequest.tokens) || facts.lastRequest.tokens < 0 ||
    !Number.isFinite(facts.lastRequest.outputTokens) || facts.lastRequest.outputTokens < 0)) return false;
  return Object.values(facts.models).every((state) => record(state) &&
    optionalNumber(state.prefixTokens) && optionalNumber(state.lastAt) && optionalNumber(state.requests));
}

function requestCost(config, request) {
  if (!record(request)) return null;
  const { route, facts, at, output } = request;
  if (!record(route) || typeof route.model !== 'string' || !validFacts(facts) ||
      typeof request.uncertainPrefix !== 'boolean' || !validRange(output) || !Number.isFinite(at)) return null;
  const model = routeSpec(config, route);
  if (!model) return null;
  const tokens = nextContextTokens(facts);
  if (!(tokens > 0)) return null;
  const rates = ratesAt(model, tokens, at);
  if (![rates.input, rates.cacheRead, rates.output].every((v) => Number.isFinite(v) && v > 0)) return null;
  const bounds = inputBounds(config, route, tokens, facts, at);
  const cache = cachePolicy(config, model.id);
  // Missing or inconsistent cursors cannot establish reuse within a finite lookback.
  const state = facts.models[routeCacheKey(config, route, facts.effort)];
  const countersKnown = Number.isSafeInteger(facts.requests) && Number.isSafeInteger(state?.requests) &&
    state.requests <= facts.requests;
  const unknownLookback = cache.mode !== 'disabled' && Number.isFinite(cache.lookbackRequests) && !countersKnown;
  // inputBounds' automatic maximum is an expectation, not a worst-case bound.
  const miss = (rates.input * maxWriteMultiplier(cache) * tokens) / 1e6;
  const max = Math.max(bounds.max, miss * (request.uncertainPrefix || cache.mode === 'automatic' || unknownLookback ? 1 : 0));
  const result = { min: bounds.min + (rates.output * output.min) / 1e6, max: max + (rates.output * output.max) / 1e6 };
  return validRange(result) ? result : null;
}

function actionCost(config, action, horizon) {
  if (!action || !Array.isArray(action.requests) || action.requests.length !== horizon || !validRange(action.other))
    return null;
  let min = action.other.min;
  let max = action.other.max;
  for (const request of action.requests) {
    const cost = requestCost(config, request);
    if (!cost) return null;
    min += cost.min;
    max += cost.max;
  }
  return validRange({ min, max }) ? { min, max } : null;
}

// Scenarios freeze each action's request facts, output bounds and other costs, including any return miss.
// No implicit return probability, classifier cost, compaction or future cache hit is invented here.
export function compareScenarios(config, scenarios) {
  if (!Array.isArray(scenarios) || scenarios.length === 0) return { eligible: false, scenarios: [] };
  const results = Array.from(scenarios, (scenario) => {
    if (!record(scenario)) return { status: 'unknown' };
    const { horizon, stay, change } = scenario;
    if (!Number.isSafeInteger(horizon) || horizon < 1) return { status: 'unknown' };
    try {
      const a = actionCost(config, stay, horizon);
      const b = actionCost(config, change, horizon);
      if (!a || !b || !Number.isFinite(b.max - a.min)) return { status: 'unknown' };
      return { status: 'priced', stay: a, change: b, upperDifference: b.max - a.min };
    } catch {
      return { status: 'unknown' };
    }
  });
  return { eligible: results.every((r) => r.status === 'priced' && r.upperDifference < -1e-12), scenarios: results };
}
