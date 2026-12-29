// Stateful main-turn adapter. Table/shadow never enter this path.
import { acceptActivity, acceptPhase, routingActivity } from './activity.mjs';
import {
  advanceDemand,
  assessCandidates,
  blockedCandidates,
  decideMove,
  initialIncumbentState,
  proposeAutoRoute,
  restartsCold,
  selectTarget,
} from './auto-engine.mjs';
import { effortFirst, episodePolicy, sessionPolicy, TIERS } from './config.mjs';
import { profileTag } from './decisions.mjs';
import { heldAsSeen, heldIds } from './failover.mjs';
import { KEYWORDS, keywordEffort, keywordTier } from './keywords.mjs';
import { economicConfig, hasRoutedDecision, isModelAllowed, isSameModel, onOwnModel } from './route.mjs';
import { routeEvidence } from './route-evidence.mjs';
import { takesEffortPerMessage } from './wire-effort.mjs';

// End a one-turn Auto pin before a new main-turn decision.
export function restoreSavedPin(loop) {
  if (!loop.auto?.savedPin) return loop;
  const fallback = loop.auto.fallback;
  let auto = { ...loop.auto, savedPin: null };
  let restored = { ...loop, switchedAt: loop.auto.savedPin.switchedAt, servedRoute: loop.auto.savedPin.servedRoute };
  if (fallback) {
    const { switchedAt, servedRoute, ...external } = fallback;
    restored = { ...restored, switchedAt, servedRoute };
    auto = { ...auto, ...external, fallback: null };
  }
  return { ...restored, auto };
}

const aliasRoute = (config, model, effort) => ({
  model:
    Object.keys(config.models).find(
      (key) => isSameModel(config.models[key].id, model) || isSameModel(model, config.models[key].id),
    ) ?? model,
  effort: effort ?? null,
});
// The capability column new advice selects: the routing activity when its mass clears `activityMass`, else the accepted
// goal; null when activity routing is off or the advice carries no accepted activity. The initial auto state, the
// decision, shadow and the replay all read this one function, so they rank candidates by the same column.
export function adviceActivity(config, advice) {
  const accepted = config.activityRouting === 'on' ? acceptActivity(config, advice) : null;
  if (!accepted) return null;
  const signal = routingActivity(config, advice);
  return signal !== null && signal.mass >= config.policy.activityMass ? signal.choice : accepted;
}

// What new advice sets on an auto state (`activity`, `boundedExecute`); a bounded execute phase only with an accepted
// goal. The live adapter and the replay share it, so a replay takes advice as the hook did.
export function takeAutoAdvice(config, state, advice) {
  const activity = adviceActivity(config, advice);
  if (activity !== null) state.activity = activity;
  state.boundedExecute = activity !== null && acceptPhase(config, advice) === 'execute';
}

// What the turn's tool calls set on an auto state: work that edits or runs is its activity, and an edit ends a bounded
// execute.
export function takeObservedActivity(state, observed) {
  if (['code', 'docs', 'ops'].includes(observed)) state.activity = observed;
  if (['code', 'docs'].includes(observed)) state.boundedExecute = false;
}

// The facts and holds auto decides on: the turn's facts with what the physical loop observed. `config` carries the
// loop's resolved model ids (economicConfig). Shadow reads the same ones for its counterfactual move.
export function liveEvidence(config, loop, { facts, accountHolds, now }) {
  return {
    facts: {
      ...facts,
      ...(sessionPolicy(config) ? { discovery: loop.discovery === true && !loop.suspended } : {}),
      ...(episodePolicy(config) && !loop.suspended ? { episode: loop.episode } : {}),
      ineligible: loop.ineligible.map((model) => loop.resolutions[model] ?? model),
      dwellAllowed: !loop.switchedAt || loop.requests - loop.switchedAt.requests >= config.policy.minDwellRequests,
    },
    // Held now (failover.mjs), named as candidates are priced: a hold under the requested id, a candidate resolved.
    held: heldAsSeen(heldIds(config, loop.held, accountHolds ?? {}, now), loop.resolutions),
  };
}

// An external response owns physical incumbent identity, but never changes demand evidence.
// A substituted response does not report the actual effort; null is unknown, not an inferred preset.
export function externalIncumbent(config, { requestedModel, effort, usage }) {
  const served = usage?.model ?? requestedModel;
  const actualEffort = isSameModel(requestedModel, served) ? (effort ?? null) : null;
  return {
    incumbent: aliasRoute(config, served, actualEffort),
    incumbentId: served,
    incumbentOrigin: 'external-fallback',
  };
}

