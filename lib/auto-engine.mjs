// Pure demand → target → move engine. No controller or host calls; table routing does not import this module.
import { acceptActivity, acceptPhase } from './activity.mjs';
import {
  ACTIVITIES,
  accountOf,
  asRun,
  DEFAULTS,
  defaultsFor,
  EFFORTS,
  effortFirst,
  episodePolicy,
  ROUTING_MODES,
  routeSpec,
  sameRoute as sameCell,
  TIERS,
  writtenRoute,
} from './config.mjs';
import * as costs from './cost.mjs';
import { effortStep, episodeTarget } from './episode.mjs';
import { CONTEXT_FILL, sameTaskOf } from './policy.mjs';
import { canonicalModel, isFable, ordinaryMax } from './providers.mjs';
import { autoModelAllowed, historyCompatible, isModelAllowed, isSameModel, samePhysicalModel } from './route.mjs';
import { discoveryTarget, fastCorrection } from './session-policy.mjs';
import { takesEffortPerMessage } from './wire-effort.mjs';

const clamp = (n) => Math.max(0, Math.min(3, n));
const sameRoute = (a, b) => a?.model === b?.model && a?.effort === b?.effort;
const samePhysical = (a, b) =>
  a.requestKey && b.requestKey ? a.requestKey === b.requestKey : sameRoute(a.route, b.route);
const validLevel = (n) => Number.isFinite(n) && n >= 0 && n <= 3 && Number.isInteger(n * 2);

export function initialAutoState({ demand = 2, routedDemand = demand, cause = 'classifier' } = {}) {
  if (!Number.isInteger(demand) || !validLevel(demand) || !validLevel(routedDemand))
    throw new RangeError('demand must be an integer 0..3; routedDemand must be a half-step 0..3');
  return {
    demand,
    routedDemand,
    routeCause: cause,
    demandCause: 'classifier',
    turn: 0,
    votes: [],
    holdUntilTurn: 0,
    escalatedSignature: null,
    escalatedIndex: null,
    headroom: false,
  };
}

const massAbove = (p, level) => TIERS.reduce((sum, tier, i) => sum + (i > level ? (p?.[tier] ?? 0) : 0), 0);
const massAtOrBelow = (p, level) => TIERS.reduce((sum, tier, i) => sum + (i <= level ? (p?.[tier] ?? 0) : 0), 0);
function trailing(votes, predicate) {
  let count = 0;
  for (let i = votes.length - 1; i >= 0 && predicate(votes[i]); i -= 1) count += 1;
  return count;
}

// Only vote/hold policy fields are read here: no route, cache, price, checkpoint or dwell evidence.
// Raw demand is integer; the accepted bounded execute discount never accumulates or discounts a pin/escalation.
export function advanceDemand({
  config,
  state,
  advice = /** @type {{ choice: string, probabilities: Record<string, number>, continuation?: number } | null} */ (
    null
  ),
  facts,
  pin = null,
  pinDiscount = 0,
  boundedExecute = false,
}) {
  const pinned = pin === null ? null : typeof pin === 'string' ? TIERS.indexOf(pin) : pin;
  if (pinned !== null && (!Number.isInteger(pinned) || !validLevel(pinned)))
    throw new RangeError('pin must name a tier or integer demand 0..3');
  // A keyword's pin keeps the bounded-execute discount the turn's own demand took (`pinDiscount`).
  if (pinned !== null)
    return {
      raw: pinned,
      level: clamp(pinned - pinDiscount),
      reason: 'pinned',
      headroom: false,
      escalated: false,
      state,
    };
  const next = { ...state, turn: state.turn + 1, votes: [...state.votes] };
  let reason = 'same-demand';
  let escalated = false;
  const failure = facts.failure;
  const freshFailure =
    failure && (failure.signature !== next.escalatedSignature || (failure.index ?? null) !== next.escalatedIndex);
  if (freshFailure) {
    next.escalatedSignature = failure.signature;
    next.escalatedIndex = failure.index ?? null;
    next.headroom = next.demand === 3;
    next.demand = Math.min(3, next.demand + 1);
    next.demandCause = 'escalation';
    next.holdUntilTurn = next.turn + config.policy.escalationHoldTurns;
    next.votes = [];
    reason = 'escalation';
    escalated = true;
  } else if (next.turn <= next.holdUntilTurn) {
    reason = 'hold';
  } else if (!advice || !TIERS.includes(advice.choice)) {
    reason = advice ? 'uncertain' : 'no-advice';
  } else {
    const choice = TIERS.indexOf(advice.choice);
    next.votes = [...next.votes, choice].slice(-Math.max(config.policy.upgradeVotes, config.policy.downgradeVotes));
    const fresh = facts.historyMeasured === false;
    if (choice > next.demand) {
      const mass = massAbove(advice.probabilities, next.demand);
      const jump = choice - next.demand >= 2 && mass >= config.policy.jumpConfidence;
      const votes = fresh || fastCorrection(config, facts) ? 1 : config.policy.upgradeVotes;
      if (jump || (trailing(next.votes, (v) => v > next.demand) >= votes && mass >= config.policy.upgradeBase)) {
        next.demand = choice;
        next.demandCause = 'classifier';
        next.headroom = false;
        reason = jump ? 'jump' : 'upgrade';
      } else reason = 'upgrade-pending';
    } else if (choice < next.demand) {
      reason = 'downgrade-pending';
      // A new, confidently simpler goal or a verified reporting handoff needn't earn a second vote.
      // The move still pays the normal probability, dwell and cache gates.
      const handoff =
        !failure &&
        !facts.midTurn &&
        !facts.progress &&
        config.activityRouting === 'on' &&
        acceptActivity(config, advice) !== null &&
        (advice.probabilities[advice.choice] ?? 0) >= config.policy.downgradeMass &&
        ((advice.continuation ?? 1) <= 1 - config.policy.continuationMass ||
          (facts.downAllowed && acceptPhase(config, advice) === 'report'));
      for (let target = choice; target < next.demand; target += 1) {
        const votes = fresh || handoff ? 1 : config.policy.downgradeVotes;
        if (
          massAtOrBelow(advice.probabilities, target) < config.policy.downgradeMass ||
          trailing(next.votes, (v) => v <= target) < votes
        )
          continue;
        next.demand = target;
        next.demandCause = 'classifier';
        next.headroom = false;
        reason = 'downgrade';
        break;
      }
    }
  }
  const protectedDemand = escalated || next.turn <= next.holdUntilTurn || next.headroom;
  const discount = boundedExecute && !protectedDemand ? 0.5 : 0;
  return {
    raw: next.demand,
    level: clamp(next.demand - discount),
    reason,
    headroom: next.headroom,
    escalated,
    state: next,
  };
}

