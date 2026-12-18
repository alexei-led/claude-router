// Offline only. Eligibility and scenario completeness are supplied by the evaluator, not inferred from a transcript.
import { EFFORTS } from '../../lib/config.mjs';
import { samePhysicalModel } from '../../lib/route.mjs';
import { compareScenarios } from './effort-scenarios.mjs';

const KINDS = ['stay', 'raise', 'lower', 'switch', 'return'];
const CONSTRAINTS = ['available', 'history', 'context', 'images', 'cash', 'capability', 'permission'];
const record = (value) => value && typeof value === 'object' && !Array.isArray(value);
const name = (value) => typeof value === 'string' && /^[a-z0-9-]{1,40}$/.test(value);
const sameRoute = (a, b) => a?.model === b?.model && a?.effort === b?.effort;

// Cases have the same IDs and reversal labels across actions. Each request includes its own
// next-context/cache facts; `other` includes all remaining charges once, including any return or re-escalation.
export function compareEpisodeActions(config, { incumbent, guards, reversalRisk, actions } = {}) {
  if (!record(config) || !record(config.models) || !record(incumbent) || !record(guards) || !Array.isArray(actions) || actions.length < 1 || actions.length > 16)
    return { status: 'unknown', reason: 'invalid-input' };
  if (!['none', 'possible'].includes(reversalRisk)) return { status: 'unknown', reason: 'reversal-risk' };
  if (!['clear', 'near'].includes(guards.compaction)) return { status: 'unknown', reason: 'compaction' };
  if (['votes', 'holdClear', 'dwellAllowed', 'checkpointVerified', 'allowCheckpointException', 'applyCheckpointException'].some(
    (key) => typeof guards[key] !== 'boolean',
  )) return { status: 'unknown', reason: 'guards' };
  if (new Set(actions.map((action) => action?.id)).size !== actions.length) return { status: 'unknown', reason: 'actions' };
  const stays = actions.filter((action) => action?.kind === 'stay');
  if (stays.length !== 1 || !sameRoute(stays[0].route, incumbent)) return { status: 'unknown', reason: 'baseline' };
  const baseline = stays[0];
  if (!Array.isArray(baseline.cases) || !baseline.cases.length || baseline.cases.length > 32)
    return { status: 'unknown', reason: 'scenarios' };
  const ids = baseline.cases.map((item) => item?.id);
  if (ids.some((id) => !name(id)) || new Set(ids).size !== ids.length) return { status: 'unknown', reason: 'scenarios' };
  if (reversalRisk === 'possible' && !['none', 'return', 're-escalation'].every((label) => baseline.cases.some((c) => c?.reversal === label)))
    return { status: 'unknown', reason: 'reversal-scenarios' };
  if (baseline.cases.some((c) => !record(c) || !['none', 'return', 're-escalation'].includes(c.reversal)))
    return { status: 'unknown', reason: 'scenarios' };

  const comparisons = [];
  for (const action of actions) {
    if (!record(action) || !name(action.id) || !KINDS.includes(action.kind) || !record(action.route) ||
        !record(action.constraints) || !Array.isArray(action.cases) || action.cases.length !== ids.length)
      return { status: 'unknown', reason: 'actions' };
    if (CONSTRAINTS.some((key) => typeof action.constraints[key] !== 'boolean')) return { status: 'unknown', reason: 'constraints' };
    if (action.cases.some((c, i) => !record(c) || c.id !== ids[i] || c.reversal !== baseline.cases[i].reversal ||
      !Array.isArray(c.requests) || !sameRoute(c.requests[0]?.route, action.route)))
      return { status: 'unknown', reason: 'scenarios' };
    const physical = samePhysicalModel(config, incumbent.model, action.route.model);
    const from = EFFORTS.indexOf(incumbent.effort);
    const to = EFFORTS.indexOf(action.route.effort);
    if ((action.kind === 'stay' && !sameRoute(action.route, incumbent)) ||
        (['raise', 'lower'].includes(action.kind) && (!physical || from < 0 || to < 0 || (action.kind === 'raise' ? to <= from : to >= from))) ||
        (['switch', 'return'].includes(action.kind) && physical)) return { status: 'unknown', reason: 'action-kind' };
    if (!CONSTRAINTS.every((key) => action.constraints[key])) {
      if (action === baseline) return { status: 'blocked', reason: 'baseline-constraints' };
      comparisons.push({ id: action.id, status: 'blocked', reason: 'constraints' });
      continue;
    }
    if (action === baseline) continue;
    const scenarios = action.cases.map((c, i) => ({ horizon: c.horizon, stay: baseline.cases[i], change: c }));
    const result = compareScenarios(config, scenarios);
    if (result.scenarios.some((c) => c.status !== 'priced')) {
      comparisons.push({ id: action.id, status: 'unknown', reason: 'cost-bounds' });
      continue;
    }
    comparisons.push({ id: action.id, status: result.eligible ? 'favorable' : 'not-favorable',
      upperDifference: Math.max(...result.scenarios.map((c) => c.upperDifference)) });
  }
  // A model switch must beat every feasible same-model option, not just the current effort.
  for (const result of comparisons.filter((item) => item.status === 'favorable')) {
    const candidate = actions.find((action) => action.id === result.id);
    if (!['switch', 'return'].includes(candidate.kind)) continue;
    for (const reference of actions.filter((action) => ['raise', 'lower'].includes(action.kind) && CONSTRAINTS.every((key) => action.constraints[key]))) {
      const pairs = candidate.cases.map((c, i) => ({ horizon: c.horizon, stay: reference.cases[i], change: c }));
      const compared = compareScenarios(config, pairs);
      if (compared.scenarios.some((c) => c.status !== 'priced')) {
        result.status = 'unknown';
        result.reason = 'effort-cost-bounds';
        break;
      }
      const worst = Math.max(...compared.scenarios.map((c) => c.upperDifference));
      result.upperDifference = Math.max(result.upperDifference, worst);
      if (!compared.eligible) {
        result.status = 'not-favorable';
        break;
      }
    }
  }
  // Validate the incumbent even when no alternative exists.
  const self = compareScenarios(config, baseline.cases.map((c) => ({ horizon: c.horizon, stay: c, change: c })));
  if (self.scenarios.some((c) => c.status !== 'priced')) return { status: 'unknown', reason: 'baseline-cost' };
  const best = comparisons.some((c) => c.status === 'unknown')
    ? undefined
    : comparisons.filter((c) => c.status === 'favorable').sort((a, b) => a.upperDifference - b.upperDifference)[0];
  const normalAllowed = guards.votes && guards.holdClear && guards.dwellAllowed && guards.checkpointVerified && guards.compaction === 'clear';
  const checkpointAllowed = guards.votes && guards.holdClear && guards.checkpointVerified && guards.allowCheckpointException && guards.compaction === 'clear';
  const normal = best && normalAllowed ? best.id : baseline.id;
  const checkpoint = best && (normalAllowed || checkpointAllowed) ? best.id : baseline.id;
  const chosen = guards.applyCheckpointException ? checkpoint : normal;
  const status = chosen !== baseline.id ? 'recommend' : comparisons.some((c) => c.status === 'unknown') ? 'unknown' : 'keep';
  return { status, action: chosen, normal, checkpoint, comparisons };
}