export function observeAutoFallback(config, loop, response) {
  // The attempted request still counts for dwell, but only a reply can change the incumbent.
  if (!response.usage?.model) return loop;
  const external = externalIncumbent(config, response);
  if (!loop.auto) {
    if (!loop.decision?.effortOverride) return loop;
    return {
      ...loop,
      decision: {
        ...loop.decision,
        beforeEffort: { model: external.incumbentId, effort: external.incumbent.effort },
        beforeEffortExternal: true,
      },
    };
  }
  return {
    ...loop,
    auto: loop.auto.savedPin
      ? { ...loop.auto, fallback: { ...external, switchedAt: loop.switchedAt, servedRoute: loop.servedRoute } }
      : { ...loop.auto, ...external },
  };
}

// A hold restricts the comparison even when a catalog change forces a different model.
// Only an unrestricted decision can settle the pending request.
export function pendingChangeCause(cause, move, demand, state, wireHold) {
  if (wireHold) return cause;
  return !move.move && move.reason !== 'same-route' && demand.level === state.routedDemand ? cause : null;
}

// Availability is operator catalog evidence; cache warmth, failures and the clock are not.
// Fingerprint allowed aliases, not raw allowlist order or routine response-ID resolutions.
export function autoCatalogKey(config, { availableModels, nativeModel, models = config.models }) {
  const allowed = Object.keys(models).filter((alias) => isModelAllowed(models[alias].id, availableModels, nativeModel));
  return JSON.stringify([
    config.models,
    config.policy,
    config.cache,
    config.activityRouting,
    allowed,
    config.autoTuning,
  ]);
}
const level = (n) => Number.isFinite(n) && n >= 0 && n <= 3 && Number.isInteger(n * 2);

const validSwitch = (value) =>
  value === null ||
  (Number.isSafeInteger(value?.requests) &&
    value.requests >= 0 &&
    (Number.isSafeInteger(value.messageCount) || value.messageCount === null) &&
    (value.messageCount === null || value.messageCount >= 0) &&
    (value.cursorDomain === undefined || value.cursorDomain === null || value.cursorDomain === 'normalized') &&
    (value.cursorDomain !== 'normalized' || Number.isSafeInteger(value.historyCursor)));
const validServed = (value) => value === null || typeof value === 'string';
const validPin = (value) =>
  value == null ||
  (TIERS.includes(value.pin) &&
    (value.keyword === undefined || Object.hasOwn(KEYWORDS, value.keyword)) &&
    (value.discount === undefined || value.discount === 0.5) &&
    validSwitch(value.switchedAt) &&
    validServed(value.servedRoute));
const validFallback = (value) =>
  value == null ||
  (typeof value.incumbent?.model === 'string' &&
    typeof value.incumbentId === 'string' &&
    value.incumbentOrigin === 'external-fallback' &&
    validSwitch(value.switchedAt) &&
    validServed(value.servedRoute));

function validAuto(saved, version) {
  const s = saved?.state;
  return (
    saved?.version === version &&
    level(s?.demand) &&
    Number.isInteger(s.demand) &&
    level(s.routedDemand) &&
    Number.isSafeInteger(s.turn) &&
    s.turn >= 0 &&
    Number.isSafeInteger(s.holdUntilTurn) &&
    Array.isArray(s.votes) &&
    s.votes.every((n) => level(n) && Number.isInteger(n)) &&
    typeof saved.incumbent?.model === 'string' &&
    typeof saved.incumbentId === 'string' &&
    validPin(saved.savedPin) &&
    validFallback(saved.fallback)
  );
}

// Classic readers must not restore a candidate's votes after a binary rollback.
export const autoStateVersion = (config) =>
  episodePolicy(config)
    ? 5
    : sessionPolicy(config)
      ? 4
      : effortFirst(config)
        ? config.autoPolicy === 'goal-first'
          ? 3
          : 2
        : 1;