function effectiveIncumbent(config, incumbent, facts) {
  const model = config.models[incumbent.model];
  if (!model) return incumbent;
  // An unresolved native null effort is legal but unknown. Never silently clamp an unsupported explicit effort.
  if (incumbent.effort == null && (model.efforts.includes(facts.effort) || Number.isFinite(facts.effort)))
    return { ...incumbent, effort: facts.effort };
  return { ...incumbent, effort: incumbent.effort ?? null };
}

// cost.routeEffort represents native numeric effort through sentEffort, not the configured effort slot.
const pricedRoute = (route) => (typeof route.effort === 'number' ? { ...route, effort: null } : route);
const pricedFacts = (route, facts) => (typeof route.effort === 'number' ? { ...facts, effort: route.effort } : facts);

// The key a model's per-effort maps use: `default` for a model with no effort slots.
const effortKey = (model, route) => (route.effort === null && model.efforts.length === 0 ? 'default' : route.effort);

// The evidence overlay's relative output volume at this effort (evidence-apply.mjs), or null when it has none.
function outputScaleOf(model, route) {
  const scale = model?.outputScale?.[effortKey(model, route)];
  return Number.isFinite(scale) && scale > 0 ? scale : null;
}

// The output volume behind the last reply's length: its own model and effort, which a one-turn pin can set apart from
// the incumbent's. Null when they name no configured model with a scale at that effort.
function replyScaleOf(config, reply) {
  const scales = Object.values(config.models)
    .filter((spec) => isSameModel(spec.id, reply?.model) || isSameModel(reply?.model, spec.id))
    .map((spec) => outputScaleOf(spec, reply));
  return scales.find((scale) => scale !== null) ?? null;
}

// A number is the model's one value; an activity map gives this decision's activity, else its `default` column.
// Unknown stays unknown.
export function capabilityOf(model, route, activity = /** @type {string | null} */ (null)) {
  const key = effortKey(model, route);
  const value = key === null ? undefined : model.capability?.[key];
  if (typeof value === 'number') return validLevel(value) ? value : null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const level = typeof activity === 'string' && Object.hasOwn(value, activity) ? value[activity] : value.default;
  return validLevel(level) ? level : null;
}

// Only the actual supported effort can establish accepted startup demand; unknown capability keeps the baseline.
export function initialIncumbentState({ config, incumbent, facts, activity = null }) {
  const demand = TIERS.indexOf(config.baselineTier);
  const current = effectiveIncumbent(config, incumbent, facts);
  const model = config.models[current.model];
  const capability =
    model && (current.effort === null || model.efforts.includes(current.effort))
      ? capabilityOf(model, current, activity)
      : null;
  return initialAutoState({ demand, routedDemand: capability ?? demand });
}

// Whether the person wrote a route that runs this pair: a cell of theirs that differs from the built-in one, compared as
// the settings give them, before a preset's top effort becomes a level.
function chosenByPerson(config, route) {
  const builtIn = defaultsFor(config.provider);
  // By model id: the person may name the model by another alias than the one that survives as the candidate.
  const id = (alias) => canonicalModel(config.models[alias]?.id);
  return TIERS.some((tier) =>
    [null, ...ACTIVITIES].some((activity) => {
      const written = writtenRoute(config, tier, activity);
      const cell = asRun(config, written);
      return (
        id(cell.model) === id(route.model) &&
        (cell.effort === route.effort || (cell.effort === null && route.effort !== 'max')) &&
        !sameCell(written, writtenRoute(builtIn, tier, activity))
      );
    }),
  );
}

// Marks the pairs Router does not pick by itself (selectTarget). Neither mark is a hard constraint.
function unpicked(config, route, id) {
  const fable = isFable(id);
  const max = route.effort === 'max' && !ordinaryMax(id);
  if (!(fable || max) || chosenByPerson(config, route)) return {};
  return { ...(fable ? { fable } : {}), ...(max ? { max } : {}) };
}

// Each supported pair is assessed independently before any fallback. The incumbent is also assessed, even if its
// model/effort left the catalog; an unresolved native effort can only be retained, never nominated as a new candidate.
// `held` names the model ids held out at `now` (failover.mjs), read fresh each decision: a hold is not catalog
// evidence, so it never enters the catalog fingerprint, and its end needs no state change to be seen.
export function assessCandidates({
  config,
  facts,
  now,
  incumbent,
  contextKnown = Number.isFinite(facts.contextTokens),
  availableModels,
  nativeModel,
  held = /** @type {string[]} */ ([]),
  activity = null,
  mode = config.routingMode?.mode ?? config.mode,
  state = /** @type {{turn:number, holdUntilTurn:number, escalatedSignature?:string|null}|null} */ (null),
  autoRestrictions = true,
  keyword = null,
  wireHold = /** @type {{effort:string|number|null}|null} */ (null),
}) {
  const recovery = state?.escalatedSignature != null && state.turn <= state.holdUntilTurn;
  const current = effectiveIncumbent(config, incumbent, facts);
  const currentSpec = config.models[current.model];
  const routes = Object.entries(config.models).flatMap(([model, spec]) =>
    (spec.efforts.length ? spec.efforts : [null]).map((effort) => ({ model, effort })),
  );
  const listed = routes.some((route) => sameRoute(route, current));
  if (!listed) routes.push(current);
  const tokens = costs.nextContextTokens(facts);
  const replyScale = replyScaleOf(config, facts.lastRequest);
  const candidates = routes.map((route, index) => {
    const model = config.models[route.model];
    const reasons = [];
    const isIncumbent = sameRoute(route, current);
    const selectable = index < routes.length - (listed ? 0 : 1);
    if (!model)
      return {
        route,
        capability: null,
        eligible: false,
        reasons: ['model-missing'],
        incumbent: isIncumbent,
        selectable,
        cache: 'unknown',
        coldWriteUsd: null,
        estimate: null,
      };
    // The catalog already enumerates every effort. Only the pair the host can send may compete.
    const heldEffort = wireHold && effortFirst(config) && takesEffortPerMessage(model.id);
    if (
      (heldEffort && route.effort !== wireHold.effort) ||
      (route.effort !== null &&
        !model.efforts.includes(route.effort) &&
        !(isIncumbent && Number.isFinite(route.effort)))
    )
      reasons.push('effort-unsupported');
    if (!historyCompatible(config, nativeModel, model.id)) reasons.push('history-incompatible');
    if (
      !isModelAllowed(model.id, availableModels, nativeModel) ||
      (facts.ineligible ?? []).some((id) => canonicalModel(id) === canonicalModel(model.id))
    )
      reasons.push('unavailable');
    if (autoRestrictions && !autoModelAllowed(config, model.id, mode, recovery, route.effort))
      reasons.push('mode-excluded');
    if (held.some((id) => samePhysicalModel(config, id, model.id))) reasons.push('held-out');
    // A missing fresh estimate does not erase the observed transcript's token lower bound.
    if (tokens > model.contextWindow * CONTEXT_FILL) reasons.push('context-full');
    if (
      (!contextKnown || facts.historyMeasured === false) &&
      currentSpec &&
      model.contextWindow < currentSpec.contextWindow
    )
      reasons.push('context-unknown');
    if (facts.hasImages && model.imageInput === false) reasons.push('images');
    const pricingFacts = pricedFacts(route, facts);
    const pricingRoute = pricedRoute(route);
    const cacheKey = costs.routeCacheKey(config, pricingRoute, pricingFacts.effort);
    const policy = costs.cachePolicy(config, model.id);
    const learned = costs.learnedFor(facts, model.id);
    const cache = costs.cacheState(facts.models[cacheKey], now, policy, facts.requests, learned);
    const coldWriteUsd = costs.coldWriteUsd(config, route.model, tokens, now);
    const share = costs.coldShare(facts.models[cacheKey], tokens, (entry) =>
      costs.isWarm(entry, now, policy, facts.requests, learned),
    );
    if (model.billing === 'credits' && share * coldWriteUsd > config.policy.cashCapUsd) reasons.push('cash-cap');
    const input = costs.inputBounds(config, pricingRoute, tokens, pricingFacts, now);
    // The last reply's length, moved from its route's output volume to the candidate's when both are known.
    // Approximation: a benchmark's cost per task is read as all output, so input and cache spend in it inflate the
    // volume. Replace it once the evidence carries output tokens per task, or local measurements per route exist.
    const scale = outputScaleOf(model, route);
    const volume = scale !== null && replyScale !== null ? scale / replyScale : 1;
    const output =
      ((costs.ratesAt(model, tokens, now).output ?? 0) * (facts.lastRequest?.outputTokens ?? 0) * volume) / 1e6;
    return {
      route,
      ...unpicked(config, route, model.id),
      billing: model.billing,
      account: accountOf(config, route.model),
      requestKey: JSON.stringify([canonicalModel(model.id), model.efforts.length ? route.effort : null]),
      capability: capabilityOf(model, route, activity),
      capabilityModel: model,
      eligible: reasons.length === 0,
      reasons,
      incumbent: isIncumbent,
      selectable,
      cache,
      coldWriteUsd,
      estimate: { minUsd: input.min + output, maxUsd: input.max + output },
    };
  });
  // A keyword adjusts the target's own alias after ranking. It needs that alias's full assessment.
  return effortFirst(config) && !keyword ? uniqueRequests(candidates, current.model) : candidates;
}

