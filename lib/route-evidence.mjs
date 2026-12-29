import { leavesFull } from './cost.mjs';

// A compact, text-free projection of the candidates used in this proposal. `expired`: the turn restarts on an expired
// cache (restartsCold), where the move does not wait for the checkpoint.
export function routeEvidence(candidates, target, facts, expired = false) {
  const sameTarget = (candidate) =>
    candidate.route.model === target.route?.model && candidate.route.effort === target.route?.effort;
  const priority = (candidate) =>
    candidate.incumbent || sameTarget(candidate)
      ? 0
      : !candidate.eligible && candidate.capability !== null && candidate.capability >= target.requirement
        ? 1
        : !candidate.eligible
          ? 2
          : 3;
  // Show distinct models before filling the remaining space with additional effort levels.
  const ordered = [...candidates].sort(
    (a, b) => priority(a) - priority(b) || Number(a.capability === null) - Number(b.capability === null),
  );
  const seen = new Set();
  const first = ordered.filter((candidate) => {
    const repeat = seen.has(candidate.route.model);
    seen.add(candidate.route.model);
    return !repeat || candidate.incumbent || sameTarget(candidate);
  });
  const selected = [...new Set([...first, ...ordered])].slice(0, 8);
  // As the move decides it: leaving a full account does not wait for the dwell, only for the checkpoint itself.
  const dwellSkipped =
    !facts.dwellAllowed &&
    leavesFull(
      candidates.find((candidate) => candidate.incumbent),
      candidates.find(sameTarget),
      facts.planFull,
    );
  const waiting = expired ? 'skipped, cache expired' : 'waiting';
  return {
    dwellAllowed: Boolean(facts.dwellAllowed),
    ...(dwellSkipped ? { dwellSkipped } : {}),
    checkpoint: (dwellSkipped ? facts.checkpointed : facts.downAllowed) ? 'open' : waiting,
    planPressure: facts.planPressure || false,
    candidates: selected.map((candidate) => ({
      model: candidate.route.model,
      effort: candidate.route.effort,
      billing: candidate.billing ?? null,
      capability: candidate.capability,
      ...(candidate.capabilityModel?.provisional?.includes(candidate.route.effort ?? 'default')
        ? { provisional: true }
        : {}),
      // Router passes a marked pair over by its own choice, which is not a hard constraint.
      reasons:
        (candidate.fable || candidate.max) && !candidate.incumbent && !sameTarget(candidate)
          ? [...candidate.reasons, 'not auto-picked']
          : [...candidate.reasons],
      target: sameTarget(candidate),
      incumbent: candidate.incumbent,
    })),
    omitted: candidates.length - selected.length,
  };
}
