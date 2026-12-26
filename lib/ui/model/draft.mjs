// The route draft the Routes and Policy tabs edit, and what it changed against the saved config. Routes and Policy edit
// one draft and save together; Classifier saves each pick at once.

import {
  ACTIVITIES,
  effectiveActivities,
  effectiveRoutes,
  sameCell,
  sameRoute,
  TIERS,
  tuningOf,
} from '../../config.mjs';
import { modelName, percent } from '../../display.mjs';
import { applyRoutingEdits, routingEdits } from '../../project-routing.mjs';
import { plural } from './format.mjs';

// The route draft the Routes and Policy tabs edit: the saved routes, activity overrides and mode until the person
// changes one.
export function routeDraftOf(config, view) {
  if (view.routeDraft) return view.routeDraft;
  const base = structuredClone({
    ...(config.provider && config.provider !== 'anthropic' ? { provider: config.provider } : {}),
    routes: config.routes,
    baselineTier: config.baselineTier,
    activities: config.activities,
    activityRouting: config.activityRouting,
  });
  return { ...structuredClone(base), base };
}

/** @typedef {'downgradeVotes' | 'horizon' | 'cashCapUsd' | 'activityMass'} TuneKey */

// Rows: [key, label, format, router.json field]. Typed as tuples so tsc keeps each position's type.
/** @type {[TuneKey, string, (value: number) => string, string][]} */
export const POLICY_ROWS = [
  ['downgradeVotes', 'Votes to go down', String, 'policy.downgradeVotes'],
  ['horizon', 'Payback horizon', (v) => plural(v, 'turn'), 'policy.downgradeHorizonTurns'],
  ['cashCapUsd', 'Credits cap', (v) => `$${v.toFixed(2)}`, 'policy.cashCapUsd'],
  ['activityMass', 'Activity threshold', percent, 'policy.activityMass'],
];

// The four Consultant fields the pane drafts; power writes separately.
/** @type {['when' | 'model' | 'effort' | 'switchWhen', string][]} */
export const CONSULTANT_ROWS = [
  ['when', 'Ask on'],
  ['model', 'Ask'],
  ['effort', 'Effort'],
  ['switchWhen', 'Switch when'],
];

const TRIGGER_SET = { both: 'hard prompts and repeated failures', hard: 'hard prompts', failure: 'repeated failures' };
export const consultantWhen = (when) => (when.length > 1 ? 'both' : when[0]);

export function consultantSetting(config, key, value) {
  if (key === 'when') return TRIGGER_SET[consultantWhen(value)];
  if (key === 'model')
    return value === null ? 'the model Router would move to' : modelName(config.models[value]?.id ?? value);
  if (key === 'effort') return value ?? 'its effort';
  if (value === 'cost') return 'advice costs more than a switch';
  if (value === 'never') return 'never';
  return 'from the file';
}

const sameConsultantSetting = (key, a, b) =>
  key === 'when'
    ? consultantWhen(a) === consultantWhen(b)
    : key === 'switchWhen' && typeof a === 'object' && a && typeof b === 'object' && b
      ? a.count === b.count && a.minutes === b.minutes
      : a === b;

// What Routes and Policy changed and have not saved: tiers, baseline, activity cells and mode against the saved config,
// policy values against the values the draft started from. `cells` lists [activity, tier] pairs.
export function routingChanges(config, shown) {
  // While a setup is in use the pane shows the routes and policy it configures: an unsaved draft was made on the
  // profile's, so it waits.
  const view = shown.setup ? {} : shown;
  const raw = routeDraftOf(config, view);
  const draft = { ...effectiveRoutes(raw, config), ...effectiveActivities(raw, config) };
  const saved = tuningOf(config);
  const base = view.tuningBase ?? saved;
  const tuning = { ...saved, ...view.tuning };
  const tiers = TIERS.filter((tier) => !sameRoute(draft.routes[tier], config.routes[tier]));
  const baseline = draft.baselineTier !== config.baselineTier;
  const cells = ACTIVITIES.flatMap((activity) =>
    TIERS.filter((tier) => !sameCell(draft.activities[activity]?.[tier], config.activities[activity]?.[tier])).map(
      (tier) => [activity, tier],
    ),
  );
  const mode = draft.activityRouting !== config.activityRouting;
  const policy = POLICY_ROWS.map(([key]) => key).filter(
    (key) => Object.hasOwn(view.tuning ?? {}, key) && view.tuning[key] !== base[key],
  );
  const consultantBase = view.consultantBase ?? config.consultant;
  const consultant = { ...config.consultant, ...view.consultantDraft };
  const consult = CONSULTANT_ROWS.map(([key]) => key).filter(
    (key) =>
      Object.hasOwn(view.consultantDraft ?? {}, key) &&
      !sameConsultantSetting(key, consultant[key], consultantBase[key]),
  );
  const count = tiers.length + Number(baseline) + cells.length + Number(mode) + policy.length + consult.length;
  return { draft, saved, tuning, tiers, baseline, cells, mode, policy, consultant, consultantBase, consult, count };
}

// `patch` with what Routes and Policy hold unsaved, read against the values each edit started from, so it is the same
// while a setup is in use. Consultant edits are left out: a setup cannot hold them.
export function draftPatch(patch, view, config) {
  let out = patch;
  if (view.routeDraft) {
    const { base, ...draft } = view.routeDraft;
    out = applyRoutingEdits(out, routingEdits(base, draft));
  }
  const base = view.tuningBase ?? tuningOf(config);
  const tuned = POLICY_ROWS.filter(([key]) => Object.hasOwn(view.tuning ?? {}, key) && view.tuning[key] !== base[key]);
  return applyRoutingEdits(
    out,
    tuned.map(([key, , , path]) => ({ path: path.split('.'), value: view.tuning[key] })),
  );
}