// A second alias must not make the same physical request look more capable than the incumbent.
// Keep the incumbent alias's ratings and restrictions for every effort it lists.
function uniqueRequests(candidates, incumbentAlias) {
  const pairs = new Map();
  for (const candidate of candidates) {
    const key = candidate.requestKey ?? candidate;
    const prior = pairs.get(key);
    if (
      !prior ||
      (candidate.route.model === incumbentAlias && (candidate.selectable || candidate.eligible)) ||
      (prior.route.model !== incumbentAlias && !prior.eligible && candidate.eligible)
    )
      pairs.set(key, candidate);
  }
  return [...pairs.values()];
}

// Rank only known, adequate routes. A plan preference never brings back an excluded candidate.
// Quality headroom is optional: missing it is not a capability shortfall.
function preferredPool(qualified, mode, demand, requirement, tuning, planPressure, current) {
  // A plan route on an account near its limit gives way to one on another account, in every mode. This comes before
  // the quality headroom, which is optional and must not narrow the pool to the accounts to leave.
  const clear = qualified.filter((c) => !costs.underPressure(c, planPressure));
  const yielding = clear.length < qualified.length && clear.some((c) => c.billing === 'plan');
  let pool = yielding ? clear : qualified;
  /** @type {string | null} */
  let reason = null;
  if (mode === 'quality' && demand >= 2 && tuning.qualityHeadroom > 0) {
    const roomy = (c) => c.capability >= requirement + tuning.qualityHeadroom;
    const stronger = pool.filter(roomy);
    // Headroom that only a plan near its limit would have supplied is not bought with credits instead.
    const onCredits =
      yielding &&
      !stronger.some((c) => c.billing === 'plan') &&
      qualified.some((c) => costs.underPressure(c, planPressure) && roomy(c));
    if (stronger.length && stronger.length < pool.length && !onCredits) {
      pool = stronger;
      reason = 'quality-headroom';
    }
  }
  // Named only when the route in use is the one to leave. The dwell wait applies unless that account is full.
  if (yielding && costs.underPressure(current, planPressure)) reason = 'plan-pressure';
  const plans = pool.filter((c) => c.billing === 'plan');
  const credits = pool.filter((c) => c.billing === 'credits');
  if (!plans.length || !credits.length) return { pool, reason };
  if (mode === 'balanced') {
    // Only the running route's own account makes this a pressure move; any other route is left by the usual votes.
    if (plans.every((c) => costs.underPressure(c, planPressure)))
      return {
        pool: credits,
        reason: costs.underPressure(current, planPressure) ? 'plan-pressure' : reason,
        spared: [...new Set(plans.map((c) => c.account))],
      };
    // Every qualified plan counts, the ones set aside for their limit too: credits buy only a stronger route than those.
    const bestPlan = Math.max(...qualified.filter((c) => c.billing === 'plan').map((c) => c.capability));
    const better = credits.filter((c) => c.capability >= bestPlan + tuning.balancedCreditGap);
    if (demand >= 2 && better.length) return { pool: better, reason: 'credit-gap' };
  }
  return { pool: plans, reason: reason ?? 'prefer-plan' };
}

// Ratings stop at 3, so at demand 3 no route can have the headroom. `quality` then takes one more effort of the chosen
// model. A lower demand that only the mode raised to requirement 3 does not. A route the person wrote for another tier
// clears the marks of `unpicked`, so the step checks the model itself. The step counts from the model's lowest adequate effort, never from the running one, so it cannot climb
// from turn to turn and a warm or equally priced effort does not move it.
function qualityStep(pool, chosen, { mode, tuning, demand, planPressure, pinned, headroom, escalation, outcome }) {
  if (mode !== 'quality' || !(tuning.qualityHeadroom > 0) || demand !== 3 || outcome !== 'meets-demand') return null;
  if (pinned || headroom || escalation || !chosen || costs.underPressure(chosen, planPressure)) return null;
  const listed = EFFORTS.filter((effort) => chosen.capabilityModel?.efforts?.includes(effort));
  const at = (candidate) => listed.indexOf(candidate.route.effort);
  const efforts = pool.filter((candidate) => candidate.route.model === chosen.route.model);
  const next = Math.min(...efforts.map(at)) + 1;
  const step = efforts.find((candidate) => next > 0 && at(candidate) === next);
  if (!step || next <= at(chosen)) return null;
  const { id } = step.capabilityModel;
  return isFable(id) || (step.route.effort === 'max' && !ordinaryMax(id)) ? null : step;
}

