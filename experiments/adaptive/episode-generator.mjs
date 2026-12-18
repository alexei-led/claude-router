// Synthetic offline scenarios. No provider calls, probabilities, inferred quality or live routing.
import { routeSpec } from '../../lib/config.mjs';
import { cachePolicy, routeCacheKey } from '../../lib/cost.mjs';
import { compareEpisodeActions } from './episode-actions.mjs';

const record = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const integer = (n) => Number.isSafeInteger(n) && n >= 0;
const number = (n) => Number.isFinite(n) && n >= 0;

/**
 * Build a matched finite scenario table and compare it. `steps` gives one context/output per request;
 * `initial` holds observed cache facts. `writeEvidence` is a fixture assumption, not provider evidence:
 * `full` simulates a full-prefix write after each request; `unknown` assumes no later hit.
 * `other` per action is the entire additional episode cost range, excluding all request input/output.
 * A forced reentry is a hard routing event, not an optional cost-based switch.
 */
export function generateEpisodeComparison(config, input) {
  if (!record(config) || !record(config.models) || !record(input)) return { status: 'unknown', reason: 'input' };
  const { incumbent, guards, actions, steps, initial, reversalRisk, writeEvidence, reentry, expiredReturnDelayMs } = input;
  if (reentry === 'required') return { status: 'blocked', reason: 'forced-reentry' };
  if (reentry !== 'none') return { status: 'unknown', reason: 'reentry' };
  if (!['full', 'unknown'].includes(writeEvidence) || !['none', 'possible'].includes(reversalRisk))
    return { status: 'unknown', reason: 'assumptions' };
  if (!Array.isArray(steps) || !steps.length || steps.length > 64 || (reversalRisk === 'possible' && steps.length < 3) ||
      !record(initial) || !record(initial.models) || !integer(initial.requests) || !number(initial.at) ||
      !Array.isArray(actions) || !actions.length || actions.length > 16 || !record(incumbent) || !record(guards))
    return { status: 'unknown', reason: 'input' };
  if (reversalRisk === 'possible' && (!number(expiredReturnDelayMs) || expiredReturnDelayMs === 0))
    return { status: 'unknown', reason: 'return-delay' };
  if (steps.some((step, i) => !record(step) || !number(step.contextTokens) || step.contextTokens === 0 ||
      !number(step.delayMs) || (i === 0 && step.delayMs !== 0) || typeof step.compacted !== 'boolean'))
    return { status: 'unknown', reason: 'steps' };
  if (Object.values(initial.models).some((state) => !record(state) || !number(state.lastAt) || state.lastAt > initial.at))
    return { status: 'unknown', reason: 'initial-cache' };
  if (reversalRisk === 'possible') {
    const model = routeSpec(config, incumbent);
    if (!model) return { status: 'unknown', reason: 'incumbent' };
    const cache = cachePolicy(config, model.id);
    if (cache.mode === 'explicit') {
      const lifetimes = Object.values(cache.ttlMs ?? {});
      if (!lifetimes.length || lifetimes.some((ttl) => !number(ttl)) || expiredReturnDelayMs < Math.max(...lifetimes))
        return { status: 'unknown', reason: 'return-delay' };
    }
  }
  const specs = reversalRisk === 'possible'
    ? [{ id: 'no-return', reversal: 'none' }, { id: 'return-warm', reversal: 'return' },
       { id: 'return-expired', reversal: 'return', expired: true }, { id: 're-escalation', reversal: 're-escalation', expired: true }]
    : [{ id: 'no-return', reversal: 'none' }];
  try {
    const generated = actions.map((action) => {
      if (!record(action) || !record(action.route)) throw new TypeError('action');
      const cases = specs.map((spec) => {
        let at = initial.at;
        let requests = initial.requests;
        let models = structuredClone(initial.models);
        const rows = steps.map((step, index) => {
          at += step.delayMs + (index === 1 && spec.expired ? expiredReturnDelayMs : 0);
          if (!number(at) || !integer(requests)) throw new TypeError('cursor');
          if (step.compacted) models = {};
          const route = action.kind === 'stay' || (index === 1 && spec.reversal !== 'none') ||
            (index > 1 && spec.reversal === 'return') ? incumbent : action.route;
          const facts = { contextTokens: step.contextTokens, requests, models: structuredClone(models) };
          const row = { route, at, output: step.output, uncertainPrefix: writeEvidence === 'unknown', facts };
          if (writeEvidence === 'full') {
            const key = routeCacheKey(config, route);
            models[key] = { prefixTokens: step.contextTokens, lastAt: at, requests };
          }
          requests++;
          return row;
        });
        return { id: spec.id, reversal: spec.reversal, horizon: steps.length, requests: rows, other: action.other };
      });
      return { id: action.id, kind: action.kind, route: action.route, constraints: action.constraints, cases };
    });
    return { status: 'generated', actions: generated,
      comparison: compareEpisodeActions(config, { incumbent, guards, reversalRisk, actions: generated }) };
  } catch {
    return { status: 'unknown', reason: 'scenario-input' };
  }
}
