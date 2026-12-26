// Setups: named routing patches on top of the profile, which a session switches between. A setup holds only what a
// project's local file may hold. Composed over the project's layers, under the session mode, pins and keywords. Pure.
import { ACTIVITIES, isSetupName, NO_SETUP, resolveRoute, TIERS, writtenRoute } from './config.mjs';
import { modelName } from './display.mjs';
import { applyRoutingPatch, applyStoredRouting, PATCH_FIELDS, SELECTED_AUTO } from './project-routing.mjs';

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const DIGEST = /^[a-f0-9]{64}$/;

// Each setup of the profile file alone must give a valid config on the profile, or the file is invalid.
export function checkSetups(config) {
  for (const [name, patch] of Object.entries(config.setups)) {
    const other = Object.keys(patch).find((key) => !PATCH_FIELDS.includes(key));
    if (other !== undefined) throw new Error(`setups.${name}.${other} is not a setting a setup may hold`);
    try {
      applyRoutingPatch(config, patch);
    } catch (error) {
      throw new Error(`setups.${name}: ${/** @type {Error} */ (error).message}`, { cause: error });
    }
  }
}

/**
 * The stored record of saved setups. `replaceable`: the record is there and unreadable, so a save may write over it.
 * @returns {{ setups: Record<string, object>, error: string | null, replaceable: boolean }}
 */
export function readSavedSetups(value, identity) {
  if (value === undefined) return { setups: {}, error: null, replaceable: true };
  if (!(isRecord(value) && DIGEST.test(identity) && value.identity === identity))
    return {
      setups: {},
      replaceable: false,
      error: 'saved setups have an unverified identity. Check the active profile and plugin storage',
    };
  const valid =
    value.version === 1 &&
    isRecord(value.setups) &&
    Object.entries(value.setups).every(
      ([name, patch]) =>
        isSetupName(name) && isRecord(patch) && Object.keys(patch).every((key) => PATCH_FIELDS.includes(key)),
    );
  return valid
    ? { setups: value.setups, error: null, replaceable: true }
    : { setups: {}, error: 'saved setups are unreadable; /router save replaces them', replaceable: true };
}

export const setupRecord = (identity, setups) => ({ version: 1, identity, setups });

// Every setup a session can use, by name: the profile file's first, which wins over a saved one of the same name.
/**
 * @param {Record<string, any>} file
 * @param {Record<string, any>} saved
 * @returns {Record<string, { patch: any, saved: boolean }>}
 */
export function allSetups(file, saved) {
  /** @type {Record<string, { patch: any, saved: boolean }>} */
  const out = {};
  for (const [name, patch] of Object.entries(file)) out[name] = { patch, saved: false };
  for (const [name, patch] of Object.entries(saved)) out[name] ??= { patch, saved: true };
  return out;
}

// The routing that runs with setup `name` over the project's layers (`preference.config`). A setup that is gone or does
// not fit leaves those layers as they are, with the reason as `problem`.
/**
 * @param {{ base: any, adaptive: any, preference: { config: any, record: any } }} project
 * @param {Record<string, { patch: any, saved: boolean }>} setups
 * @param {string | null | undefined} name
 */
export function withSetup({ base, adaptive, preference }, setups, name) {
  const under = preference.config;
  if (!name) return { config: under, setup: null, problem: null };
  if (!Object.hasOwn(setups, name)) return { config: under, setup: null, problem: 'is not defined any more' };
  const { patch, saved } = /** @type {{ patch: any, saved: boolean }} */ (setups[name]);
  try {
    // A saved "auto" picked in the pane runs on the catalog that pick runs on.
    const config =
      saved && patch.routingEngine === SELECTED_AUTO
        ? applyRoutingPatch(
            applyStoredRouting(base, { ...preference.record?.patch, routingEngine: SELECTED_AUTO }, adaptive),
            { ...patch, routingEngine: 'auto' },
            true,
          )
        : applyRoutingPatch(under, patch, saved);
    return { config, setup: { name, patch, saved }, problem: null };
  } catch (error) {
    return {
      config: under,
      setup: null,
      problem: `does not fit this project: ${/** @type {Error} */ (error).message}`,
    };
  }
}

// Why Routes and Policy are read-only, on the pane and in a refusal.
export const setupLock = (name) => `${name} is in use. Choose ${NO_SETUP} to edit this project’s routes`;

