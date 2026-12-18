// Public design probes only: fixed synthetic history, checkpoints, ratings and output lengths.
// Compare the cost of each projected choice without consulting its independent fixture requirement.
import { capabilityOf } from '../../lib/auto-engine.mjs';
import { DEFAULTS } from '../../lib/config.mjs';
import { routeCacheKey } from '../../lib/cost.mjs';
import { generateEpisodeComparison } from './episode-generator.mjs';
import { evaluateDevelopmentCases } from './work-signals-cases.mjs';

const incumbent = { model: 'opus', effort: 'xhigh' };
const worker = { model: 'haiku', effort: 'high' };
const at = Date.parse('2026-12-18T10:00:00Z');
const contextTokens = 100_000;
const guards = {
  votes: true,
  holdClear: true,
  dwellAllowed: true,
  checkpointVerified: true,
  compaction: 'clear',
  allowCheckpointException: false,
  applyCheckpointException: false,
};

function compare(demand, scenario, reversalRisk) {
  if (!scenario) return { status: 'unknown', reason: 'unknown-horizon' };
  if (reversalRisk === 'possible' && scenario.requests < 3)
    return { status: 'unknown', reason: 'incomplete-reentry-path' };
  const action = (kind, route) => {
    const rating = capabilityOf(DEFAULTS.models[route.model], route);
    return {
      id: kind,
      kind,
      route,
      other: { min: 0, max: 0 },
      constraints: {
        available: true,
        history: true,
        context: true,
        images: true,
        cash: true,
        permission: true,
        capability: rating !== null && rating >= demand,
      },
    };
  };
  const result = generateEpisodeComparison(DEFAULTS, {
    incumbent,
    guards,
    actions: [action('stay', incumbent), action('switch', worker)],
    steps: Array.from({ length: scenario.requests }, (_, i) => ({
      contextTokens,
      output: { min: 100, max: 100 },
      delayMs: i ? 1000 : 0,
      compacted: false,
    })),
    initial: {
      at,
      requests: 10,
      models: { [routeCacheKey(DEFAULTS, incumbent)]: { prefixTokens: contextTokens, lastAt: at, requests: 9 } },
    },
    reversalRisk,
    reentry: 'none',
    writeEvidence: 'full',
    expiredReturnDelayMs: 3_601_000,
  });
  if (result.status !== 'generated') return result;
  const { status, action: choice, comparisons } = result.comparison;
  return { status, choice, alternative: comparisons?.[0]?.status };
}

export function compareDevelopmentWork() {
  const { rows, counts } = evaluateDevelopmentCases();
  return {
    counts,
    rows: rows.map(({ id, baseline, projected, scenario, floor, candidateMiss, falseEscalation }) => {
      const evaluate = (risk) =>
        floor === null ? { status: 'unknown', reason: 'unknown-work' } : compare(projected, scenario, risk);
      return {
        id,
        baseline,
        projected,
        candidateMiss,
        falseEscalation,
        demandOnly: compare(baseline, scenario, 'none'),
        noReturn: evaluate('none'),
        withReturn: evaluate('possible'),
      };
    }),
  };
}
