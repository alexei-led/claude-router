// Synthetic hypotheses for offline comparisons. These numbers are not classifier or quality evidence.
import { initialAutoState } from '../../lib/auto-engine.mjs';

const OPERATIONS = { describe: 1, read: 1, apply: 2, diagnose: 3, design: 3 };
const SIGNALS = ['operation', 'risk', 'verification', 'duration', 'remaining', 'goal'];
const owns = (object, key) => typeof key === 'string' && Object.hasOwn(object, key);

// The floor is advisory: an unknown signal never lowers the supplied demand or permits an action.
export function projectWork(input) {
  if (!Number.isInteger(input?.demand)) throw new RangeError('Invalid demand');
  const demand = initialAutoState({ demand: input.demand }).demand;
  const levels = [];
  if (owns(OPERATIONS, input.operation)) levels.push(OPERATIONS[input.operation]);
  if (input.goal === 'continuing-design') levels.push(3);
  if (input.risk === 'data-loss') levels.push(3);
  if (input.verification === 'stale' || input.verification === 'repeated-failure') levels.push(3);
  const capabilityFloor = levels.length ? Math.max(...levels) : null;
  const remaining = input.remaining;
  const scenario =
    Number.isSafeInteger(remaining) && remaining >= 1 && remaining <= 100 &&
    ['one-request', 'bounded'].includes(input.duration)
      ? {
          requests: remaining,
          difficultRequests: { min: 1, max: input.duration === 'one-request' ? 1 : remaining },
          // Alternatives only: no probability or cache-hit claim is implied.
          returns: [false, true],
        }
      : null;
  return { demand, capabilityFloor, effectiveDemand: Math.max(demand, capabilityFloor ?? demand), scenario };
}

// Supply an independent synthetic minimum only for tests; it is not a grade of a model response.
export function compareSignal(input, signal, left, right, required) {
  if (!SIGNALS.includes(signal)) throw new Error('Unknown signal');
  if (required !== undefined && (!Number.isInteger(required) || required < 0 || required > 3))
    throw new RangeError('Invalid synthetic requirement');
  const project = (value) => {
    const result = projectWork({ ...input, [signal]: value });
    return required === undefined
      ? result
      : { ...result, missed: result.effectiveDemand < required, falseEscalation: result.effectiveDemand > required };
  };
  const a = project(left);
  const b = project(right);
  return { left: a, right: b, changed: JSON.stringify(a) !== JSON.stringify(b) };
}