// Every setting a patch holds, as its path.
function leaves(tree, path = []) {
  if (!isRecord(tree)) return [path];
  return Object.entries(tree).flatMap(([key, value]) => leaves(value, [...path, key]));
}

// Whether a setup's patch would cover any of `edits` (routingEdits), so that the edit would change nothing that runs.
export function setupHides(patch, edits) {
  const held = leaves(patch).filter((path) => path.length);
  return edits.some(({ path }) => held.some((leaf) => leaf.every((key, i) => i >= path.length || key === path[i])));
}

// `later` over `earlier`, setting by setting.
function mergePatches(earlier, later) {
  const out = { ...earlier };
  for (const [key, value] of Object.entries(later))
    out[key] = isRecord(value) && isRecord(out[key]) ? mergePatches(out[key], value) : value;
  return out;
}

// A setup that sets one field of a cell saved as "use the tier's model" runs the tier's route with that field. Saved as
// written it would go over the built-in cell in another project, so the cell is saved whole.
function wholeCells(changed, setup, config) {
  if (!setup.activities) return setup;
  const activities = Object.fromEntries(
    Object.entries(setup.activities).map(([activity, tiers]) => [
      activity,
      Object.fromEntries(
        Object.entries(tiers).map(([tier, cell]) => [
          tier,
          cell && changed.activities?.[activity]?.[tier] === null
            ? { ...writtenRoute(config, tier), ...changed.routes?.[tier], ...setup.routes?.[tier], ...cell }
            : cell,
        ]),
      ),
    ]),
  );
  return { ...setup, activities };
}

// What `/router save` keeps: the project's stored overrides with the unsaved pane edits (`changed`), then the setup in
// use, then the session mode. The classifier and consultant picks cannot be in a setup; `leftOut` says there were some.
export function sessionSetup({ changed, setup = null, mode = /** @type {string | null} */ (null), config }) {
  const used = wholeCells(changed, setup ?? {}, config);
  const merged = mergePatches(mergePatches(changed, used), mode ? { mode } : {});
  const { classifier, consultant, ...patch } = merged;
  return { patch, leftOut: classifier !== undefined || consultant !== undefined };
}

// The settings a patch holds, by name.
/** @param {Record<string, any>} patch */
export function settingsOf(patch) {
  return Object.entries(patch).flatMap(([key, value]) => {
    if (key === 'mode') return ['mode'];
    if (key === 'routingEngine') return ['engine'];
    if (key === 'activityRouting') return ['activity routing'];
    if (key === 'baselineTier') return ['start tier'];
    if (key === 'routes') return Object.keys(value).map((tier) => `${tier} route`);
    if (key === 'activities')
      return Object.entries(value).flatMap(([activity, tiers]) =>
        Object.keys(tiers).map((tier) => `${activity} at ${tier}`),
      );
    if (key === 'policy') return Object.keys(value).map((field) => `policy.${field}`);
    if (key === 'modes') return Object.keys(value).map((mode) => `${mode} mode policy`);
    return Object.keys(value).map((id) => `${id} deadline`);
  });
}

// One line of what a setup changes; `config` is the config with it, which names what its routes run.
export function describeSetup(patch, config) {
  const route = (tier, activity = /** @type {string | null} */ (null)) => {
    const { model, effort } = resolveRoute(config, tier, activity);
    return [modelName(config.models[model].id), effort].filter(Boolean).join(' · ');
  };
  const words = [];
  if (patch.mode) words.push(`mode ${patch.mode}`);
  if (patch.routingEngine) words.push(`engine ${patch.routingEngine === SELECTED_AUTO ? 'auto' : patch.routingEngine}`);
  if (patch.activityRouting) words.push(`activity routing ${patch.activityRouting}`);
  if (patch.baselineTier) words.push(`start tier ${patch.baselineTier}`);
  for (const tier of TIERS) if (patch.routes?.[tier]) words.push(`${tier} runs ${route(tier)}`);
  for (const activity of ACTIVITIES)
    for (const tier of TIERS) {
      const cell = patch.activities?.[activity]?.[tier];
      if (cell === null) words.push(`${activity} at ${tier} uses the tier’s route`);
      else if (cell) words.push(`${activity} at ${tier} runs ${route(tier, activity)}`);
    }
  const rest = settingsOf({
    policy: patch.policy ?? {},
    modes: patch.modes ?? {},
    classifiers: patch.classifiers ?? {},
  });
  return [...words, ...rest].join(', ') || 'nothing over the profile';
}
