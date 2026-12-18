// Public, hand-authored development contrasts. Requirements are synthetic oracles, not model grades.
import { projectWork } from './work-signals.mjs';

const ordinary = {
  demand: 1,
  operation: 'read',
  goal: 'first',
  risk: 'normal',
  verification: 'fresh',
  duration: 'one-request',
  remaining: 4,
};
const task = (id, subject, required, expectedProjected, patch = {}) => ({
  id,
  subject,
  required,
  expectedProjected,
  input: { ...ordinary, ...patch },
});

export const developmentCases = [
  task('isolated-read', 'lookup', 1, 1),
  task('first-read-hard-goal', 'lookup', 3, 3, { goal: 'continuing-design' }),
  task('lock-description', 'locks', 1, 1, { operation: 'describe' }),
  task('lock-design', 'locks', 3, 3, { operation: 'design' }),
  task('lock-apply', 'locks', 2, 2, { operation: 'apply' }),
  task('lock-diagnose', 'locks', 3, 3, { operation: 'diagnose' }),
  // The same easy task is mislabelled as design; this is an adverse case.
  task('wrong-design-label', 'locks', 1, 3, { operation: 'design' }),
  task('missing-design-label', 'locks', 3, 1, { operation: 'unknown', goal: 'unknown' }),
  task('data-loss-risk', 'storage', 3, 3, { risk: 'data-loss' }),
  task('stale-test', 'storage', 3, 3, { verification: 'stale' }),
  task('repeated-failure', 'storage', 3, 3, { verification: 'repeated-failure' }),
  task('hard-one', 'duration', 3, 3, { operation: 'design', remaining: 6 }),
  task('hard-bounded', 'duration', 3, 3, { operation: 'design', duration: 'bounded', remaining: 6 }),
  task('hard-short-remaining', 'duration', 3, 3, { operation: 'design', duration: 'bounded', remaining: 2 }),
  task('unknown-horizon', 'duration', 3, 3, { operation: 'design', duration: 'unknown', remaining: undefined }),
];

export function evaluateDevelopmentCases() {
  const rows = developmentCases.map(({ id, subject, required, input }) => {
    const projected = projectWork(input);
    const baseline = input.demand;
    const candidateMiss = projected.effectiveDemand < required;
    const baselineMiss = baseline < required;
    const falseEscalation = projected.effectiveDemand > required;
    return {
      id,
      subject,
      demand: input.demand,
      required,
      baseline,
      projected: projected.effectiveDemand,
      floor: projected.capabilityFloor,
      scenario: projected.scenario,
      baselineMiss,
      candidateMiss,
      falseEscalation,
      improved: baselineMiss && !candidateMiss && !falseEscalation,
      regressed: !baselineMiss && falseEscalation,
      unknownOperation: !['describe', 'read', 'apply', 'diagnose', 'design'].includes(input.operation),
    };
  });
  return {
    rows,
    counts: {
      changed: rows.filter((row) => row.projected !== row.baseline).length,
      improved: rows.filter((row) => row.improved).length,
      regressed: rows.filter((row) => row.regressed).length,
      baselineMiss: rows.filter((row) => row.baselineMiss).length,
      candidateMiss: rows.filter((row) => row.candidateMiss).length,
      falseEscalation: rows.filter((row) => row.falseEscalation).length,
      unknownFloor: rows.filter((row) => row.floor === null).length,
      unknownScenario: rows.filter((row) => row.scenario === null).length,
      unknownOperation: rows.filter((row) => row.unknownOperation).length,
    },
  };
}