function equivalentPlanFallback(pool, flags) {
  const { mode, planPressure, pinned, headroom, keyword, recovery, escalation, outcome } = flags;
  if (
    mode !== 'balanced' ||
    pinned ||
    headroom ||
    keyword ||
    recovery ||
    escalation ||
    outcome !== 'declared-below-demand' ||
    pool[0]?.billing !== 'credits' ||
    pool[0].incumbent
  )
    return null;
  const credit = pool[0];
  const ratingsAreNoWeaker = (candidate) =>
    ACTIVITIES.every((activity) => {
      const alternative =
        candidate.capabilityModel && capabilityOf(candidate.capabilityModel, candidate.route, activity);
      const baseline = credit.capabilityModel && capabilityOf(credit.capabilityModel, credit.route, activity);
      return Number.isFinite(alternative) && Number.isFinite(baseline) && alternative >= baseline;
    });
  const maxCost = credit.estimate?.maxUsd;
  return (
    pool.find(
      (candidate) =>
        candidate.billing === 'plan' &&
        !costs.underPressure(candidate, planPressure) &&
        candidate.eligible &&
        Number.isFinite(maxCost) &&
        Number.isFinite(candidate.estimate?.maxUsd) &&
        candidate.estimate.maxUsd <= maxCost &&
        ratingsAreNoWeaker(candidate),
    ) ?? null
  );
}

// A hold forces a stand-in and its demand is accepted with it, so nothing at the same demand would move back. The state
// therefore lists the models holds took away (`state.displaced`, canonical ids) until a turn start can run them again.
const modelOf = (candidate) => canonicalModel(candidate?.capabilityModel?.id);

// The displaced models that can run again, other than the one already running.
function returnable(state, candidates) {
  const running = modelOf(candidates.find((candidate) => candidate.incumbent));
  return (state?.displaced ?? []).filter(
    (id) => id !== running && candidates.some((candidate) => candidate.eligible && modelOf(candidate) === id),
  );
}

// At such a turn start the classic target decides, as it does for startup and forced moves.
const returnDue = (input, candidates) =>
  Boolean(input && !input.continuation && !input.facts.midTurn && returnable(input.state, candidates).length);

function withoutDisplaced(state) {
  if (!state.displaced) return state;
  const { displaced: _displaced, ...rest } = state;
  return rest;
}

// Updates the list before a move is judged. `back`: this turn start's target is a displaced model that can run again,
// so it returns without waiting for demand votes. Its id leaves the list; ids whose holds still run stay.
function holdReturn(input) {
  const { state, candidates, target, continuation, facts, changeCause } = input;
  const listed = changeCause === 'mode' ? [] : (state.displaced ?? []);
  const current = candidates.find((candidate) => candidate.incumbent);
  const held = current?.reasons?.includes('held-out');
  const running = modelOf(current);
  let displaced = held ? [...new Set([...listed, running])] : listed.filter((id) => id !== running);
  let back = false;
  if (!held && !continuation && !facts.midTurn) {
    const ready = returnable({ displaced }, candidates);
    const proposed = candidates.find((candidate) => sameRoute(candidate.route, target.route));
    back = ready.includes(modelOf(proposed));
    displaced = displaced.filter((id) => !ready.includes(id));
  }
  return { state: displaced.length ? { ...state, displaced } : withoutDisplaced(state), back };
}

// Compare only adequate pairs after Auto's constraints and preferences. This changes the target,
// never the authority to move: decideMove still checks votes, dwell, checkpoints and cost.
function effortTarget(input, pool, current, demand) {
  if (
    !input ||
    !effortFirst(input.config) ||
    !current?.eligible ||
    current.capability === null ||
    input.startup ||
    input.changeCause ||
    input.incumbentOrigin
  )
    return null;
  const adequate = pool.includes(current);
  if (!TIERS.includes(input.advice?.choice)) return adequate ? current : null;
  const id = current.capabilityModel.id;
  if (
    adequate &&
    (demand >= input.state.routedDemand ||
      !EFFORTS.includes(current.route.effort) ||
      (costs.cachePolicy(input.config, id).mode !== 'disabled' && !costs.effortSharesCache(input.config, id)))
  )
    return current;
  // Different aliases can name the same physical model. Never borrow an excluded alias's rating.
  const sameModel = pool.filter((pair) => canonicalModel(pair.capabilityModel.id) === canonicalModel(id));
  for (const effort of EFFORTS) {
    const pair = sameModel.find((c) => c.route.effort === effort);
    if (pair) return pair;
  }
  return null;
}

// Goal-first tests one extra half-step at startup. Require positive evidence for the goal, phase
// and tier. Never replace a model choice, infer a missing rating or spend an extra demand vote.
function goalTarget(input, pool, current) {
  if (!input?.startup || !effortFirst(input.config) || input.config.autoPolicy !== 'goal-first') return null;
  const { config, advice, facts } = input;
  if (
    input.changeCause ||
    input.incumbentOrigin ||
    input.wireHold ||
    facts.midTurn ||
    facts.progress ||
    facts.failure ||
    config.activityRouting !== 'on' ||
    advice?.choice !== 'medium' ||
    !(advice.probabilities?.medium >= config.policy.upgradeBase) ||
    acceptActivity(config, advice) !== 'code' ||
    acceptPhase(config, advice) !== 'reason'
  )
    return null;
  const at = EFFORTS.indexOf(current.route.effort);
  if (at < 0 || current.capability !== 2) return null;
  for (const effort of EFFORTS.slice(at + 1)) {
    const pair = pool.find(
      (c) => c.route.model === current.route.model && c.route.effort === effort && c.capability >= 2.5,
    );
    if (pair) return pair;
  }
  return null;
}

// Naming only: a route that meets the requirement and fails the cash cap alone explains the shortfall.
function cappedRoute(candidates, requirement, cheapestFirst) {
  const [cheapest] = candidates
    .filter(
      (candidate) =>
        (candidate.selectable || candidate.incumbent) &&
        candidate.capability !== null &&
        candidate.capability >= requirement &&
        !candidate.fable &&
        !candidate.max &&
        candidate.reasons.length === 1 &&
        candidate.reasons[0] === 'cash-cap',
    )
    .sort(cheapestFirst);
  return cheapest?.route ?? null;
}

// With an unrated destination, neither a weaker model nor a lower effort is known to help. A rated destination
// can use less effort on another model, but not on the same model. Missing strength or effort rules nothing out.
function stepsDown(candidate, current) {
  const unrated = candidate.capability === null;
  const sameModel =
    candidate.route.model === current.route.model ||
    isSameModel(candidate.capabilityModel.id, current.capabilityModel.id) ||
    isSameModel(current.capabilityModel.id, candidate.capabilityModel.id);
  const effort = EFFORTS.indexOf(candidate.route.effort);
  return (
    ((unrated || !sameModel) && candidate.capabilityModel.strength < current.capabilityModel.strength) ||
    ((unrated || sameModel) && effort >= 0 && effort < EFFORTS.indexOf(current.route.effort))
  );
}

