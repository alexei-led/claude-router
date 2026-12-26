// Routing modes: one setting that trades cost against answer quality. The
// classifier and the configured routes stay as they are; the mode moves each tier's route by one fixed step. Pure.
import { ACTIVITIES, DEFAULTS, EFFORTS, ROUTING_MODES, rank, resolveRoute, sameRoute, TIERS } from './config.mjs';
import { cheaperPerTurn, clampEffort } from './cost.mjs';
import { canonicalModel, ordinaryMax } from './providers.mjs';

// The route's effort one level up (`step` 1) or down (-1), on what the model lists; null when it cannot move that
// way: a null effort (the session's), a model without efforts, or no listed level in that direction. The model's
// lowest listed level is the floor, so a route never loses its effort.
export function steppedEffort(config, route, step) {
  const supported = config.models[route.model].efforts;
  const from = clampEffort(route.effort, supported);
  if (!from) return null;
  const at = EFFORTS.indexOf(from);
  const choices = step < 0 ? EFFORTS.slice(0, at).reverse() : EFFORTS.slice(at + 1);
  return choices.find((effort) => supported.includes(effort)) ?? null;
}

// The route `mode` runs for tier and activity, always from the configured routes. `cost` takes a model that is cheaper
// per turn (cheaperPerTurn: the price of a repeated prompt, then of input) where one is below: the tier below, or at `low` the
// tier's route without its activity override (never `micro`); else one effort level less. `high` keeps its model, so a turn that clears the upgrade bar runs on the
// strongest one. `quality` one effort level more, else the tier above. One lever per decision; quality keeps the
// model and its cache. `quality` never steps a route up into a `max` effort Router may not pick (ordinaryMax).
// `micro` and `balanced` keep the configured route.
export function modeRoute(config, mode, tier, activity = /** @type {string | null} */ (null)) {
  const cell = activity && config.activities[activity]?.[tier] === null ? null : activity;
  const routeAt = (t) => resolveRoute(config, t, cell);
  const route = routeAt(tier);
  if (mode === 'balanced' || tier === 'micro') return route;
  if (mode === 'cost') {
    const below = tier === 'low' ? resolveRoute(config, 'low') : routeAt(TIERS[rank(tier) - 1]);
    const cheaper = cheaperPerTurn(config, config.models[below.model], config.models[route.model]);
    if (tier !== 'high' && below.model !== route.model && cheaper) return below;
    const effort = steppedEffort(config, route, -1);
    return effort ? { model: route.model, effort } : route;
  }
  // Haiku's documented xhigh empty-answer risk is not a provider-wide effort limit. Preserve explicit higher
  // efforts and session effort; only the automatic promotion prefers High, except medium bounded ops.
  const model = config.models[route.model];
  if (canonicalModel(model.id).replace(/-\d{8}$/, '') === 'claude-haiku-5-5' && route.effort) {
    if (['xhigh', 'max'].includes(route.effort)) return route;
    if (!(tier === 'medium' && cell === 'ops') && model.efforts.includes('high'))
      return { model: route.model, effort: 'high' };
  }
  // Only the step is checked: no built-in route has a `max` Router may not pick, so one on the tier above is written.
  const effort = steppedEffort(config, route, 1);
  return effort && (effort !== 'max' || ordinaryMax(model.id))
    ? { model: route.model, effort }
    : routeAt(TIERS[Math.min(TIERS.length - 1, rank(tier) + 1)]);
}

// The config a turn routes on in `routingMode` ({ mode, source }): every tier's and activity's route as modeRoute
// gives it, and the mode's policy fields over `policy`. `config` must be the configured one (router.config), never a
// result of this function: the transform starts from the configured routes, so repeated turns never step twice.
// `balanced` keeps the routes object as configured.
export function applyMode(config, routingMode) {
  const { mode } = routingMode;
  const policy = { ...config.policy, ...config.modes[mode]?.policy };
  if (mode === 'balanced') return { ...config, policy, routingMode };
  const routes = Object.fromEntries(TIERS.map((tier) => [tier, modeRoute(config, mode, tier)]));
  const activities = {};
  for (const activity of ACTIVITIES)
    for (const tier of TIERS) {
      const route = modeRoute(config, mode, tier, activity);
      if (!sameRoute(route, routes[tier])) activities[activity] = { ...activities[activity], [tier]: route };
    }
  // The sparse effective table can erase an explicit use-tier cell or add an inherited mode preference.
  // Preserve the original declarations so phase floors never override an explicit user cell.
  return { ...config, routes, activities, configuredActivities: config.activities, policy, routingMode };
}

// The active mode and its highest declaring layer.
export function resolveRoutingMode({
  session = /** @type {string | null} */ (null),
  setup = /** @type {string | null} */ (null),
  project = /** @type {string | null} */ (null),
  local = /** @type {string | null} */ (null),
  preference = /** @type {string | null} */ (null),
  profile = /** @type {string | null} */ (null),
} = {}) {
  if (session !== null && ROUTING_MODES.includes(session)) return { mode: session, source: 'session' };
  if (setup !== null && ROUTING_MODES.includes(setup)) return { mode: setup, source: 'setup' };
  if (preference !== null && ROUTING_MODES.includes(preference))
    return { mode: preference, source: 'project preference' };
  if (local !== null && ROUTING_MODES.includes(local)) return { mode: local, source: 'project local' };
  if (project !== null && ROUTING_MODES.includes(project)) return { mode: project, source: 'project' };
  if (profile !== null && ROUTING_MODES.includes(profile)) return { mode: profile, source: 'profile' };
  return { mode: DEFAULTS.mode, source: 'default' };
}

// Where the mode comes from, as a person reads it: a setup goes by its name.
/** @param {{ source: string, setup?: string }} routingMode */
export const modeSourceName = ({ source, setup }) => (source === 'setup' && setup ? setup : source);

// `cost (session)`.
export const modeLabel = (routingMode) => `${routingMode.mode} (${modeSourceName(routingMode)})`;

// A project's `.claude/router.json`, which may hold only `mode`: the repo chooses among routes the user configured,
// never the routes, models or classifier. Returns { mode, error }: a file that does not read is ignored, with a reason
// that names the key, never its value. No file: { mode: null, error: null }.
export function readProjectMode(text) {
  if (text === null) return { mode: null, error: null };
  let file;
  try {
    file = JSON.parse(text);
  } catch {
    return { mode: null, error: 'project .claude/router.json is not valid JSON' };
  }
  if (typeof file !== 'object' || file === null || Array.isArray(file))
    return { mode: null, error: 'project .claude/router.json must be an object' };
  const other = Object.keys(file).find((key) => key !== 'mode');
  if (other !== undefined) return { mode: null, error: 'project .claude/router.json may only set mode' };
  if (!Object.hasOwn(file, 'mode')) return { mode: null, error: null };
  if (!ROUTING_MODES.includes(file.mode))
    return { mode: null, error: `project .claude/router.json mode must be one of ${ROUTING_MODES.join(', ')}` };
  return { mode: file.mode, error: null };
}
