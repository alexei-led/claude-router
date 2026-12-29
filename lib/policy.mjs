// Switching policy v0 (docs/architecture.md): stickiness, escalation floor, cost-gated votes.
import { rank, resolveRoute, routeSpec, TIERS } from './config.mjs';
import * as nativeCosts from './cost.mjs';

// Whether an answer is about the task already running: a review inside a turn (facts.midTurn), a turn the engine
// started from progress on the running work (facts.progress: a task notification, an observer's report), or a new
// prompt the classifier scores as a continuation. On the same task either way is open, but a cheaper route waits for
// facts.downAllowed: the dwell since the last model change and a checkpoint the activity can show (completedSince). Auto
// lets a new prompt on an expired cache go without the checkpoint, to a cheaper route of equal capability (restartsCold).
export function sameTaskOf(config, advice, facts) {
  return (
    Boolean(facts.midTurn) || Boolean(facts.progress) || (advice?.continuation ?? 0) >= config.policy.continuationMass
  );
}

// Main turns in a row that asked the classifier and got no advice, after which the next such turn goes to the
// session's model.
export const NO_ADVICE_TURNS = 3;
// The reason of such a turn.
export const CLASSIFIER_OUTAGE = 'classifier-unavailable';
// Errors of a classifier that is not set up, or of a turn that was dropped: nothing was asked.
const NOT_ASKED = ['missing-key', 'missing-account', 'cancelled'];

// The streak of turns without advice after this turn's classifier result, and whether the turn goes to the session's
// model: the incumbent is the router's own last route, so an outage would otherwise keep a cheaper model for as long
// as it lasts. A turn that asked nothing (a pin: no advice, no error) leaves the streak as it is.
export function adviceOutage(streak = 0, { advice, error }) {
  if (advice) return { streak: 0, ownModel: false };
  if (!error || NOT_ASKED.includes(error)) return { streak, ownModel: false };
  return { streak: streak + 1, ownModel: error === 'paused' || streak >= NO_ADVICE_TURNS };
}

export function initialState() {
  return { turn: 0, votes: [], holdUntilTurn: 0, holdExhausted: false, escalatedSignature: null };
}

// Returns { tier, reason, state, estimate }. `baseline` is the tier used when nothing argues otherwise. Tiers rank the
// choice; prices come from routes: each candidate tier at `routeFor(tier)`, the incumbent at the route it runs on.
// `escalateTo(incumbent)` names the tier repeated failures move to, or null when no tier helps this turn.
// Below the top tier, leave an unused failure for a later activity or history.
export function decide(args) {
  if (args.config.policy.returnRule !== 'shadow') return decideOnce(args);
  // Shadow: the move is the one without the return rule; the rule's own choice is recorded beside it.
  const asked = (returnRule) =>
    decideOnce({ ...args, config: { ...args.config, policy: { ...args.config.policy, returnRule } } });
  const [plain, ruled] = [asked('off'), asked('apply')];
  if (ruled.tier === plain.tier) return plain;
  return { ...plain, estimate: { ...plain.estimate, returnRule: { tier: ruled.tier, reason: ruled.reason } } };
}