// Leave out what Router does not pick by itself, unless nothing else would remain. The current route always stays.
function without(candidates, kind) {
  const rest = candidates.filter((candidate) => !candidate[kind] || candidate.incumbent);
  return rest.some((candidate) => !candidate[kind]) ? rest : candidates;
}

const routable = (candidates) => without(without(candidates, 'fable'), 'max');

const strengthOf = (candidate) => candidate.capabilityModel.strength ?? -1;

// A held model can leave no rated route that meets the requirement, and unrated efforts tie, so config order would run
// the lowest one. Take the strongest unrated model when it outranks every rated one left, at an effort that follows the
// requirement. It stays unrated: it never reads as meeting the demand. A rated model without a `strength` has no known
// order, so it keeps the task.
function heldStandIn(choices, rated, requirement, cheapestFirst) {
  const unrated = choices.filter((candidate) => candidate.capability === null);
  const strongest = Math.max(...unrated.map(strengthOf));
  const unordered = rated.some((candidate) => !Number.isFinite(candidate.capabilityModel.strength));
  if (!unrated.length || (rated.length && (unordered || strongest <= Math.max(...rated.map(strengthOf))))) return null;
  const [first] = unrated.filter((candidate) => strengthOf(candidate) === strongest).sort(cheapestFirst);
  // Demand 0 to 3 reads as low, medium, high and xhigh.
  const wanted = Math.round(requirement);
  const efforts = unrated
    .filter((candidate) => candidate.route.model === first.route.model)
    .sort((a, b) => EFFORTS.indexOf(a.route.effort) - EFFORTS.indexOf(b.route.effort));
  return efforts.findLast((candidate) => EFFORTS.indexOf(candidate.route.effort) <= wanted) ?? efforts[0];
}

export function selectTarget({
  candidates,
  demand,
  mode = 'balanced',
  headroom = false,
  escalation = false,
  tuning = DEFAULTS.autoTuning,
  planPressure = false,
  pinned = false,
  keyword = false,
  recovery = false,
  effortInput = null,
}) {
  if (!validLevel(demand)) throw new RangeError('demand must be a half-step 0..3');
  if (!ROUTING_MODES.includes(mode)) throw new RangeError('unknown automatic routing mode');
  const margin = mode === 'cost' ? -tuning.costDiscount : mode === 'quality' ? 0.5 : 0;
  let requirement = pinned ? demand : clamp(demand + margin);
  const eligible = routable(
    candidates.filter((candidate) => candidate.eligible && (candidate.selectable || candidate.incumbent)),
  );
  const current = candidates.find((candidate) => candidate.incumbent);
  const escalating = (escalation || headroom) && current?.eligible;
  const choices = escalating ? eligible.filter((candidate) => !samePhysical(candidate, current)) : eligible;
  const declared = choices.filter(
    (candidate) =>
      candidate.capability !== null &&
      (!escalating ||
        (current.capability === null
          ? candidate.capability >= requirement && !stepsDown(candidate, current)
          : candidate.capability > current.capability)),
  );
  const cheapestFirst = (a, b) =>
    a.estimate.maxUsd - b.estimate.maxUsd ||
    Number(b.incumbent) - Number(a.incumbent) ||
    (a.capability ?? -1) - (b.capability ?? -1);
  let pool = declared.filter((candidate) => candidate.capability >= requirement);
  let outcome = 'meets-demand';
  let reason = escalating ? 'escalation' : null;
  let spared;
  if (!pool.length) {
    if (declared.length) {
      const highest = Math.max(...declared.map((candidate) => candidate.capability));
      pool = declared.filter((candidate) => candidate.capability === highest);
      outcome = highest >= requirement ? 'meets-demand' : 'declared-below-demand';
    } else {
      pool = choices.filter(
        (candidate) => candidate.capability === null && !(escalating && stepsDown(candidate, current)),
      );
      outcome = 'unknown-only';
      if (escalating) reason = pool.length ? 'escalation-unknown' : 'escalation-exhausted';
    }
  }
  const standIn =
    !escalating && outcome !== 'meets-demand' && candidates.some((c) => c.reasons?.includes('held-out'))
      ? heldStandIn(choices, declared, requirement, cheapestFirst)
      : null;
  if (standIn) [pool, outcome] = [[standIn], 'unknown-only'];
  if (!pinned && !escalating && outcome === 'meets-demand')
    ({ pool, reason, spared } = preferredPool(pool, mode, demand, requirement, tuning, planPressure, current));
  pool = [...pool].sort(cheapestFirst);
  // Apply the payment preference only within the strongest declared shortfall pool.
  const flags = { mode, tuning, demand, planPressure, pinned, headroom, keyword, recovery, escalation, outcome };
  const fallbackPlan = equivalentPlanFallback(pool, flags);
  if (fallbackPlan) {
    pool = [fallbackPlan];
    reason = 'plan-equivalent';
  }
  const ordinary = !reason && !pinned && !keyword && !recovery && outcome === 'meets-demand';
  const goal =
    ordinary && !escalation && !headroom && mode === 'balanced' && demand === 2 && current && pool[0] === current
      ? goalTarget(effortInput, pool, current)
      : null;
  const discovery = ordinary && !escalation && !headroom ? discoveryTarget(effortInput, pool, mode, demand) : null;
  const sticky = ordinary && !returnDue(effortInput, candidates);
  const preferred = discovery ?? goal ?? (sticky ? effortTarget(effortInput, pool, current, demand) : null);
  const step = qualityStep(pool, preferred ?? pool[0], flags);
  const winner = step ?? preferred ?? pool[0] ?? (current?.eligible ? current : null);
  if (goal) {
    reason = 'goal-first';
    requirement = 2.5;
  } else if (discovery) reason = 'session';
  // A payment reason still moves a session here from another model.
  else if (step) reason = reason && current?.route.model !== step.route.model ? reason : 'quality-headroom';
  else if (preferred && preferred !== pool[0]) reason = 'effort-first';
  if (!winner)
    return {
      outcome: 'no-route',
      route: null,
      capability: null,
      requirement,
      estimate: null,
      reason: null,
      headroom: false,
      capped: null,
    };
  if (!pool.length) outcome = 'incumbent';
  const capped = outcome === 'declared-below-demand' ? cappedRoute(candidates, requirement, cheapestFirst) : null;
  if (capped) outcome = 'cash-capped';
  return {
    outcome,
    route: winner.route,
    capability: winner.capability,
    requirement,
    estimate: winner.estimate,
    reason,
    headroom: reason === 'escalation-exhausted',
    capped,
    ...(spared ? { spared } : {}),
  };
}

