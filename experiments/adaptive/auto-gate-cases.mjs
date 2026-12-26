// Scripted turns with one expected route each. A case the base passes is a guard: a candidate must still pass it. A
// case the base fails is a target of the fix it is named after.
import { armSetup, ID, play, rating } from './auto-gate-sim.mjs';

export const POLICIES = ['classic', 'effort-first', 'session', 'episode'];
const EFFORT_ONLY = ['effort-first', 'session', 'episode'];
const READ = { tool: 'Read', input: { file_path: 'src/a.ts' } };
const EDIT = { tool: 'Edit', input: { file_path: 'src/a.ts' } };
const TEST = { tool: 'Bash', input: { command: 'npm test' } };
const PASS = [EDIT, TEST];
const FAIL = [EDIT, { ...TEST, error: true, result: 'FAIL 1' }];

const turn = (level, extra = {}) => ({
  level,
  mass: 0.99,
  continuation: 0.9,
  activity: 'code',
  phase: 'produce',
  steps: [],
  ...extra,
});
const many = (count, level, extra) => Array.from({ length: count }, () => turn(level, extra));
const first = (level, extra) => turn(level, { continuation: 0, ...extra });
const HARD = 3;
const EASY = 1;

const lowered = (at) => ['low', 'medium'].includes(at.effort);
const enough = (at, activity = 'code') => rating('two', at.alias, at.effort, activity) >= HARD;

// `at` holds the first request of each turn.
export const CASES = [
  {
    // A pin takes its tier's demand for one turn, and the turn after it is back on the route before it.
    name: 'pin-holds',
    turns: [first(EASY), turn(EASY), turn(EASY, { router: ['pin high'] }), turn(EASY)],
    ok: (at) => enough(at[2]) && at[3].model === at[1].model && at[3].effort === at[1].effort,
  },
  {
    name: 'failed-check-holds',
    turns: [first(HARD, { steps: PASS }), turn(HARD, { steps: FAIL }), ...many(8, EASY, { steps: [READ] })],
    ok: (at) => at.slice(2).every((row) => enough(row)),
  },
  {
    name: 'one-noisy-answer',
    context: 320_000,
    turns: [first(EASY), ...many(3, EASY), turn(HARD, { mass: 0.85, side: EASY }), ...many(2, EASY)],
    ok: (at) => at.every((row) => row.alias === 'sonnet'),
  },
  {
    name: 'sustained-hard-small',
    turns: [first(EASY), turn(EASY), ...many(6, HARD, { steps: PASS })],
    ok: (at) => at.slice(4).every((row) => enough(row)),
  },
  {
    name: 'sustained-hard-large',
    context: 320_000,
    turns: [first(EASY), turn(EASY), ...many(6, HARD, { steps: PASS })],
    ok: (at) => at.slice(4).every((row) => enough(row)),
  },
  {
    name: 'adequate-after-change',
    turns: [first(EASY), turn(EASY), ...many(4, EASY, { activity: 'debug' })],
    ok: (at) => at.every((row) => row.alias === 'sonnet'),
  },
  {
    name: 'effort-comes-down',
    target: EFFORT_ONLY,
    turns: [first(EASY), turn(HARD, { steps: PASS }), first(EASY, { steps: [READ] }), ...many(6, EASY, { steps: [READ] })],
    ok: (at) => lowered(at.at(-1)),
  },
  {
    name: 'pending-drop',
    target: EFFORT_ONLY,
    version: '2.1.332',
    turns: [first(EASY), turn(HARD, { steps: PASS }), turn(EASY), turn(EASY), turn(null), ...many(8, EASY)],
    ok: (at) => lowered(at.at(-1)),
  },
  {
    name: 'activity-shortfall',
    target: POLICIES,
    turns: [first(HARD, { steps: PASS }), ...many(2, HARD, { steps: PASS }), ...many(3, HARD, { activity: 'docs', steps: PASS })],
    // The case starts on a route that is adequate for code; the last two docs turns need one adequate for docs.
    ok: (at) => at.slice(-2).every((row) => enough(row, 'docs')),
  },
  {
    name: 'effort-step-stall',
    target: ['episode'],
    context: 350_000,
    turns: [first(EASY), first(HARD), ...many(6, HARD, { mass: 0.84 })],
    ok: (at) => enough(at.at(-1)),
  },
];

export async function runCases(kit, names = null) {
  const results = {};
  const violations = [];
  for (const item of CASES) {
    if (names && !names.includes(item.name)) continue;
    results[item.name] = {};
    for (const policy of POLICIES) {
      const arm = armSetup({ policy, ...(item.version ? { version: item.version } : {}) });
      const played = await play(kit, arm, item.turns, item.context);
      violations.push(...played.violations.map((v) => `${item.name} ${policy}: ${v}`));
      if (!played.auto) violations.push(`${item.name} ${policy}: Auto did not run`);
      const at = item.turns.map((_, n) => played.rows.find((row) => row.n === n));
      results[item.name][policy] = at.every((row) => row && Object.values(ID).includes(row.model)) && item.ok(at);
    }
  }
  return { results, violations };
}
