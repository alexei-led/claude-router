// Offline synthetic comparisons only. Each action supplies every request and all non-request costs.
import { routeSpec } from '../../lib/config.mjs';
import { cachePolicy, inputBounds, maxWriteMultiplier, nextContextTokens, ratesAt } from '../../lib/cost.mjs';

const validRange = (r) => r && Number.isFinite(r.min) && Number.isFinite(r.max) && r.min >= 0 && r.max >= r.min;

function requestCost(config, request) {
  const { route, facts, at, output } = request;
  if (!route || !facts?.models || !validRange(output) || !Number.isFinite(at)) return null;
  const model = routeSpec(config, route);
  if (!model) return null;
  const tokens = nextContextTokens(facts);
  if (!(tokens > 0)) return null;
  const rates = ratesAt(model, tokens, at);
  if (![rates.input, rates.cacheRead, rates.output].every((v) => Number.isFinite(v) && v > 0)) return null;
  const bounds = inputBounds(config, route, tokens, facts, at);
  const cache = cachePolicy(config, model.id);
  // inputBounds' automatic maximum is an expectation, not a worst-case bound.
  const miss = (rates.input * maxWriteMultiplier(cache) * tokens) / 1e6;
  const max = Math.max(bounds.max, miss * (request.uncertainPrefix ? 1 : 0));
  return { min: bounds.min + (rates.output * output.min) / 1e6, max: max + (rates.output * output.max) / 1e6 };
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
  return { min, max };
}

// Scenarios freeze each action's request facts, output bounds and other costs, including any return miss.
// No implicit return probability, classifier cost, compaction or future cache hit is invented here.
export function compareScenarios(config, scenarios) {
  if (!Array.isArray(scenarios) || scenarios.length === 0) return { eligible: false, scenarios: [] };
  const results = scenarios.map(({ horizon, stay, change }) => {
    if (!Number.isInteger(horizon) || horizon < 1) return { status: 'unknown' };
    const a = actionCost(config, stay, horizon);
    const b = actionCost(config, change, horizon);
    if (!a || !b) return { status: 'unknown' };
    return { status: 'priced', stay: a, change: b, upperDifference: b.max - a.min };
  });
  return { eligible: results.every((r) => r.status === 'priced' && r.upperDifference < -1e-12), scenarios: results };
}