function bar(base, slope, tax, pivot) {
  return base + slope * (tax / (tax + pivot));
}

// Billing is known even for an unrated, listed credit effort. Never infer a rating
// for an unresolved or numeric native effort, or let an estimate authorize a pin.
function movePreference(current, proposed, target, advice) {
  if (target.outcome !== 'meets-demand') return null;
  if (
    current.billing === 'credits' &&
    proposed.billing === 'plan' &&
    (current.capability !== null || (current.selectable && TIERS.includes(advice?.choice ?? '')))
  )
    return 'prefer-plan';
  if (current.capability === null) return null;
  if (target.reason === 'plan-pressure' && current.billing === 'plan') return 'plan-pressure';
  if (
    (target.reason === 'credit-gap' || target.reason === 'quality-headroom') &&
    (target.capability > current.capability || raisesEffort(current, proposed, target))
  )
    return target.reason;
  return null;
}

// The quality step: a higher effort of the running model at the same rating.
const raisesEffort = (current, proposed, target) =>
  target.reason === 'quality-headroom' &&
  target.capability === current.capability &&
  lowerEffortOfSameModel(current, proposed);

// The rated routes that would meet the demand if the host could send their effort on this step.
function heldAdequate({ wireHold, config, candidates, target }) {
  if (!wireHold || !effortFirst(config)) return [];
  return candidates.filter(
    (pair) =>
      pair.selectable &&
      pair.capability !== null &&
      pair.capability >= target.requirement &&
      pair.reasons.length === 1 &&
      pair.reasons[0] === 'effort-unsupported',
  );
}

const lowerEffortOfSameModel = (pair, current) =>
  canonicalModel(pair.capabilityModel.id) === canonicalModel(current.capabilityModel.id) &&
  EFFORTS.indexOf(pair.route.effort) < EFFORTS.indexOf(current.route.effort);

// Whether a lower effort of the running model would do, but this step does not ask for it: the hold keeps it out, or the
// session returns from a fallback, where Auto does not compare the efforts of one model. A fallback that already runs
// below the accepted demand has settled the drop.
const lowerEffortWaits = (args, running) =>
  [
    ...heldAdequate(args),
    ...(args.incumbentOrigin === 'external-fallback' && (running.capability ?? -1) >= args.state.routedDemand
      ? args.candidates.filter((pair) => pair.eligible && (pair.capability ?? -1) >= args.target.requirement)
      : []),
  ].some((pair) => lowerEffortOfSameModel(pair, running));

// Whether a voted drop in demand still waits for a gate (`state.dropWaits`). A turn without evidence does not settle it:
// no usable answer, a recovery hold that takes no vote, or a tool step that cannot send an adequate lower effort. A
// reentry after a fallback settles it only with a lower effort.
function dropStillWaits(args, move) {
  const { config, state, advice, demandResult, candidates } = args;
  if (!effortFirst(config) || !(demandResult.level < state.routedDemand)) return false;
  const voted = state.dropWaits || demandResult.reason === 'downgrade';
  if (move.state.routedDemand === state.routedDemand)
    return voted || ['dwell-held', 'downgrade-held'].includes(move.reason);
  if (!voted) return false;
  const current = candidates.find((candidate) => candidate.incumbent);
  const running = candidates.find((candidate) => sameRoute(candidate.route, move.route));
  if (running && lowerEffortWaits(args, running)) return true;
  if (TIERS.includes(advice?.choice) && demandResult.reason !== 'hold') return false;
  if (move.reason === 'same-route') return true;
  const before = EFFORTS.indexOf(current?.route.effort);
  const after = EFFORTS.indexOf(move.route?.effort);
  return move.reason === 'reentry' && (before < 0 || after < 0 || after >= before);
}

function settleDrop(args, move) {
  const { dropWaits, ...state } = move.state;
  if (dropStillWaits(args, move))
    return { ...move, state: { ...state, routedDemand: args.state.routedDemand, dropWaits: true } };
  return dropWaits ? { ...move, state } : move;
}

// The level an answer has to be above to move a running route that is rated too low for a demand that is not above the
// accepted one: the kind of work changed, a drop still waits, or a stand-in runs. Null when that is not so. It takes the
// votes an ordinary upgrade takes, so one noisy answer is not enough.
function shortfallAbove({ config, state, candidates, demandResult, advice, target, continuation }) {
  if (continuation) return null;
  const capability = candidates.find((candidate) => candidate.incumbent)?.capability ?? null;
  const short =
    capability !== null &&
    capability < target.requirement &&
    TIERS.indexOf(advice?.choice) >= demandResult.level &&
    trailing(state.votes, (vote) => vote >= demandResult.level) >= config.policy.upgradeVotes;
  return short ? Math.min(Math.floor(capability), Math.ceil(demandResult.level) - 1) : null;
}

// Whether this step can send the target model only at a higher effort than it needs. A move for a shortfall then waits for
// the next turn; its answer still counts.
function holdHidesLowerEffort(args) {
  const proposed = args.candidates.find((candidate) => sameRoute(candidate.route, args.target.route));
  return Boolean(proposed && heldAdequate(args).some((pair) => lowerEffortOfSameModel(pair, proposed)));
}

// Whether only the effort hold keeps out the routes that would meet the demand, so an upgrade has to wait for a turn.
const holdHidesUpgrade = (args) => args.target.outcome !== 'meets-demand' && heldAdequate(args).length > 0;

// Demand votes are NOT read here, except for a shortfall. Pending moves compare against the demand accepted by the
// incumbent.
export function decideMove(input) {
  const args = { ...input, shortfall: shortfallAbove(input), deferShortfall: holdHidesLowerEffort(input) };
  const move = settleDrop(args, addUpUpgrades(args));
  const accepted = args.state.routedDemand;
  // A temporary host hold can leave only a below-demand pair, even on a forced move.
  // Accepting that higher demand would prevent an upgrade once the next turn can send it.
  if (move.state.routedDemand > accepted && holdHidesUpgrade(args))
    return {
      ...move,
      reason: move.reason === 'same-route' ? 'upgrade-pending' : move.reason,
      state: { ...move.state, routedDemand: accepted },
    };
  return move.reason === 'upgrade' && episodePolicy(args.config) ? effortStep(args, move) : move;
}