function decideOnce({
  config,
  facts,
  advice,
  state,
  baseline,
  now,
  costs = nativeCosts,
  routeFor = (tier) => resolveRoute(config, tier),
  incumbentRoute = null,
  escalateTo = (tier) => TIERS[rank(tier) + 1] ?? null,
}) {
  const next = { ...state, turn: state.turn + 1, votes: [...state.votes] };
  const incumbent = facts.lastRoute && TIERS.includes(facts.lastRoute) ? facts.lastRoute : baseline;
  const current = incumbentRoute ?? routeFor(incumbent);
  const stay = (reason, estimate = /** @type {object | null} */ (null)) => result(incumbent, reason, next, estimate);

  const failure = facts.failure;
  const freshFailure = failure && failure.signature !== next.escalatedSignature;
  const escalation = freshFailure ? escalateTo(incumbent) : null;
  if (freshFailure && (escalation || incumbent === 'high')) {
    next.escalatedSignature = failure.signature;
    next.holdUntilTurn = next.turn + config.policy.escalationHoldTurns;
    next.holdExhausted = !escalation;
    next.votes = [];
    if (!escalation) return stay('escalation-exhausted');
    const gated = cashGate(config, routeFor(escalation), facts, now, costs, routeFor);
    return gated.blocked ? gatedResult(gated, incumbent, next) : result(escalation, 'escalation', next);
  }
  if (next.turn <= next.holdUntilTurn) return stay(next.holdExhausted ? 'hold-exhausted' : 'hold');
  if (!advice) return stay('no-advice');
  if (advice.choice === 'uncertain') return stay('uncertain');

  const choice = advice.choice;
  // Keep enough votes for the longest streak either move needs.
  const kept = Math.max(config.policy.upgradeVotes, config.policy.downgradeVotes);
  next.votes = [...next.votes, { tier: choice, turn: next.turn }].slice(-kept);
  if (rank(choice) === rank(incumbent)) return stay('same-tier');
  // Before the first measured reply of a history there is no cache it built, so staying protects nothing and one
  // vote is enough. Facts without the field keep the streak.
  const fresh = facts.historyMeasured === false;
  const upgradeVotes = fresh ? 1 : config.policy.upgradeVotes;
  const downgradeVotes = fresh ? 1 : config.policy.downgradeVotes;

  if (rank(choice) > rank(incumbent)) {
    const upgrade = massAbove(advice.probabilities, incumbent);
    const tax = Math.max(
      0,
      costs.switchingTaxUsd(config, routeFor(choice), current, facts, now) +
        (costs.returnAdjustmentUsd?.(config, routeFor(choice), current, facts, now) ?? 0),
    );
    const threshold =
      config.policy.upgradeBase + config.policy.upgradeSlope * (tax / (tax + config.policy.upgradePivotUsd));
    const jump = rank(choice) - rank(incumbent) >= 2 && upgrade >= config.policy.jumpConfidence;
    const streak = trailing(next.votes, (v) => rank(v.tier) > rank(incumbent));
    const cache = {
      candidate: cacheOf(config, routeFor(choice), facts, now, costs),
      incumbent: cacheOf(config, current, facts, now, costs),
    };
    const estimate = { taxUsd: tax, threshold, upgradeMass: upgrade, streak, cache };
    if (!jump && !(streak >= upgradeVotes && upgrade >= threshold)) return stay('upgrade-pending', estimate);
    // The gate applies only to a move the votes and the bar already take, so a blocked one cannot skip them.
    const gated = cashGate(config, routeFor(choice), facts, now, costs, routeFor);
    return gated.blocked
      ? gatedResult(gated, incumbent, next)
      : result(choice, jump ? 'jump' : 'upgrade', next, estimate);
  }

  // The move lands on the cheapest tier the answer supports as a whole: from the choice up to just below the
  // incumbent, the first tier whose mass at or below it clears its bar. A split answer (micro 0.8, low 0.16) on high
  // moves to low instead of waiting for micro alone to reach the bar. A pending stay reports the choice's estimate.
  /** @type {object | null} */
  let pending = null;
  for (const target of TIERS.filter((t) => rank(t) >= rank(choice) && rank(t) < rank(incumbent))) {
    const support = massAtOrBelow(advice.probabilities, target);
    const streak = trailing(next.votes, (v) => rank(v.tier) <= rank(target));
    // A downgrade is not always cheaper this turn: a cold candidate next to a warm incumbent can pay a bigger cache
    // write than it saves. The bar rises with that cost, net of what the next turns save, the way the upgrade bar does.
    const tax = Math.max(
      0,
      costs.downgradeTaxUsd(config, routeFor(target), current, facts, now, config.policy.downgradeHorizonTurns) +
        (costs.returnAdjustmentUsd?.(config, routeFor(target), current, facts, now) ?? 0),
    );
    const threshold =
      config.policy.downgradeMass + config.policy.downgradeSlope * (tax / (tax + config.policy.downgradePivotUsd));
    const estimate = { downgradeMass: support, streak, taxUsd: tax, threshold };
    pending ??= estimate;
    if (support < threshold || streak < downgradeVotes) continue;
    // A failure still fresh here found no stronger route (escalateTo): until a check passes, nothing moves down.
    if ((freshFailure || sameTaskOf(config, advice, facts)) && !facts.downAllowed)
      return stay('downgrade-held', estimate);
    const gated = cashGate(config, routeFor(target), facts, now, costs, routeFor);
    // A blocked downgrade stays: the strongest plan tier can rank above the incumbent, and a downgrade never moves up.
    return gated.blocked ? stay('cash-gate', gated.estimate) : result(target, 'downgrade', next, estimate);
  }
  return stay('downgrade-pending', pending);
}