function stateFor(projected, loop, input, mode, catalog) {
  const version = autoStateVersion(projected);
  const valid = validAuto(loop.auto, version);
  if (valid && loop.auto.generation === loop.generation) return { ...loop.auto };
  // Keep the underlying route across a history reset. A native attempt without
  // a routed pair does not establish a new incumbent; only its reply can do so.
  const external = valid && loop.auto.incumbentOrigin === 'external-fallback';
  const restore =
    valid && (external || loop.auto.savedPin || loop.decision?.effortOverride || loop.decision?.route === null);
  const prior = loop.decision?.beforeEffort ?? loop.decision;
  const model = prior?.model ?? input.engineModel ?? input.nativeModel;
  const externalEffortUnknown = Boolean(
    (loop.decision?.beforeEffortExternal && prior?.effort === null) ||
      (external && loop.auto.incumbent.effort === null),
  );
  const incumbent = restore
    ? loop.auto.incumbent
    : aliasRoute(projected, model, externalEffortUnknown ? null : (prior?.effort ?? input.facts.effort));
  // The activity is the decision's capability column: this turn's advice when it sets one, else the retained one;
  // off means none. The replay accepts advice before initializing, so both build the state from the same column.
  const adviceColumn = adviceActivity(projected, input.advice);
  const activity =
    projected.activityRouting === 'on'
      ? (adviceColumn ?? (typeof loop.auto?.activity === 'string' ? loop.auto.activity : null))
      : null;
  return {
    version,
    generation: loop.generation,
    state: {
      ...initialIncumbentState({
        config: projected,
        incumbent,
        facts: externalEffortUnknown ? { ...input.facts, effort: null } : input.facts,
        activity,
      }),
      // A history reset keeps the model holds, so it keeps the models to go back to when they end.
      ...(valid && loop.auto.state.displaced ? { displaced: loop.auto.state.displaced } : {}),
    },
    incumbent,
    incumbentId: restore ? loop.auto.incumbentId : model,
    ...(external || loop.decision?.beforeEffortExternal ? { incumbentOrigin: 'external-fallback' } : {}),
    advice: null,
    boundedExecute: false,
    activity,
    demandResult: null,
    savedPin: restore ? loop.auto.savedPin : null,
    fallback: restore ? loop.auto.fallback : null,
    mode,
    catalog,
  };
}

// Live and replay must re-rank the same way when quota or availability changes inside a turn.
export function continueProposal(args, auto) {
  const { state } = auto;
  const discount = auto.boundedExecute && !state.headroom && state.turn > state.holdUntilTurn ? 0.5 : 0;
  const demand = {
    ...auto.demandResult,
    level: Math.max(0, state.demand - discount),
    state,
    escalated: false,
    headroom: state.headroom,
  };
  const candidates = assessCandidates(args);
  const target = selectTarget({
    candidates,
    effortInput: { ...args, continuation: true },
    demand: demand.level,
    mode: args.mode,
    headroom: state.headroom,
    keyword: Boolean(args.keyword),
    recovery: state.escalatedSignature != null && state.turn <= state.holdUntilTurn,
    tuning: args.config.autoTuning,
    planPressure: args.facts.planPressure,
  });
  const next = state.headroom ? { ...state, headroom: target.headroom } : state;
  const move = decideMove({ ...args, continuation: true, state: next, demandResult: demand, candidates, target });
  return { demand, candidates, target, move, state: move.state };
}

// The tier a keyword turn runs as a pin, and the bounded-execute discount the pin keeps: the demand this turn's advice
// gives, moved by the keyword. Top and bottom take no discount. autoRoute and the Auto replay share it.
export function keywordPin(config, state, { keyword, advice, facts, boundedExecute }) {
  const demand = advanceDemand({ config, state, advice, facts, boundedExecute });
  return {
    pin: keywordTier(keyword, TIERS[demand.raw]),
    pinDiscount: typeof KEYWORDS[keyword].tier === 'number' ? demand.raw - demand.level : 0,
  };
}

// The route a keyword turn sends: the selected one, with the keyword's effort move unless it sends the session's. The
// moved route must be an eligible candidate itself: a hard constraint on it, such as the cash cap on a cold cache,
// keeps the selected route.
export function keywordSent(config, keyword, route, candidates) {
  if (typeof route.effort !== 'string') return route;
  const sent = { ...route, effort: keywordEffort(config, keyword, route.model, route.effort) };
  const moved = candidates.find((c) => c.route.model === sent.model && c.route.effort === sent.effort);
  return moved?.eligible ? sent : route;
}

// On a keyword turn's continuation, the route its first step selected runs while it stays eligible. A fresh selection
// can prefer the route the effort move warmed where effort splits the cache, and the move would then apply again.
export function keepKeywordRoute(proposal, route, { config, wireHold }) {
  if (!route) return;
  // On per-message hosts the held effort already includes the keyword's move, so it only says whether the route can still
  // run. The route stays the selected one: a step without the hold, such as a queued prompt's, moves it once again.
  const held = wireHold && takesEffortPerMessage(config.models[route.model]?.id);
  const effort = held ? wireHold.effort : route.effort;
  const kept = proposal.candidates.find(
    (c) => c.eligible && c.route.model === route.model && c.route.effort === effort,
  );
  if (kept) proposal.move = { ...proposal.move, route: { ...kept.route, effort: route.effort } };
}