// Effort-first policies add up consecutive upgrade answers below the bar, so sustained hard work passes it. Each
// answer counts once, at the turn start; an unusable one neither adds nor clears. `upgradeDoubt` is what they leave, and
// the level they were counted above: they say nothing about a higher one.
function addUpUpgrades(args) {
  const { config, state, advice, demandResult, shortfall } = args;
  const counts = effortFirst(config) && !args.continuation && TIERS.includes(advice?.choice);
  const { upgradeDoubt, ...settled } = state;
  const rises = demandResult.level > state.routedDemand;
  const above = Math.floor(rises || shortfall === null ? state.routedDemand : shortfall);
  const mass = massAbove(advice?.probabilities, above);
  const adds = counts && (rises || shortfall !== null) && mass >= config.policy.upgradeBase;
  const left = (upgradeDoubt?.above >= above ? upgradeDoubt.left : 1) * (1 - mass);
  const result = compareReturnRule({
    ...args,
    state: counts ? settled : state,
    upgradeMass: adds ? 1 - left : mass,
  });
  if (result.move) {
    const { upgradeDoubt: _spent, ...moved } = result.state;
    return { ...result, state: moved };
  }
  return adds && (result.reason === 'upgrade-pending' || holdHidesUpgrade(args))
    ? { ...result, state: { ...result.state, upgradeDoubt: { above, left } } }
    : result;
}

function compareReturnRule(input) {
  const args = { ...input, ...holdReturn(input) };
  if (args.config.policy.returnRule !== 'shadow') return decideMoveOnce(args);
  // Shadow: the move is the one without the return rule; the rule's own choice is recorded beside it.
  const asked = (rule) =>
    decideMoveOnce({ ...args, config: { ...args.config, policy: { ...args.config.policy, returnRule: rule } } });
  const [plain, ruled] = [asked('off'), asked('apply')];
  if (ruled.move === plain.move && sameRoute(ruled.route, plain.route)) return plain;
  return {
    ...plain,
    evidence: { ...plain.evidence, returnRule: { move: ruled.move, route: ruled.route, reason: ruled.reason } },
  };
}

// A switch's tax with the way back counted (cost.returnAdjustmentUsd), never below zero.
const withReturn = (config, tax, to, from, facts, now) =>
  Math.max(0, tax + costs.returnAdjustmentUsd(config, to, from, facts, now));

function fitsStartup(current, target, preference) {
  return (
    (target.reason === 'session' ||
      preference ||
      (current.capability !== null && current.capability < target.requirement)) &&
    target.capability !== null &&
    target.capability >= target.requirement
  );
}

function decideMoveOnce({
  config,
  state,
  demandResult,
  target,
  candidates,
  advice = /** @type {{ choice: string, probabilities: Record<string, number> } | null} */ (null),
  facts,
  now,
  changeCause = /** @type {string | null} */ (null),
  startup = false,
  incumbentOrigin = null,
  back = false,
  upgradeMass = 0,
  shortfall = /** @type {number | null} */ (null),
  deferShortfall = false,
}) {
  const current = candidates.find((candidate) => candidate.incumbent);
  const proposed = candidates.find((candidate) => sameRoute(candidate.route, target.route));
  const stay = (reason, evidence = /** @type {object | null} */ (null)) => ({
    move: false,
    route: current?.eligible ? current.route : null,
    reason,
    evidence,
    estimate: target.estimate,
    // The selected physical request can accept new demand without a switch or new route provenance.
    state: reason === 'same-route' ? { ...state, routedDemand: demandResult.level } : state,
  });
  const move = (reason, cause, evidence = /** @type {object | null} */ (null)) => ({
    move: true,
    route: target.route,
    reason,
    evidence,
    estimate: target.estimate,
    // Any other accepted move is a new choice of route, which ends the wait for a held model. A reentry is none: it
    // puts the session back on Auto's own route.
    state: {
      ...(reason === 'forced' || reason === 'reentry' || back ? state : withoutDisplaced(state)),
      routedDemand: demandResult.level,
      routeCause: cause,
    },
  });
  if (!target.route || !proposed?.eligible) return stay('no-route');
  if (incumbentOrigin === 'external-fallback')
    return current && samePhysical(current, proposed) ? stay('same-route') : move('reentry', 'reentry');
  if (!current?.eligible) return move('forced', 'forced');
  if (target.reason === 'escalation-exhausted') return stay('escalation-exhausted');
  if (samePhysical(current, proposed)) return stay('same-route');
  if (
    demandResult.escalated ||
    demandResult.headroom ||
    target.reason === 'escalation' ||
    target.reason === 'escalation-unknown'
  )
    return move(target.reason === 'escalation-unknown' ? 'escalation-unknown' : 'escalation', 'escalation');
  const p = config.policy;
  const from = pricedRoute(current.route);
  const to = pricedRoute(target.route);
  const pricingFacts = pricedFacts(current.route, facts);
  const stronger =
    target.capability !== null &&
    (current.capability === null || target.capability > current.capability || raisesEffort(current, proposed, target));
  const upgrade = (mass, reason, cause) => {
    const taxUsd = withReturn(
      config,
      costs.switchingTaxUsd(config, to, from, pricingFacts, now),
      to,
      from,
      pricingFacts,
      now,
    );
    const threshold = bar(p.upgradeBase, p.upgradeSlope, taxUsd, p.upgradePivotUsd);
    const evidence = { mass, threshold, taxUsd };
    return mass >= threshold ? move(reason, cause, evidence) : stay('upgrade-pending', evidence);
  };
  const preference = movePreference(current, proposed, target, advice);
  const restart = restartsCold({ config, facts, now }, current, target);
  if (back) return upgrade(1, 'reentry', 'reentry');
  // Startup fits a native route the user never selected, before classifier move evidence; demand votes are unchanged.
  if (startup && fitsStartup(current, target, preference)) return upgrade(1, 'startup', 'startup');
  if (demandResult.level > state.routedDemand) return upgrade(upgradeMass, 'upgrade', 'classifier');
  // A full account cannot serve the dwell out: leaving it for one that is not full skips that wait, and only that one.
  const skipsDwell = costs.leavesFull(current, proposed, facts.planFull);
  const gates = {
    dwellAllowed: skipsDwell || facts.dwellAllowed,
    downAllowed: skipsDwell ? facts.checkpointed : facts.downAllowed,
  };
  const taxed = { current, from, to, pricingFacts, preference, stronger, stay, move, upgrade, gates, restart };
  const settled = moveAtDemand({ config, state, demandResult, target, advice, facts, now, changeCause }, taxed);
  // A route that falls short adds a way to move up. It never takes one away.
  if (settled.move || !stronger || shortfall === null) return settled;
  const raised = upgrade(upgradeMass, 'upgrade', 'classifier');
  return raised.move && deferShortfall ? stay('upgrade-pending', raised.evidence) : raised;
}