// Share of a model's window the next request may fill. The estimate leaves out the new prompt and tool
// results, so a model drops out before the conversation reaches its limit.
export const CONTEXT_FILL = 0.8;

// The lowest tier at or above `tier` whose model fits `tokens` of context. Routes need not grow in window
// with rank, so the search falls back to any tier that fits, then to the largest window, keeping `tier` on a tie.
export function fitTier(config, tier, tokens, routeFor = (t) => resolveRoute(config, t)) {
  const windowOf = (t) => routeSpec(config, routeFor(t)).contextWindow;
  const fits = (t) => tokens <= windowOf(t) * CONTEXT_FILL;
  if (fits(tier)) return tier;
  return (
    TIERS.slice(rank(tier)).find(fits) ??
    TIERS.find(fits) ??
    TIERS.reduce((best, t) => (windowOf(t) > windowOf(best) ? t : best), tier)
  );
}

// Cold-write guard: an automatic route (upgrade, downgrade, escalation or activity move) to a credits-billed model whose cache is not warm must not start with a cache
// write above `cashCapUsd`. It bounds that one estimated write, not the spend of the turn: a warm cache passes, but for
// what a ping did not renew (coldShare), and output is not counted.
export function cashGate(
  config,
  route,
  facts,
  now,
  costs = nativeCosts,
  routeFor = (tier) => resolveRoute(config, tier),
) {
  if (routeSpec(config, route).billing !== 'credits') return { blocked: false };
  const cache = nativeCosts.cachePolicy(config, routeSpec(config, route).id);
  const key = costs.routeCacheKey(config, route, facts.effort);
  const learned = nativeCosts.learnedFor(facts, routeSpec(config, route).id);
  const tokens = costs.nextContextTokens(facts);
  const share = nativeCosts.coldShare(facts.models[key], tokens, (state) =>
    costs.isWarm(state, now, cache, facts.requests, learned),
  );
  if (share === 0) return { blocked: false };
  const cold = share * costs.coldWriteUsd(config, route.model, tokens, now);
  if (cold <= config.policy.cashCapUsd) return { blocked: false };
  const fallback = [...TIERS].reverse().find((t) => routeSpec(config, routeFor(t)).billing === 'plan');
  const estimate = {
    coldUsd: cold,
    cap: config.policy.cashCapUsd,
    cache: cacheOf(config, route, facts, now, costs),
  };
  return { blocked: true, fallback, estimate };
}

// A blocked upgrade or escalation lands on the strongest plan tier when that is above the incumbent, else stays.
function gatedResult(gated, incumbent, state) {
  const tier = gated.fallback && rank(gated.fallback) > rank(incumbent) ? gated.fallback : incumbent;
  return result(tier, 'cash-gate', state, gated.estimate);
}

function cacheOf(config, route, facts, now, costs) {
  const cache = nativeCosts.cachePolicy(config, routeSpec(config, route).id);
  const key = costs.routeCacheKey(config, route, facts.effort);
  return costs.cacheState(
    facts.models[key],
    now,
    cache,
    facts.requests,
    nativeCosts.learnedFor(facts, routeSpec(config, route).id),
  );
}

function trailing(votes, predicate) {
  let count = 0;
  for (let i = votes.length - 1; i >= 0 && predicate(votes[i]); i -= 1) count += 1;
  return count;
}

function result(tier, reason, state, estimate = /** @type {object | null} */ (null)) {
  return { tier, reason, state, estimate };
}

// Probability mass strictly above a tier; `uncertain` supports neither direction.
export function massAbove(probabilities, tier) {
  return TIERS.filter((t) => rank(t) > rank(tier)).reduce((sum, t) => sum + probabilities[t], 0);
}

export function massAtOrBelow(probabilities, tier) {
  return TIERS.filter((t) => rank(t) <= rank(tier)).reduce((sum, t) => sum + probabilities[t], 0);
}