// What the decision's row records about the routes it did not take (decisionRow). Kept apart from `auto`, whose changes
// make a continuation row. A route that cannot take its effort is left out of `blocked`, whatever else refused it: it
// could not be sent anyway, and a held effort would fill the list with such routes.
function refusalsOf(config, candidates, requirement) {
  const catalog = candidates.filter((candidate) => candidate.selectable);
  const rated = catalog.filter((candidate) => candidate.capability !== null).length;
  const refused = catalog.filter((candidate) => !candidate.reasons.includes('effort-unsupported'));
  return {
    incumbentCap: candidates.find((candidate) => candidate.incumbent)?.capability,
    blocked: blockedCandidates(refused, requirement).map(({ route, reasons }) => ({
      route: `${route.model}@${route.effort ?? 'session'}`,
      reasons,
    })),
    routes: [rated, catalog.length - rated, catalog.filter((candidate) => !candidate.eligible).length],
    profile: profileTag(config),
  };
}

// `pin` is a person's pin; a keyword turn runs as a pin to the keyword's tier but keeps its activity and the mode. A
// keyword turn's route is the one selected, and only the effort sent moves (keywordSent).
function decisionFor(config, auto, input, proposal, pin, keyword) {
  const { demand, target, move } = proposal;
  const route = move.route;
  const model = route ? (config.models[route.model]?.id ?? route.model) : (input.engineModel ?? input.nativeModel);
  // Candidate effort is already native: do not clamp numeric effort or invent a declaration for null.
  const selected = route ? route.effort : (input.facts.effort ?? null);
  const { candidates } = proposal;
  const effort = keyword && route ? keywordSent(config, keyword, route, candidates).effort : selected;
  const historyShortfall =
    (pin || keyword) &&
    target.outcome !== 'meets-demand' &&
    candidates.some(
      (candidate) =>
        candidate.reasons.length === 1 &&
        candidate.reasons[0] === 'history-incompatible' &&
        candidate.capability !== null &&
        candidate.capability >= target.requirement,
    );
  const reason = historyShortfall ? 'history-incompatible' : route ? (keyword ?? move.reason) : 'no-route-native';
  return {
    tier: TIERS[demand.raw ?? auto.state.demand],
    route,
    model,
    effort,
    reason,
    pinned: Boolean(pin),
    requestedPin: pin ?? null,
    escalated: !pin && (demand.escalated || (move.move && ['escalation', 'escalation-unknown'].includes(move.reason))),
    activity: pin ? null : auto.activity,
    goal: pin ? null : acceptActivity(config, auto.advice),
    taskPhase: pin ? null : acceptPhase(config, auto.advice),
    ...(keyword ? { keyword } : {}),
    comparison: null,
    estimate: null,
    refusals: refusalsOf(config, candidates, target.requirement),
    auto: {
      ...(effortFirst(config) ? { policy: config.autoPolicy } : {}),
      demand: demand.level,
      reason: demand.reason,
      headroom: target.headroom,
      targetReason: target.reason,
      // The accounts the one-time notice of a move onto credits names.
      ...(target.spared ? { planPressure: target.spared } : {}),
      requirement: target.requirement,
      outcome: target.outcome,
      route: target.route ? `${target.route.model}@${target.route.effort ?? 'session'}` : null,
      capability: target.capability,
      minUsd: target.estimate?.minUsd,
      maxUsd: target.estimate?.maxUsd,
      move: reason,
    },
  };
}