// A turn that starts on an expired cache writes the context again wherever it runs, so waiting for a checkpoint
// protects nothing: a cheaper move that keeps the capability may go, unless the turn before left edits open. An
// automatic cache has no lifetime to be sure of, so it never counts. The warm margin guards a price, not an expiry.
export function restartsCold({ config, facts, now }, current, target) {
  if (facts.midTurn || facts.progress || facts.editsOpen !== false) return false;
  if (typeof current?.capability !== 'number' || target.capability !== current.capability) return false;
  if (!(target.estimate?.maxUsd < current.estimate?.maxUsd)) return false;
  const route = pricedRoute(current.route);
  const cache = { ...costs.cachePolicy(config, routeSpec(config, route).id), warmMarginMs: 0 };
  const state = facts.models[costs.routeCacheKey(config, route, pricedFacts(current.route, facts).effort)];
  return cache.mode === 'explicit' && state?.prefixTokens > 0 && !costs.isWarm(state, now, cache, facts.requests);
}

// The moves at a demand that is not above the accepted one.
function moveAtDemand(
  { config, state, demandResult, target, advice, facts, now, changeCause },
  { current, from, to, pricingFacts, preference, stronger, stay, move, upgrade, gates, restart },
) {
  const p = config.policy;
  const waits = sameTaskOf(config, advice, facts) && !gates.downAllowed && !restart;
  // The switch tax counts against a read of the running cache. An expired one is written again by staying too.
  const cold = restart
    ? costs.inputBounds(config, from, costs.nextContextTokens(pricingFacts), pricingFacts, now)
    : null;
  const switchTax = () => {
    const downTax = costs.downgradeTaxUsd(config, to, from, pricingFacts, now, p.downgradeHorizonTurns);
    const usd = withReturn(config, downTax, to, from, pricingFacts, now);
    return cold ? Math.max(0, usd - (cold.max - cold.min)) : usd;
  };
  if (demandResult.level < state.routedDemand || target.reason === 'episode') {
    const taxUsd = switchTax();
    const threshold = bar(p.downgradeMass, p.downgradeSlope, taxUsd, p.downgradePivotUsd);
    const mass = massAtOrBelow(advice?.probabilities, demandResult.level);
    const evidence = { mass, threshold, taxUsd };
    if (mass < threshold) return stay('downgrade-pending', evidence);
    if (!gates.dwellAllowed) return stay('dwell-held', evidence);
    if (waits) return stay('downgrade-held', evidence);
    return move(target.reason === 'episode' ? 'episode-return' : 'downgrade', 'classifier', evidence);
  }
  // An explicit upgrade has priority over a discretionary change of payment source.
  const explicit = changeCause === 'mode' || changeCause === 'catalog';
  if (explicit && (stronger || (target.capability === null && current.capability !== null)))
    return upgrade(1, 'explicit-up', changeCause);
  // The list price of included capacity can be higher. At unchanged demand, act
  // on a newly available preference only when it is safe to interrupt the task.
  if (preference) {
    if (state.turn <= state.holdUntilTurn) return stay('hold');
    if (!gates.dwellAllowed) return stay('dwell-held');
    if (waits) return stay('downgrade-held');
    if (preference === 'credit-gap' || preference === 'quality-headroom')
      return upgrade(1, preference, changeCause ?? 'classifier');
    return move(preference, changeCause ?? 'classifier');
  }
  if (stronger || (target.capability === null && current.capability !== null)) return stay('no-evidence');
  if (target.estimate.maxUsd < current.estimate.maxUsd) {
    if (state.turn <= state.holdUntilTurn) return stay('hold');
    const taxUsd = switchTax();
    const evidence = { taxUsd };
    if (!gates.dwellAllowed) return stay('dwell-held', evidence);
    if (waits) return stay('downgrade-held', evidence);
    if (taxUsd > 0 && facts.historyMeasured !== false) return stay('economics-pending', evidence);
    return move('cheaper', changeCause ?? 'classifier', evidence);
  }
  return stay('no-evidence');
}

// Shadow retains demand.state only (not proposal route history), from the demand/filter/target helpers. Stateful
// replay/auto consumes accepted same-route demand too, without counting a move. Pins are one-turn overrides;
// the caller restores both pre-pin incumbent and state afterwards. This function never performs a physical move.
export function proposeAutoRoute(input) {
  const state = input.state ?? initialIncumbentState(input);
  const demand = advanceDemand({ ...input, state });
  const pinned = input.pin != null;
  // A pin freezes the vote clock. It cannot borrow recovery privileges from an earlier failure.
  const candidates = assessCandidates({ ...input, state: pinned ? null : demand.state });
  const normal = selectTarget({
    candidates,
    effortInput: { ...input, state },
    demand: demand.level,
    mode: input.mode,
    pinned: pinned && !input.keyword,
    keyword: Boolean(input.keyword),
    recovery: demand.state.escalatedSignature != null && demand.state.turn <= demand.state.holdUntilTurn,
    tuning: input.config.autoTuning,
    planPressure: input.facts.planPressure,
    headroom: demand.headroom,
    escalation: demand.escalated,
  });
  const target = episodePolicy(input.config) ? episodeTarget(input, demand, candidates, normal) : normal;
  if (!pinned && (demand.escalated || demand.headroom)) {
    demand.headroom = target.headroom;
    demand.state = { ...demand.state, headroom: target.headroom };
  }
  const move = pinned
    ? { move: false, route: target.route, reason: 'pinned', evidence: null, estimate: target.estimate, state }
    : decideMove({ ...input, state: demand.state, demandResult: demand, target, candidates });
  return {
    state: move.state,
    demand: move.reason === 'effort-step' ? { ...demand, effortStep: true } : demand,
    candidates,
    target,
    move,
  };
}

// The move live auto would make for this turn if `candidates`' incumbent were its own, as proposeAutoRoute makes it:
// the route it would serve (null: none) and decideMove's reason. Nothing here is route history: decideMove's state is
// dropped. `unavailable`: the incumbent declares no capability and `state` holds no routed demand, so the level live auto
// would compare against is unknown.
export function counterfactualMove({
  config,
  state,
  demandResult,
  target,
  candidates,
  advice = /** @type {{ choice: string, probabilities: Record<string, number> } | null} */ (null),
  facts,
  now,
  startup = false,
  pinned = false,
}) {
  if (pinned) return { route: target.route, reason: 'pinned' };
  const routedDemand = candidates.find((candidate) => candidate.incumbent)?.capability ?? state.routedDemand;
  if (routedDemand === undefined && !startup) return { route: null, reason: 'unavailable' };
  const { route, reason } = decideMove({
    config,
    state: { ...state, routedDemand: routedDemand ?? state.demand },
    demandResult,
    target,
    candidates,
    advice,
    facts,
    now,
    startup,
  });
  if (routedDemand === undefined && reason !== 'startup') return { route: null, reason: 'unavailable' };
  return { route, reason };
}

// The candidates declared capable of `requirement` that a hard constraint excludes, cheapest estimate first.
export function blockedCandidates(candidates, requirement) {
  return candidates
    .filter((candidate) => !candidate.eligible && candidate.capability !== null && candidate.capability >= requirement)
    .sort((a, b) => (a.estimate?.maxUsd ?? 0) - (b.estimate?.maxUsd ?? 0));
}
