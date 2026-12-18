// Shadow-only session observations. Caller supplies successful, nonconcurrent replies, never a prediction.
import { ACTIVITIES, EFFORTS } from './config.mjs';

export const SPEED_MAX_ROUTES = 24;
export const SPEED_MAX_SAMPLES = 9;
export const SPEED_MAX_AGE_MS = 60 * 60 * 1000;
const MAX_ELAPSED_MS = 24 * 60 * 60 * 1000;
const record = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const count = (x) => Number.isSafeInteger(x) && x >= 0;
const modelId = (x) => typeof x === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}(?:\[1m\])?$/.test(x);
const effortId = (x) => x === null || EFFORTS.includes(x) || count(x);
const providerId = (x) => typeof x === 'string' && /^[a-z0-9][a-z0-9._-]{0,31}$/.test(x);
const elapsed = (x) => Number.isSafeInteger(x) && x > 0 && x <= MAX_ELAPSED_MS;
const empty = () => ({ version: 2, routes: [] });
const fields = ['model', 'effort', 'provider', 'activity', 'inputBand', 'outputBand', 'cacheBand'];
const same = (a, b) => fields.every((field) => a[field] === b[field]);
const band = (n) => {
  if (!n) return 0;
  const x = 2 ** Math.floor(Math.log2(n));
  return x > n ? x / 2 : x;
};
function cohort(x) {
  if (
    !record(x) ||
    !modelId(x.model) ||
    !effortId(x.effort) ||
    !providerId(x.provider) ||
    !ACTIVITIES.includes(x.activity) ||
    !count(x.inputTokens) ||
    !count(x.outputTokens) ||
    !count(x.cacheReadTokens) ||
    x.cacheReadTokens > x.inputTokens
  )
    return null;
  return {
    model: x.model,
    effort: x.effort,
    provider: x.provider,
    activity: x.activity,
    inputBand: band(x.inputTokens),
    outputBand: band(x.outputTokens),
    cacheBand: x.cacheReadTokens === 0 ? 'cold' : x.cacheReadTokens / x.inputTokens >= 0.8 ? 'warm' : 'partial',
  };
}

// Only the bounded numeric shape survives an untrusted session record. Version 1 has no cohorts and is discarded.
function recent(samples, at) {
  if (!count(at) || !record(samples) || samples.version !== 2 || !Array.isArray(samples.routes)) return empty();
  const routes = [];
  for (const route of samples.routes.slice(0, 256)) {
    if (!record(route) || !Array.isArray(route.values)) continue;
    const values = route.values
      .slice(-256)
      .flatMap((value) => {
        const key = cohort({
          ...value,
          model: route.model,
          effort: route.effort,
          provider: route.provider,
          activity: route.activity,
        });
        if (
          !key ||
          !same(key, route) ||
          !count(value.at) ||
          value.at > at ||
          at - value.at > SPEED_MAX_AGE_MS ||
          !elapsed(value.elapsedMs)
        )
          return [];
        return [
          {
            at: value.at,
            elapsedMs: value.elapsedMs,
            inputTokens: value.inputTokens,
            outputTokens: value.outputTokens,
            cacheReadTokens: value.cacheReadTokens,
          },
        ];
      })
      .sort((a, b) => a.at - b.at)
      .slice(-SPEED_MAX_SAMPLES);
    if (values.length && !routes.some((item) => same(item, route))) {
      const { model, effort, provider, activity, inputBand, outputBand, cacheBand } = route;
      routes.push({ model, effort, provider, activity, inputBand, outputBand, cacheBand, values });
    }
  }
  routes.sort((a, b) => b.values.at(-1).at - a.values.at(-1).at);
  return { version: 2, routes: routes.slice(0, SPEED_MAX_ROUTES) };
}

export function recordSpeed(samples, observation) {
  const at = observation?.at;
  const result = recent(samples, at);
  const key = cohort(observation);
  if (!key || !count(at) || !elapsed(observation.elapsedMs)) return result;
  const index = result.routes.findIndex((route) => same(route, key));
  const previous = index < 0 ? [] : result.routes.splice(index, 1)[0].values;
  const { elapsedMs, inputTokens, outputTokens, cacheReadTokens } = observation;
  result.routes.unshift({
    ...key,
    values: [...previous, { at, elapsedMs, inputTokens, outputTokens, cacheReadTokens }].slice(-SPEED_MAX_SAMPLES),
  });
  result.routes = result.routes.slice(0, SPEED_MAX_ROUTES);
  return result;
}

/** @param {unknown} samples @param {any} query */
export function expectedMs(samples, query) {
  const key = cohort(query);
  if (!key || !count(query.at)) return null;
  const route = recent(samples, query.at).routes.find((one) => same(one, key));
  if (!route || route.values.length < 3) return null;
  const sorted = route.values.map((one) => one.elapsedMs).sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// A comparison is available only after each exact token-count triple was observed in the same cohort.
export function compareSpeed(samples, query) {
  if (!record(query)) return null;
  const { baseline, candidate } = query;
  const a = cohort(baseline),
    b = cohort(candidate);
  if (
    !a ||
    !b ||
    !count(baseline.at) ||
    baseline.at !== candidate.at ||
    !['provider', 'activity', 'inputBand', 'outputBand', 'cacheBand'].every((key) => a[key] === b[key])
  )
    return null;
  const stored = recent(samples, baseline.at);
  const seen = (key, observed) =>
    stored.routes
      .find((route) => same(route, key))
      ?.values.some(
        (value) =>
          value.inputTokens === observed.inputTokens &&
          value.outputTokens === observed.outputTokens &&
          value.cacheReadTokens === observed.cacheReadTokens,
      );
  if (!seen(a, baseline) || !seen(b, candidate)) return null;
  const baselineMs = expectedMs(stored, baseline),
    candidateMs = expectedMs(stored, candidate);
  return baselineMs === null || candidateMs === null
    ? null
    : { baselineMs, candidateMs, ratio: candidateMs / baselineMs };
}

// The latest confirmed workload defines the cohort. Display only: never feed the medians into routing.
export function speedRows(samples, observation, rows, config) {
  return rows.map((row) => ({
    ...row,
    medianMs: expectedMs(samples, { ...observation, model: config.models[row.model]?.id, effort: row.effort }),
  }));
}