// Only versioned state is authoritative; resets never restore old demand votes or pending moves.
// Cache and resolution observations belong to the shared physical loop, not the engine state.
export function autoRoute(
  config,
  previous,
  input,
  { continuation = false, observed = /** @type {string | null} */ (null) } = {},
) {
  const { facts, now, nativeModel, availableModels, contextKnown } = input;
  const mode = config.routingMode?.mode ?? config.mode ?? 'balanced';
  const projected = economicConfig(config, previous);
  const catalog = autoCatalogKey(config, { availableModels, nativeModel, models: projected.models });
  const auto = stateFor(projected, previous, input, mode, catalog);
  let loop = previous;
  if (!continuation && loop.turnId !== facts.turnKey && auto.savedPin) {
    loop = restoreSavedPin({ ...loop, auto });
    Object.assign(auto, loop.auto);
  }
  // An alias edit must not silently replace the incumbent with the alias's newly assigned model.
  const id = projected.models[auto.incumbent.model]?.id;
  if (!isSameModel(id, auto.incumbentId) && !isSameModel(auto.incumbentId, id))
    auto.incumbent = aliasRoute(projected, auto.incumbentId, auto.incumbent.effort);
  const changeCause = mode !== auto.mode ? 'mode' : catalog !== auto.catalog ? 'catalog' : (auto.changeCause ?? null);
  // A keyword turn runs as a pin to the tier the keyword moves this turn's demand to; its steps keep it.
  const keyword = continuation ? (auto.savedPin?.keyword ?? null) : input.pin ? null : (input.keyword ?? null);
  let pin = continuation ? (auto.savedPin?.pin ?? null) : input.pin;
  if (!pin && !continuation) {
    auto.advice = input.advice;
    takeAutoAdvice(config, auto, input.advice);
  }
  // A keyword moves the demand this turn's advice gives, the bounded-execute discount included; top and bottom exempt.
  let pinDiscount = continuation ? (auto.savedPin?.discount ?? 0) : 0;
  if (keyword && !continuation) {
    const { boundedExecute, state } = auto;
    ({ pin, pinDiscount } = keywordPin(projected, state, { keyword, advice: input.advice, facts, boundedExecute }));
  }
  if (!pin && config.activityRouting === 'on') takeObservedActivity(auto, observed);
  const live = liveEvidence(projected, loop, input);
  const args = {
    config: projected,
    facts: {
      ...live.facts,
      ...(auto.incumbentOrigin === 'external-fallback' && auto.incumbent.effort === null ? { effort: null } : {}),
    },
    held: live.held,
    wireHold: input.wireHold ?? null,
    now,
    nativeModel,
    availableModels,
    contextKnown,
    activity: config.activityRouting === 'on' ? (auto.activity ?? null) : null,
    incumbent:
      continuation && pin
        ? keyword && loop.decision.route
          ? loop.decision.route
          : aliasRoute(projected, loop.decision.model, loop.decision.effort)
        : auto.incumbent,
    state: auto.state,
    advice: auto.advice,
    mode,
    changeCause,
    startup: !hasRoutedDecision(previous),
    pin,
    keyword,
    pinDiscount,
    boundedExecute: auto.boundedExecute,
    incumbentOrigin: !continuation && !facts.midTurn ? auto.incumbentOrigin : null,
  };
  if (changeCause || args.incumbentOrigin) args.facts.discovery = false;
  const proposal = !continuation || pin ? proposeAutoRoute(args) : continueProposal(args, auto);
  if (continuation && keyword) keepKeywordRoute(proposal, loop.decision.route, args);
  const running = proposal.candidates.find((candidate) => candidate.incumbent);
  const expired = restartsCold(args, running, proposal.target);
  input.onEvidence?.(routeEvidence(proposal.candidates, proposal.target, args.facts, expired));
  const { demand, move } = proposal;
  if (pin)
    auto.savedPin ??= {
      pin,
      ...(keyword ? { keyword } : {}),
      ...(pinDiscount ? { discount: pinDiscount } : {}),
      switchedAt: loop.switchedAt,
      servedRoute: loop.servedRoute,
    };
  else {
    auto.state = proposal.state;
    auto.demandResult = demand;
    if (['reentry', 'same-route'].includes(move.reason) && args.incumbentOrigin) auto.incumbentOrigin = null;
    if (move.route) {
      auto.incumbent = move.route;
      auto.incumbentId = projected.models[move.route.model]?.id ?? move.route.model;
    }
    auto.mode = mode;
    auto.catalog = catalog;
    auto.changeCause = pendingChangeCause(changeCause, move, demand, auto.state, args.wireHold);
  }
  const chosen = {
    ...loop,
    ...(loop.discovery && !continuation && !facts.midTurn ? { discovery: false } : {}),
    ...(loop.episode && (changeCause || pin || args.incumbentOrigin) ? { episode: null } : {}),
    hasRoutedDecision: true,
    auto,
    turnId: facts.turnKey,
    suspended: false,
    route: auto.incumbent,
    lastRoute: pin ? loop.lastRoute : TIERS[auto.state.demand],
    lastActivity: pin ? loop.lastActivity : auto.activity,
    reviewedAt: continuation ? loop.reviewedAt : loop.requests,
    decision: decisionFor(config, auto, input, proposal, keyword ? null : pin, keyword),
  };
  return input.ownModel ? onOwnModel(projected, previous, chosen, input) : chosen;
}
