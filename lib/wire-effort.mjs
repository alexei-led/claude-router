import { modelSpec } from './savings.mjs';

// What Claude Code does with a step's effort. On a 5.x Claude model, with the experimental betas on, it states effort
// per message (beta per-turn-control): a new effort reaches the API only on a request that carries user input, so a
// tool-result step keeps the effort of the turn's first request. Opus 4.8 and other providers' models take the effort of
// every step. Measured on Claude Code 2.1.348 (experiments/fork-effort-check).
// The oldest Claude Code known to send per-message effort rows: the build the hold was measured on
// (experiments/fork-effort-check/README.md). Older builds, down to MIN_CLAUDE_CODE, are unverified and keep the old behavior.
export const WIRE_EFFORT_FROM = '2.1.348';

// Whether a Claude Code version is at least WIRE_EFFORT_FROM. An unreadable version is not.
export function wireEffortSupported(/** @type {string | undefined | null} */ version) {
  const parse = (/** @type {string} */ v) => /^(\d+)\.(\d+)\.(\d+)(?:$|-)/.exec(v)?.slice(1).map(Number);
  const have = parse(version ?? '');
  const need = parse(WIRE_EFFORT_FROM) ?? [];
  if (!have) return false;
  for (let i = 0; i < 3; i += 1) if (have[i] !== need[i]) return (have[i] ?? 0) > (need[i] ?? 0);
  return true;
}

const PER_MESSAGE = /^claude-(opus|sonnet|haiku|fable)-5(-|$)/;

export const takesEffortPerMessage = (/** @type {string | undefined} */ model) => PER_MESSAGE.test(model ?? '');

// The effort a tool-result step must keep: that of the turn's last request with user input, and the model it went to.
// Null where the step takes any effort (a first step, one that carries a person's queued prompt, betas off, or a
// request with input that did not go to a per-message model).
export function wireHoldOf(config, { index, turnId, first, queued = false }) {
  const input = queued || !(index > 0);
  if (!config.effortPerMessage || input || first?.turnId !== turnId || !takesEffortPerMessage(first.model)) return null;
  return { model: first.model, effort: first.effort };
}

// The model and effort of a request as it goes out. A model on which Claude Code takes the effort of any step keeps
// its own: a model switch mid-turn still takes the route's effort.
export function holdWirePair(pair, hold) {
  if (!hold || !pair || !takesEffortPerMessage(pair.model) || pair.effort === hold.effort) return pair;
  return { ...pair, effort: hold.effort };
}

// A native fallback goes out unchanged. Attribute the held effort only if the receiving model supports it.
export function observedNativePair(config, pair, hold) {
  if (!hold || !takesEffortPerMessage(pair.model)) return pair;
  const efforts = modelSpec(config, pair.model)?.efforts;
  const supported = efforts?.includes(hold.effort) || (efforts?.length && Number.isFinite(hold.effort));
  return { ...pair, effort: supported ? hold.effort : null };
}

// The loop with the decision's effort set to the one the request will carry.
export function holdWireEffort(loop, hold) {
  const decision = holdWirePair(loop?.decision, hold);
  return decision === loop?.decision ? loop : { ...loop, decision };
}
