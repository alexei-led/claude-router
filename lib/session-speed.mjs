// Session-local observed request latency only. Never normalize a served model ID or infer an unobserved speed.
import { EFFORTS } from './config.mjs';

export const SPEED_MAX_ROUTES = 24;
export const SPEED_MAX_SAMPLES = 9;
export const SPEED_MAX_AGE_MS = 60 * 60 * 1000;
const MAX_ELAPSED_MS = 24 * 60 * 60 * 1000;
const record = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const time = (x) => Number.isSafeInteger(x) && x >= 0;
const modelId = (x) => typeof x === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}(?:\[1m\])?$/.test(x);
const effortId = (x) => x === null || EFFORTS.includes(x) || (Number.isSafeInteger(x) && x >= 0);
const elapsed = (x) => Number.isSafeInteger(x) && x > 0 && x <= MAX_ELAPSED_MS;
const empty = () => ({ version: 1, routes: [] });

// Treat stored session data as untrusted. Future, expired and malformed observations cannot contribute.
function recent(samples, at) {
  if (!time(at) || !record(samples) || samples.version !== 1 || !Array.isArray(samples.routes)) return empty();
  const routes = [];
  for (const route of samples.routes.slice(0, 256)) {
    if (
      !record(route) ||
      !modelId(route.model) ||
      !effortId(route.effort) ||
      !Array.isArray(route.values) ||
      routes.some((item) => item.model === route.model && item.effort === route.effort)
    )
      continue;
    const values = route.values
      .slice(-256)
      .filter((v) => record(v) && time(v.at) && v.at <= at && at - v.at <= SPEED_MAX_AGE_MS && elapsed(v.elapsedMs))
      .sort((a, b) => a.at - b.at)
      .slice(-SPEED_MAX_SAMPLES)
      .map((v) => ({ at: v.at, elapsedMs: v.elapsedMs }));
    if (values.length) routes.push({ model: route.model, effort: route.effort, values });
  }
  routes.sort((a, b) => b.values.at(-1).at - a.values.at(-1).at);
  return { version: 1, routes: routes.slice(0, SPEED_MAX_ROUTES) };
}

export function recordSpeed(samples, observation) {
  const at = observation?.at;
  const result = recent(samples, at);
  if (
    !record(observation) ||
    !time(at) ||
    !modelId(observation.model) ||
    !effortId(observation.effort) ||
    !elapsed(observation.elapsedMs)
  )
    return result;
  const index = result.routes.findIndex(
    (route) => route.model === observation.model && route.effort === observation.effort,
  );
  const previous = index < 0 ? [] : result.routes.splice(index, 1)[0].values;
  result.routes.unshift({
    model: observation.model,
    effort: observation.effort,
    values: [...previous, { at, elapsedMs: observation.elapsedMs }].slice(-SPEED_MAX_SAMPLES),
  });
  result.routes = result.routes.slice(0, SPEED_MAX_ROUTES);
  return result;
}

/** @param {unknown} samples @param {any} query */
export function expectedMs(samples, query) {
  if (!record(query)) return null;
  const { model, effort, at } = query;
  if (!modelId(model) || !effortId(effort) || !time(at)) return null;
  const route = recent(samples, at).routes.find((one) => one.model === model && one.effort === effort);
  if (!route || route.values.length < 3) return null;
  const sorted = route.values.map((one) => one.elapsedMs).sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
