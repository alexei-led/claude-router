// Offline only: all inputs are frozen, text-free recorder projections.
import { initialIncumbentState, proposeAutoRoute } from './auto-engine.mjs';
import {
  autoCatalogKey,
  continueProposal,
  externalIncumbent,
  keepKeywordRoute,
  keywordPin,
  keywordSent,
  pendingChangeCause,
  takeAutoAdvice,
  takeObservedActivity,
} from './auto-route.mjs';
import { readLearned } from './cache-model.mjs';
import { EFFORT_POLICIES, episodePolicy, SESSION_POLICIES, sessionPolicy, TIERS } from './config.mjs';
import * as costs from './cost.mjs';
import { effortRoute } from './effort-route.mjs';
import { observedActivityBoundary } from './facts.mjs';
import { heldAsSeen } from './failover.mjs';
import { CLASSIFIER_OUTAGE } from './policy.mjs';
import {
  completedFromTrace,
  countTurns,
  eventsOf,
  mergeTraceExport,
  observedFromTrace,
  traceDecision,
  traceProblems,
  validProgressBounds,
} from './replay-trace.mjs';
import {
  autoModelAllowed,
  chooseRoute,
  continueRoute,
  economicConfig,
  HISTORY_SHRINK,
  hasRoutedDecision,
  invalidateChangedRouteCheckpoint,
  isNativeFallback,
  isSameModel,
  observedMove,
  observeResponse,
  ownRoute,
  prepareLoop,
  resetHistory,
} from './route.mjs';
import { sessionRefuses } from './session-policy.mjs';
import { holdWireEffort, holdWirePair, observedNativePair, takesEffortPerMessage, wireHoldOf } from './wire-effort.mjs';

const samePair = (a, b) => a?.model === b?.model && (a?.effort ?? null) === (b?.effort ?? null);
const fail = (message) => {
  throw new Error(`Invalid replay input: ${message}`);
};

// Validate before projecting: malformed data must not quietly turn into a successful scenario.
export function mergeExports(exports) {
  const files = [...exports];
  // A reset in the last file must stop recovery before the earlier files are merged.
  let latestReset = Number.NEGATIVE_INFINITY;
  for (const value of files) {
    if (value?.resetAt === undefined) continue;
    if (!Number.isFinite(value.resetAt)) fail('invalid trace export reset time');
    latestReset = Math.max(latestReset, value.resetAt);
  }
  /** @type {{ version: number, sessions: object, resetAt?: number } | null} */
  let merged = null;
  for (const value of files) {
    if (value?.version !== 1 || !value.sessions || Array.isArray(value.sessions) || typeof value.sessions !== 'object')
      fail('expected version 1 sessions object');
    for (const record of Object.values(value.sessions)) {
      const events = eventsOf(record);
      if (!Array.isArray(events)) fail('expected events array');
      for (const event of events) {
        if (!Number.isFinite(event.at)) fail('event timestamp required');
        if (event.type === 'request') {
          if (
            !Array.isArray(event.operations) ||
            !['auto', 'manual'].includes(event.mode) ||
            typeof event.model !== 'string' ||
            !Number.isSafeInteger(event.messageCount)
          )
            fail('invalid request');
          for (const op of event.operations) {
            if (!Number.isFinite(op.at) || !['choose', 'observed', 'continue'].includes(op.kind))
              fail('operation timestamp/kind required');
          }
        }
        if (
          event.type === 'response' &&
          event.usage &&
          Object.values(event.usage).some((n) => !Number.isFinite(n) || n < 0)
        )
          fail('invalid token counter');
      }
    }
    try {
      merged = mergeTraceExport(merged, Object.entries(value.sessions), latestReset);
    } catch {
      fail('invalid trace export or record');
    }
  }
  return merged ?? { version: 1, sessions: {} };
}

function factsFor(config, loop, op, turn) {
  const input = {
    ...(op.facts ?? { effort: op.effort, contextTokens: op.contextTokens, hasImages: op.hasImages }),
    progress: op.progress === true || op.facts?.progress === true,
  };
  const since = loop.switchedAt ?? { requests: 0, historyCursor: null, cursorDomain: null };
  const dwellAllowed = !loop.switchedAt || loop.requests - since.requests >= config.policy.minDwellRequests;
  const checkpointed =
    !input.progress &&
    Number.isSafeInteger(since.historyCursor) &&
    since.cursorDomain === 'normalized' &&
    completedFromTrace(
      op.taskProgress,
      since.historyCursor,
      config.activityRouting === 'on' ? loop.lastActivity : null,
    );
  return {
    ...input,
    turnKey: turn,
    planPressure: op.planPressure ?? false,
    planFull: op.planFull ?? false,
    lastRoute: loop.lastRoute,
    models: loop.models,
    requests: loop.requests,
    lastRequest: loop.lastRequest,
    historyMeasured: loop.historyMeasured,
    ineligible: loop.ineligible,
    dwellAllowed,
    ...(episodePolicy(config)
      ? {
          verified:
            since.cursorDomain === 'normalized' && completedFromTrace(op.taskProgress, since.historyCursor, null),
        }
      : {}),
    checkpointed,
    downAllowed: checkpointed && loop.requests - since.requests >= config.policy.minDwellRequests,
  };
}

function resetAt(loop, event, events, index) {
  if (event.cause === 'history' || event.cause === 'rewind') {
    const request = events.slice(index + 1).find((e) => e.type === 'request');
    return request ? prepareLoop(loop, request.messageCount) : resetHistory(loop);
  }
  return resetHistory(loop);
}

const physical = (config, route, effort) =>
  route && {
    model: config.models[route.model]?.id ?? route.model,
    effort:
      typeof route.effort === 'number'
        ? route.effort
        : config.models[route.model]
          ? costs.routeEffort(config, route, effort)
          : (route.effort ?? effort ?? null),
  };
const aliasRoute = (config, pair) => ({
  model: Object.keys(config.models).find((k) => isSameModel(config.models[k].id, pair.model)) ?? pair.model,
  effort: pair.effort ?? null,
});

function replayTableOperation(config, loop, event, op, input) {
  return holdWireEffort(replayRoute(config, loop, event, op, input), op.wireHold);
}

function replayRoute(config, loop, event, op, input) {
  if (op.effortOverride && op.kind !== 'observed') {
    const fresh = loop.turnId !== event.turn;
    const overridden = effortRoute(config, loop, {
      ...input,
      engineModel: event.engineModel,
    });
    return fresh ? { ...overridden, engineModel: event.engineModel } : overridden;
  }
  if (op.kind === 'choose') {
    const fresh = loop.turnId !== event.turn;
    const chosen = chooseRoute(config, loop, input);
    if (fresh) chosen.engineModel = event.engineModel;
    return chosen;
  }
  return op.kind === 'observed' ? observedMove(config, loop, input) : continueRoute(config, loop, input);
}

export function replayTable(record) {
  let { config, configured } = record.events[0];
  let loop = structuredClone(record.events[0].loop);
  loop.turnId = null;
  const requests = new Map();
  const rows = [];
  const mismatches = [];
  const mismatch = (seq, field) => mismatches.push({ seq, field });
  for (const [index, event] of record.events.entries()) {
    if (event.type === 'config') ({ config, configured } = event);
    if (event.type === 'reset') loop = resetAt(loop, event, record.events, index);
    if (event.type === 'request') {
      loop = prepareLoop(loop, event.messageCount);
      const fallback =
        event.mode !== 'manual' && loop.turnId === event.turn && isNativeFallback(loop, event.engineModel);
      if (event.mode === 'manual' || fallback) {
        if (event.operations.length) mismatch(event.seq, 'unexpected-operations');
      } else {
        for (const op of event.operations) {
          if (op.replacedHistory) loop = resetHistory(loop);
          loop.historyCursor =
            op.cursorUsed && op.taskProgress?.cursorDomain === 'normalized' ? op.taskProgress.cursor : null;
          // A trace cannot rebuild holds from the loop: the ids recorded with the operation are the holds in force.
          const input = { ...op, configured, now: op.at, facts: factsFor(config, loop, op, event.turn) };
          loop = replayTableOperation(config, loop, event, op, input);
          if (JSON.stringify(traceDecision(loop.decision)) !== JSON.stringify(op.expected))
            mismatch(event.seq, op.kind);
        }
        loop = invalidateChangedRouteCheckpoint(loop);
      }
      // A turn handed to the session's model went out as Claude Code built it.
      const refusedEffort = loop.decision?.reason === 'effort-unavailable';
      const native =
        event.mode === 'manual' || fallback || loop.decision?.reason === CLASSIFIER_OUTAGE || refusedEffort;
      const pair = native ? { model: event.engineModel, effort: event.engineEffort } : loop.decision;
      if (!samePair(pair, event)) mismatch(event.seq, 'request');
      const row = {
        seq: event.seq,
        turn: event.turn,
        generation: loop.generation,
        at: event.at,
        pair: { model: pair?.model, effort: pair?.effort ?? null },
        mode: config.routingMode?.mode ?? config.mode ?? 'balanced',
        manual: event.mode === 'manual',
        external: loop.decision?.reason === CLASSIFIER_OUTAGE || refusedEffort,
        fallback,
        effortOverride: event.operations.some((op) => Boolean(op.effortOverride)),
        pinned: Boolean(loop.decision?.pinned) && event.mode !== 'manual',
        activity: loop.decision?.activity ?? null,
        config,
      };
      rows.push(row);
      requests.set(event.seq, row);
    }
    if (event.type === 'response') {
      const request = requests.get(event.requestSeq);
      if (!request || !samePair({ model: event.requestedModel, effort: event.effort }, request.pair))
        mismatch(event.seq, 'response-request');
      // No reply came, so the live loop observed none.
      if (event.unanswered) continue;
      loop = observeResponse(config, loop, {
        usage: event.usage && { ...event.usage, model: event.servedModel },
        requestedModel: event.requestedModel,
        effort: event.effort,
        stopReason: event.stopReason,
        now: event.at,
        ttl: event.ttl,
      });
      if (!request?.manual && !request?.fallback && event.stopReason === null) loop.suspended = true;
      if (request?.manual && !loop.decision) loop.route = ownRoute(config, event.requestedModel);
    }
  }
  return { rows, mismatches };
}

// Cost and cache on a frozen transcript: total prompt and output lengths are observed; hit tokens are NOT copied.
function simulatedReply(config, loop, pair, event) {
  const usage = event.usage;
  const counts = ['input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens', 'output_tokens'];
  if (!usage || !counts.every((k) => Number.isFinite(usage[k]) && usage[k] >= 0)) return { range: null, usage: null };
  const tokens = usage.input_tokens + usage.cache_read_input_tokens + usage.cache_creation_input_tokens;
  const route = aliasRoute(config, pair);
  const model = config.models[route.model];
  if (!model || !Number.isFinite(model.input) || !Number.isFinite(model.cacheRead) || !Number.isFinite(model.output))
    return { range: null, usage: null };
  // A shortened transcript invalidates the replay's own warmth, independently of the table cache.
  const models = loop.lastRequest && tokens < loop.lastRequest.tokens * HISTORY_SHRINK ? {} : loop.models;
  const pricedRoute = typeof route.effort === 'number' ? { ...route, effort: null } : route;
  const bounds = costs.inputBounds(
    config,
    pricedRoute,
    tokens,
    { models, effort: pair.effort, requests: loop.requests },
    event.at,
  );
  const rates = costs.ratesAt(model, tokens, event.at);
  if (rates.output === undefined) return { range: null, usage: null };
  const output = (usage.output_tokens * rates.output) / 1e6;
  const key = costs.cacheKey(config, pair.model, pair.effort);
  const cache = costs.cachePolicy(config, model.id);
  const prefix =
    cache.mode === 'explicit' && costs.isWarm(models[key], event.at, cache, loop.requests)
      ? Math.min(models[key].prefixTokens, tokens)
      : 0;
  // Explicit caches build a full-prefix scenario; automatic caches retain uncertainty in pricing.
  return {
    range: { minUsd: bounds.min + output, maxUsd: bounds.max + output },
    usage: {
      model: pair.model,
      input_tokens: cache.mode === 'disabled' ? tokens : 0,
      cache_read_input_tokens: prefix,
      cache_creation_input_tokens: cache.mode === 'disabled' ? 0 : tokens - prefix,
      output_tokens: usage.output_tokens,
    },
  };
}

function acceptAutoAdvice(replay, event, op) {
  const { config } = replay;
  replay.advice = op.advice;
  takeAutoAdvice(config, replay, op.advice);
  const prompt =
    Number.isSafeInteger(op.taskProgress?.prompt) && op.taskProgress.prompt >= 0 ? op.taskProgress.prompt : null;
  const reviewed = op.taskProgress?.cursorDomain === 'normalized' ? event.observedFrom : null;
  replay.observedFrom =
    observedActivityBoundary(
      prompt,
      op.facts?.midTurn && Number.isSafeInteger(reviewed) && reviewed >= 0 ? reviewed : null,
    ) ?? -1;
}

// A turn's first step: a pin or a keyword runs as a temporary pin, as live Auto runs it (autoRoute); any other turn moves
// the incumbent and the demand state.
function autoChoose(replay, op, input) {
  const { loop } = replay;
  // A keyword turn runs as live Auto runs it (autoRoute): a pin to the keyword's tier that keeps the mode.
  const keyed =
    !op.pin && op.keyword
      ? keywordPin(input.config, replay.state, {
          keyword: op.keyword,
          advice: op.advice,
          facts: input.facts,
          boundedExecute: replay.boundedExecute,
        })
      : null;
  const pin = op.pin ?? keyed?.pin ?? null;
  const proposal = proposeAutoRoute({
    ...input,
    startup: !hasRoutedDecision(loop),
    advice: op.advice,
    pin,
    ...(keyed ? { keyword: op.keyword, pinDiscount: keyed.pinDiscount } : {}),
    boundedExecute: replay.boundedExecute,
  });
  if (sessionPolicy(input.config)) {
    if (!input.facts.midTurn) replay.loop.discovery = false;
    replay.discoveryFit = proposal.target.reason === 'session';
    if (sessionRefuses(input.config, input.mode, { pinned: !!pin, auto: proposal.target }))
      replay.unsupported = 'mode-excluded';
  }
  const route = proposal.move.route;
  replay.reason = keyed && route ? op.keyword : proposal.move.reason;
  const sent = keyed && route ? keywordSent(input.config, op.keyword, route, proposal.candidates) : route;
  if (pin) {
    replay.savedPin ??= {
      incumbent: replay.incumbent,
      pin,
      ...(keyed ? { keyword: op.keyword, discount: keyed.pinDiscount, route } : {}),
      switchedAt: replay.loop.switchedAt,
      servedRoute: replay.loop.servedRoute,
    };
  } else {
    replay.demandResult = proposal.demand;
    replay.lastMove = proposal.move;
    replay.state = proposal.state;
    if (['reentry', 'same-route'].includes(proposal.move.reason) && input.incumbentOrigin)
      replay.incumbentOrigin = null;
    replay.incumbent = route ?? replay.incumbent;
  }
  return sent;
}

// A continuation of a pinned or keyword turn: the pin again, from the route the turn selected.
function autoPinnedStep(replay, input) {
  const { config, loop } = replay;
  const { keyword, discount = 0 } = replay.savedPin;
  const selected = keyword ? replay.savedPin.route : null;
  const proposal = proposeAutoRoute({
    ...input,
    incumbent: selected ?? aliasRoute(config, loop.decision),
    pin: replay.savedPin.pin,
    ...(keyword ? { keyword, pinDiscount: discount } : {}),
  });
  if (keyword) keepKeywordRoute(proposal, selected, input);
  if (sessionRefuses(config, input.mode, { pinned: true, auto: proposal.target })) replay.unsupported = 'mode-excluded';
  const route = proposal.move.route;
  if (keyword) replay.savedPin.route = route;
  replay.reason = keyword && route ? keyword : proposal.move.reason;
  return keyword && route ? keywordSent(config, keyword, route, proposal.candidates) : route;
}

const autoEffortConfig = (config, mode) => ({
  ...config,
  routingEngine: 'auto',
  routingMode: { ...config.routingMode, mode },
});

function candidateHold(replay, event, side) {
  return wireHoldOf(
    { effortPerMessage: side.effortPerMessage },
    {
      index: event.index,
      turnId: event.turn,
      queued: event.queued,
      first: replay.first && replay.first.turn === event.turn ? { turnId: event.turn, ...replay.first.pair } : null,
    },
  );
}

function replayEffortOverride(replay, event, op, mode, side) {
  const { config, loop } = replay;
  if (side && event.index > 0) {
    const hold = candidateHold(replay, event, side);
    const binding = op.effortOverride;
    const bound = { model: binding.id, effort: binding.effort };
    if (
      loop.turnId !== event.turn ||
      !loop.decision?.effortOverride ||
      (loop.decision.reason !== 'effort-unavailable' && !samePair(bound, holdWirePair(bound, hold)))
    ) {
      replay.unsupported = 'effort-continuation-ambiguous';
      return null;
    }
  }
  const facts = factsFor(config, loop, op, event.turn);
  if (side) facts.learned = side.learned;
  const applied = effortRoute(autoEffortConfig(config, mode), loop, {
    ...op,
    facts,
    now: op.at,
    engineModel: event.engineModel,
  });
  replay.loop = applied;
  if (sessionPolicy(config)) replay.loop.discovery = false;
  if (!replay.state && replay.incumbentOrigin !== 'external-fallback' && applied.decision.beforeEffort)
    replay.incumbent = aliasRoute(config, applied.decision.beforeEffort);
  if (sessionRefuses(config, mode, applied.decision)) replay.unsupported = 'mode-excluded';
  replay.reason = applied.decision.reason;
  return applied.decision.reason === 'effort-unavailable'
    ? { model: event.engineModel, effort: event.engineEffort ?? null }
    : physical(config, applied.decision.route, facts.effort);
}

function replayContinuation(replay, input) {
  const { move, demand } = continueProposal(input, replay);
  replay.state = move.state;
  replay.lastMove = move;
  replay.incumbent = move.route ?? replay.incumbent;
  replay.reason = move.reason;
  replay.demandResult = demand;
  return move.route;
}

function autoOperation(replay, event, op, mode, side) {
  const { config, loop } = replay;
  loop.historyCursor = op.taskProgress?.cursorDomain === 'normalized' ? op.taskProgress.cursor : null;
  if (op.kind === 'observed') return null;
  if (op.effortOverride) return replayEffortOverride(replay, event, op, mode, side);
  // A reset re-initializes live auto's state on this operation's config; with the mode off that state carries no
  // activity. Ordinary off turns keep the stored column for a later re-enable without accepted advice, as live does.
  if (replay.resetPending) {
    replay.resetPending = false;
    if (config.activityRouting !== 'on') replay.activity = null;
  }
  // Completion is evidence about the running route, before this step's observations change its activity.
  const lastActivity = replay.activity;
  if (op.kind === 'continue' && !replay.savedPin && config.activityRouting === 'on') {
    const prompt =
      Number.isSafeInteger(op.taskProgress?.prompt) && op.taskProgress.prompt >= 0 ? op.taskProgress.prompt : null;
    const reviewCursor = replay.observedFrom >= 0 ? replay.observedFrom + 1 : null;
    const boundary = observedActivityBoundary(prompt, reviewCursor);
    if (boundary !== null) takeObservedActivity(replay, observedFromTrace(op.taskProgress, boundary));
  }
  if (op.kind === 'choose' && !op.pin) acceptAutoAdvice(replay, event, op);
  const facts = factsFor(config, { ...loop, lastActivity }, op, event.turn);
  if (op.kind !== 'choose') facts.midTurn = true;
  if (op.kind === 'continue') facts.hasImages = op.actualHasImages;
  if (side) facts.learned = side.learned;
  const projected = economicConfig(config, loop);
  // With activity routing off there is no capability column, even one a turn in `on` left behind; live auto gates it.
  const activity = config.activityRouting === 'on' ? (replay.activity ?? null) : null;
  // The next turn's facts read the column this decision used, as the live loop's `lastActivity` does.
  replay.loop.lastActivity = activity;
  if (!replay.state) replay.activeMode = mode;
  replay.state ??= initialIncumbentState({
    config: projected,
    incumbent: replay.incumbent,
    facts,
    activity,
  });
  const catalog = autoCatalogKey(config, {
    models: projected.models,
    availableModels: op.availableModels,
    nativeModel: op.nativeModel,
  });
  const changeCause =
    mode !== replay.activeMode
      ? 'mode'
      : replay.catalog !== undefined && replay.catalog !== catalog
        ? 'catalog'
        : (replay.changeCause ?? null);
  const input = {
    config: projected,
    state: replay.state,
    incumbent: replay.incumbent,
    advice: replay.advice,
    facts: {
      ...facts,
      ...(replay.incumbentOrigin === 'external-fallback' && replay.incumbent.effort === null ? { effort: null } : {}),
    },
    now: op.at,
    mode,
    contextKnown: op.contextKnown,
    availableModels: op.availableModels,
    nativeModel: op.nativeModel,
    // The held ids the live proposal saw, as the trace recorded them, named the way replay prices candidates.
    held: heldAsSeen(op.held ?? [], replay.loop.resolutions),
    activity,
    changeCause,
    ...(side ? { wireHold: candidateHold(replay, event, side) } : {}),
    incumbentOrigin: op.kind === 'choose' && !op.facts?.midTurn ? replay.incumbentOrigin : null,
  };
  if (sessionPolicy(config)) input.facts.discovery = loop.discovery === true && !changeCause && !input.incumbentOrigin;
  if (episodePolicy(config)) {
    if (changeCause || input.incumbentOrigin || loop.suspended) loop.episode = null;
    input.facts.episode = loop.episode;
  }
  let route;
  if (op.kind === 'choose') route = autoChoose(replay, op, input);
  else if (replay.savedPin) route = autoPinnedStep(replay, input);
  else route = replayContinuation(replay, input);
  if (!replay.savedPin) {
    replay.catalog = catalog;
    replay.activeMode = mode;
    replay.changeCause = pendingChangeCause(
      changeCause,
      replay.lastMove,
      replay.demandResult,
      replay.state,
      input.wireHold,
    );
  }
  // Whether the session's model could take an outage turn was settled live (onOwnModel): the recorded decision says.
  if (
    op.expected?.reason === CLASSIFIER_OUTAGE &&
    autoModelAllowed(projected, event.engineModel, mode, false, event.engineEffort)
  ) {
    replay.ownTurn = event.turn;
    replay.reason = CLASSIFIER_OUTAGE;
    return { model: event.engineModel, effort: event.engineEffort ?? null };
  }
  if (!route) {
    replay.reason = 'no-route-native';
    return { model: event.engineModel, effort: event.engineEffort ?? null };
  }
  // An assessed null (for example, after a substitution) is not permission to inherit the session effort.
  return holdWirePair(physical(config, route, null), side ? input.wireHold : autoHold(replay, event, op));
}

// The effort an Auto replay's tool step keeps is the one its own first request of the turn sent, not the recorded
// Table's: the trace says only that the live step had to keep one.
function autoHold(replay, event, op) {
  const first = replay.first && replay.first.turn === event.turn ? replay.first.pair : null;
  return op.wireHold && first && takesEffortPerMessage(first.model) ? { effort: first.effort } : null;
}

function invalidateSavedPinCursor(replay) {
  if (replay.savedPin?.switchedAt) {
    replay.savedPin.switchedAt = { ...replay.savedPin.switchedAt, historyCursor: null, cursorDomain: null };
  }
}

function autoRequest(replay, event, table) {
  const generation = replay.loop.generation;
  replay.loop = { ...prepareLoop(replay.loop, event.messageCount), historyCursor: null };
  if (replay.loop.generation === generation && event.operations.some((op) => op.replacedHistory))
    replay.loop = resetHistory(replay.loop);
  if (replay.loop.generation !== generation) {
    invalidateSavedPinCursor(replay);
    replay.observedFrom = -1;
    replay.state = null;
    replay.demandResult = null;
    replay.changeCause = null;
    replay.catalog = undefined;
  }
  replay.incumbent ??=
    replay.loop.route ?? aliasRoute(replay.config, { model: event.engineModel, effort: event.engineEffort });
  if (event.turn !== replay.lastTurn && replay.savedPin) {
    replay.incumbent = replay.savedPin.incumbent;
    if (!replay.pendingFallback) {
      replay.loop.switchedAt = replay.savedPin.switchedAt;
      replay.loop.servedRoute = replay.savedPin.servedRoute;
    }
    replay.savedPin = null;
  }
  const continuedFallback = event.turn === replay.lastTurn && replay.loop.suspended;
  if (event.turn !== replay.lastTurn) replay.loop.suspended = false;
  if (!replay.savedPin && replay.pendingFallback) {
    Object.assign(replay, replay.pendingFallback);
    replay.pendingFallback = null;
  }
  replay.lastTurn = event.turn;
  replay.discoveryFit = false;
  let pair;
  if (replay.side && !event.operations.length && !table.manual && !continuedFallback && replay.ownTurn !== event.turn)
    return { ...table, pair: null, reason: 'continuation-evidence-missing' };
  if (table.manual || table.fallback || continuedFallback) {
    pair = { model: event.engineModel, effort: event.engineEffort };
    replay.reason = table.manual ? 'manual' : 'native-fallback';
    if (table.manual) {
      if (replay.side) disableReplay(replay, false);
      else replay.incumbent = aliasRoute(replay.config, pair);
    }
  } else {
    for (const [index, op] of event.operations.entries()) {
      pair = autoOperation(replay, event, op, table.mode, replay.side?.[event.seq]?.[index]) ?? pair;
      if (replay.unsupported) return { ...table, pair: null, reason: replay.unsupported };
      if (op.kind !== 'observed') replay.loop.hasRoutedDecision = true;
    }
    // A later step of an outage turn records no operation.
    if (replay.ownTurn === event.turn) pair = { model: event.engineModel, effort: event.engineEffort };
    pair ??= replay.savedPin ? replay.loop.decision : physical(replay.config, replay.incumbent, event.engineEffort);
  }
  const native = ['native-fallback', 'no-route-native', 'effort-unavailable', CLASSIFIER_OUTAGE].includes(
    replay.reason,
  );
  if (!table.manual && !autoModelAllowed(replay.config, pair.model, table.mode, !native, pair.effort))
    return { ...table, pair: null, reason: 'mode-excluded' };
  // Outage continuations can have no operation. They retain the first request's frozen host settings.
  const host = replay.side?.[event.seq]?.[0];
  // A queued prompt carries input: its pair is what the turn's later tool steps keep.
  if (replay.first?.turn !== event.turn) replay.first = { turn: event.turn, pair, host };
  else if (event.queued) replay.first = { turn: event.turn, pair, host: host ?? replay.first.host };
  if (replay.side && native && event.index > 0) {
    const support = host ?? replay.first.host;
    if (!support) return { ...table, pair: null, reason: 'missing-host-evidence' };
    pair = observedNativePair(replay.config, pair, candidateHold(replay, event, support));
  }
  const effortOverrideTurn = event.operations.some((op) => Boolean(op.effortOverride));
  if (!effortOverrideTurn && !(replay.side && table.manual))
    replay.loop.decision = { model: pair.model, effort: pair.effort, pinned: Boolean(replay.savedPin) };
  if (event.operations.length) replay.loop = invalidateChangedRouteCheckpoint(replay.loop);
  return {
    ...table,
    pair,
    ...(replay.discoveryFit ? { discoveryFit: true } : {}),
    ...(episodePolicy(replay.config) ? { first: event.index === 0, choice: replay.advice?.choice } : {}),
    fallback: table.fallback || continuedFallback,
    pinned: (Boolean(replay.savedPin) || effortOverrideTurn) && !table.manual,
    activity: replay.loop.lastActivity ?? null,
    demand: replay.savedPin
      ? TIERS.indexOf(replay.savedPin.pin)
      : (replay.demandResult?.level ?? replay.state?.demand ?? TIERS.indexOf(replay.config.baselineTier)),
    reason: replay.reason,
    external:
      replay.reason === 'no-route-native' ||
      replay.reason === CLASSIFIER_OUTAGE ||
      replay.reason === 'effort-unavailable',
    generation: replay.loop.generation,
    config: replay.config,
  };
}

export function replayAuto(record, tableRows) {
  return replayAutoInternal(record, tableRows, null);
}

function disableReplay(replay, changed = true) {
  replay.lostDecisionTurn = replay.lastTurn;
  replay.loop = {
    ...replay.loop,
    hasRoutedDecision: hasRoutedDecision(replay.loop),
    ...(replay.loop.episode ? { episode: null } : {}),
    auto: null,
    turnId: null,
    decision: null,
    route: null,
    generation: replay.loop.generation + Number(changed),
  };
  replay.incumbent = null;
  replay.incumbentOrigin = null;
  replay.pendingFallback = null;
  replay.ownTurn = null;
  replay.advice = null;
  replay.activity = null;
  replay.observedFrom = -1;
  replay.boundedExecute = false;
  replay.state = null;
  replay.demandResult = null;
  replay.changeCause = null;
  replay.catalog = undefined;
  replay.savedPin = null;
}

function replayAutoInternal(record, tableRows, side, autoPolicy = /** @type {string | null} */ (null)) {
  const header = record.events[0];
  const replay = {
    config: autoPolicy ? { ...header.configured, routingEngine: 'auto', autoPolicy } : header.configured,
    side,
    activeMode: header.config.routingMode?.mode ?? header.config.mode,
    loop: { ...structuredClone(header.loop), turnId: null },
    state: null,
    incumbent: null,
    savedPin: null,
    demandResult: null,
    advice: null,
    boundedExecute: false,
    activity: side ? null : header.loop.lastActivity,
    resetPending: false,
    lastTurn: null,
    ownTurn: null,
    reason: null,
    observedFrom: -1,
  };
  const rows = [];
  const requests = new Map();
  const tables = new Map(tableRows.map((row) => [row.seq, row]));
  for (const [index, event] of record.events.entries()) {
    // Evidence comes from the last unpinned accepted mode/catalog, not table-only pin snapshots.
    if (event.type === 'config')
      replay.config = autoPolicy ? { ...event.configured, routingEngine: 'auto', autoPolicy } : event.configured;
    if (event.type === 'control' && !event.enabled) disableReplay(replay);
    if (event.type === 'reset') {
      replay.loop = resetAt(replay.loop, event, record.events, index);
      invalidateSavedPinCursor(replay);
      replay.state = null;
      replay.demandResult = null;
      replay.changeCause = null;
      replay.catalog = undefined;
      replay.boundedExecute = false;
      replay.advice = null;
      replay.observedFrom = -1;
      // A reset re-initializes live auto's state at the next routed operation, whose config is what counts: a
      // history-cause reset is recorded before that request's config event, so the decision is deferred there.
      replay.resetPending = true;
    }
    if (event.type === 'request') {
      if (side && event.index > 0 && replay.lostDecisionTurn === event.turn && !tables.get(event.seq).manual) {
        rows.push({ seq: event.seq, pair: null, reason: 'decision-reset-mid-turn' });
        break;
      }
      const row = autoRequest(replay, event, tables.get(event.seq));
      rows.push(row);
      if (!row.pair) break;
      requests.set(event.seq, row);
    }
    if (event.type === 'response' && !event.unanswered) {
      const row = requests.get(event.requestSeq);
      const substituted = event.servedModel && !isSameModel(event.requestedModel, event.servedModel);
      const simulated = simulatedReply(replay.config, replay.loop, row.pair, event);
      const unrouted = row.reason === 'no-route-native' || row.reason === CLASSIFIER_OUTAGE;
      row.external ||= substituted || event.stopReason === null || unrouted || row.fallback;
      row.cost = substituted ? null : simulated.range;
      if (!row.manual && event.servedModel && (substituted || unrouted || row.fallback)) {
        const external = externalIncumbent(replay.config, {
          requestedModel: row.pair.model,
          effort: row.pair.effort,
          usage: substituted ? { model: event.servedModel } : simulated.usage,
        });
        // biome-ignore lint/suspicious/noUnnecessaryConditions: savedPin is set in another function through replay.
        if (replay.savedPin) replay.pendingFallback = external;
        else Object.assign(replay, external);
      }
      if (sessionPolicy(replay.config)) {
        if (row.external || row.manual || row.pinned || !event.servedModel) replay.loop.discovery = false;
        else if (replay.loop.requests === 0 && row.discoveryFit) replay.loop.discovery = true;
      }
      replay.loop = observeResponse(replay.config, replay.loop, {
        episodeStep: episodePolicy(replay.config) && !row.external && !row.pinned && !row.manual ? row : null,
        requestedModel: row.pair.model,
        effort: row.pair.effort,
        usage: substituted ? null : simulated.usage,
        stopReason: event.stopReason,
        now: event.at,
        ttl: event.ttl,
      });
      if (
        substituted ||
        row.reason === 'no-route-native' ||
        (event.stopReason === null && !row.manual && !row.fallback)
      )
        replay.loop.suspended = true;
    }
  }
  return rows;
}

// Candidate simulation needs every request exactly once and an unbroken first-to-last turn sequence.
function candidateSequenceProblem(events) {
  const next = new Map();
  let currentTurn = null;
  let requests = 0;
  let responses = 0;
  for (const event of events) {
    if (event.type === 'response') responses++;
    if (event.type !== 'request') continue;
    requests++;
    if (!Number.isSafeInteger(event.turn) || event.turn < 1) return 'turn-invalid';
    if (!next.has(event.turn) && event.index !== 0) return 'first-request-missing';
    if (
      !Number.isSafeInteger(event.index) ||
      event.index !== (next.get(event.turn) ?? 0) ||
      (next.has(event.turn) && currentTurn !== event.turn)
    )
      return 'request-sequence-invalid';
    currentTurn = event.turn;
    next.set(event.turn, event.index + 1);
  }
  // traceProblems already pairs every request; an extra response therefore means a duplicate.
  return requests === responses ? null : 'request-response-invalid';
}

// Fixture-only candidate replay. Side evidence is indexed by request sequence and operation index.
export function replayEffortFirst(record, side, autoPolicy = 'effort-first') {
  if (!EFFORT_POLICIES.includes(autoPolicy)) return { status: 'unsupported', reason: 'unknown-policy' };
  const problems = traceProblems(record);
  if (problems.length) return { status: 'unsupported', reason: 'incomplete-trace' };
  if (record.events[0]?.historyVerified !== true) return { status: 'unsupported', reason: 'history-unverified' };
  if (
    SESSION_POLICIES.includes(autoPolicy) &&
    record.events.some(
      (event, i) => (i === 0 || event.type === 'config') && !SESSION_POLICIES.includes(event.configured?.autoPolicy),
    )
  )
    return { status: 'unsupported', reason: 'session-catalog-missing' };
  if (
    autoPolicy === 'episode' &&
    record.events.some((e) => e.type === 'response' && !e.unanswered && (!e.servedModel || !e.usage))
  )
    return { status: 'unsupported', reason: 'episode-reply-unverified' };
  const sequenceProblem = candidateSequenceProblem(record.events);
  if (sequenceProblem) return { status: 'unsupported', reason: sequenceProblem };
  const table = replayTable(record);
  if (table.mismatches.length) return { status: 'blocked', reason: 'table-fidelity', mismatches: table.mismatches };
  for (const event of record.events) {
    if (event.type !== 'request') continue;
    for (const [index, op] of event.operations.entries()) {
      const item = side?.[event.seq]?.[index];
      const learned = item?.learned;
      if (
        missingEvidence(op) ||
        typeof item?.effortPerMessage !== 'boolean' ||
        !learned ||
        !learned.models ||
        typeof learned.models !== 'object' ||
        Array.isArray(learned.models) ||
        Object.keys(readLearned(learned).models).length !== Object.keys(learned.models).length
      )
        return { status: 'unsupported', reason: 'side-evidence-missing' };
    }
  }
  const rows = replayAutoInternal(record, table.rows, side, autoPolicy);
  const stopped = rows.find((row) => !row.pair);
  if (stopped) return { status: 'unsupported', reason: stopped.reason };
  return { status: 'ok', rows };
}

function markSwitches(rows, window) {
  /** @type {{ from: object, to: object, turn: number, paired: boolean } | null} */
  let prior = null;
  /** @type {{ generation: number, pair: object } | null} */
  let previous = null;
  for (const row of rows) {
    if (row.manual || row.fallback || row.external) {
      previous = null;
      prior = null;
      continue;
    }
    if (previous && row.generation !== previous.generation) {
      previous = null;
      prior = null;
    }
    if (row.pinned) continue;
    if (previous && !samePair(previous.pair, row.pair)) {
      const move = { from: previous.pair, to: row.pair, turn: row.turn, reversal: false, paired: false };
      if (prior && samePair(prior.from, move.to) && samePair(prior.to, move.from) && move.turn - prior.turn <= window) {
        move.reversal = true;
        move.paired = true;
        prior.paired = true;
      }
      row.switchEvent = move;
      prior = move;
    }
    previous = row;
  }
}

function conditionalCost(rows) {
  const priced = rows.filter((row) => row.cost);
  const knownRange = {
    minUsd: priced.reduce((n, r) => n + r.cost.minUsd, 0),
    maxUsd: priced.reduce((n, r) => n + r.cost.maxUsd, 0),
  };
  return {
    minUsd: priced.length === rows.length ? knownRange.minUsd : null,
    maxUsd: priced.length === rows.length ? knownRange.maxUsd : null,
    knownPricedRange: knownRange,
    pricedRequests: priced.length,
    unpricedRequests: rows.length - priced.length,
  };
}

// Price the captured request, never the profile that happens to be open during replay.
function billingOfRow(row) {
  if (row.external || row.fallback || row.manual) return 'unknown';
  const sources = new Set(
    Object.values(row.config.models)
      .filter((model) => isSameModel(model.id, row.pair.model))
      .map((model) => model.billing),
  );
  return sources.size === 1 ? ([...sources][0] ?? 'unknown') : 'unknown';
}

const effortMix = (rows) =>
  Object.fromEntries(
    [...new Set(rows.map((r) => String(r.pair.effort ?? 'session')))].map((e) => [
      e,
      rows.filter((r) => String(r.pair.effort ?? 'session') === e).length,
    ]),
  );

function summary(rows) {
  const billing = { plan: [], credits: [], unknown: [] };
  for (const row of rows) billing[billingOfRow(row)].push(row);
  const moves = rows.map((row) => row.switchEvent).filter(Boolean);
  const turns = new Set(rows.map((row) => row.turn)).size;
  const reversals = moves.filter((move) => move.reversal).length;
  const explicitRows = rows.filter((row) => row.effortOverride);
  return {
    requests: rows.length,
    externalRequests: rows.filter((row) => row.external || row.fallback).length,
    turns,
    conditionalCost: conditionalCost(rows),
    byBilling: Object.fromEntries(
      Object.entries(billing).map(([kind, group]) => [kind, { requests: group.length, ...conditionalCost(group) }]),
    ),
    switches: {
      moves: moves.length,
      reversals,
      reversalMoves: moves.filter((m) => m.paired).length,
      oneWay: moves.filter((m) => !m.paired).length,
      per100Turns: turns ? (reversals * 100) / turns : 0,
    },
    effortMix: effortMix(rows),
    ...(explicitRows.length
      ? { explicitEffort: { requests: explicitRows.length, effortMix: effortMix(explicitRows) } }
      : {}),
  };
}

function priceTable(record, rows) {
  let loop = structuredClone(record.events[0].loop);
  let config = record.events[0].config;
  const bySeq = new Map(rows.map((row) => [row.seq, row]));
  for (const [index, event] of record.events.entries()) {
    if (event.type === 'config') config = event.config;
    if (event.type === 'reset') loop = resetAt(loop, event, record.events, index);
    if (event.type === 'request') {
      const generation = loop.generation;
      loop = prepareLoop(loop, event.messageCount);
      if (loop.generation === generation && event.operations.some((op) => op.replacedHistory))
        loop = resetHistory(loop);
    }
    if (event.type === 'response' && !event.unanswered) {
      const row = bySeq.get(event.requestSeq);
      const substituted = event.servedModel && !isSameModel(event.requestedModel, event.servedModel);
      row.external ||= substituted || event.stopReason === null;
      row.cost = substituted ? null : simulatedReply(config, loop, row.pair, event).range;
      loop = observeResponse(config, loop, {
        requestedModel: row.pair.model,
        effort: row.pair.effort,
        usage: event.usage && { ...event.usage, model: event.servedModel },
        now: event.at,
        stopReason: event.stopReason,
        ttl: event.ttl,
      });
    }
  }
}

function sessionReport(item, window) {
  const auto = replayAuto(item.record, item.table);
  const stopped = auto.find((row) => !row.pair);
  if (stopped) return { cohort: item.cohort, stoppedAt: stopped.seq, reason: stopped.reason };
  priceTable(item.record, item.table);
  markSwitches(item.table, window);
  markSwitches(auto, window);
  const perMode = {};
  const tableRows = new Map(item.table.map((row) => [row.seq, row]));
  for (const mode of ['cost', 'balanced', 'quality']) {
    const table = item.table.filter((row) => row.mode === mode);
    const alternative = auto.filter((row) => row.mode === mode);
    if (!table.length) continue;
    const disagreements = {};
    const explicitDisagreements = {};
    for (const row of alternative) {
      const original = tableRows.get(row.seq);
      const key = `${row.demand}/${row.activity ?? 'none'}`;
      const different = !samePair(row.pair, original.pair);
      for (const counts of row.effortOverride ? [disagreements, explicitDisagreements] : [disagreements]) {
        counts[key] ??= { requests: 0, different: 0 };
        counts[key].requests++;
        if (different) counts[key].different++;
      }
    }
    perMode[mode] = {
      table: summary(table),
      auto: summary(alternative),
      disagreementByDemandActivity: disagreements,
      ...(Object.keys(explicitDisagreements).length
        ? { explicitEffortDisagreementByDemandActivity: explicitDisagreements }
        : {}),
    };
  }
  return {
    cohort: item.cohort,
    modes: perMode,
    unknownCapabilities: Object.values(item.record.events[0].configured.models).filter(
      (model) => !Object.keys(model.capability).length,
    ).length,
  };
}

function missingEvidence(op) {
  const progress = op.taskProgress;
  const index = (value) => Number.isInteger(value) && value >= -1;
  if (!progress || !['delegate', 'anyCheck', 'nonDocEdit', 'prompt', 'lastTool'].every((key) => index(progress[key])))
    return true;
  if (progress.cursorDomain === 'normalized' && !validProgressBounds(progress)) return true;
  for (const key of ['check', 'edit', 'run'])
    if (progress[key] !== null && (!index(progress[key]?.index) || typeof progress[key]?.ok !== 'boolean')) return true;
  if (progress.result !== null && (!index(progress.result?.index) || typeof progress.result?.error !== 'boolean'))
    return true;
  if (typeof op.contextKnown !== 'boolean') return true;
  if (op.kind === 'continue') return typeof op.actualHasImages !== 'boolean' || typeof op.hasImages !== 'boolean';
  return (
    !op.facts ||
    !['hasImages', 'continuation', 'progress', 'midTurn'].every((key) => typeof op.facts[key] === 'boolean')
  );
}

function evidenceProblems(exports) {
  const problems = new Map();
  for (const value of exports)
    for (const [key, record] of Object.entries(value.sessions))
      for (const event of eventsOf(record))
        for (const op of event.operations ?? [])
          if (missingEvidence(op)) {
            const seqs = problems.get(key) ?? new Set();
            seqs.add(event.seq);
            problems.set(key, seqs);
          }
  return problems;
}

const unverifiedHistorySessions = (records) =>
  records.filter(([, record]) => {
    const header = eventsOf(record)[0];
    return header?.type !== 'initial' || header.historyVerified !== true;
  }).length;

const exposureChoice = (op) => op.kind === 'choose' && !op.pin && !op.effortOverride;

export function evaluateReplay(exports, { reversalWindow = 3 } = {}) {
  if (!Number.isSafeInteger(reversalWindow) || reversalWindow < 1) fail('reversal window must be a positive integer');
  const merged = mergeExports(exports);
  const records = Object.entries(merged.sessions);
  const usable = [];
  const explained = {};
  const mismatches = [];
  let capturedTurns = 0;
  let cappedTurns = 0;
  let cappedEvents = 0;
  for (const [index, [key, record]] of records.entries()) {
    capturedTurns += countTurns(record.events);
    cappedTurns += record.capped?.turns ?? 0;
    cappedEvents += record.capped?.events ?? 0;
    const problems = traceProblems(record);
    if (problems.length) {
      for (const reason of problems) explained[reason] = (explained[reason] ?? 0) + 1;
      continue;
    }
    const table = replayTable(record);
    mismatches.push(...table.mismatches.map((m) => ({ cohort: index + 1, ...m })));
    usable.push({ key, record, table: table.rows, cohort: index + 1 });
  }
  const usableTurns = usable.reduce((n, item) => n + countTurns(item.record.events), 0);
  const historyUnverifiedSessions = unverifiedHistorySessions(records);
  const coverage = {
    historyCompatibility: {
      verifiedSessions: records.length - historyUnverifiedSessions,
      unverifiedLegacySessions: historyUnverifiedSessions,
    },
    exportCohort: {
      sessions: records.length,
      usableSessions: usable.length,
      capturedTurns,
      usableTurns,
      usableSessionRatio: records.length ? usable.length / records.length : null,
      usableTurnRatio: capturedTurns ? usableTurns / capturedTurns : null,
    },
    allSessions: {
      sessions: null,
      turns: null,
      usableSessionRatio: null,
      gate80Percent: 'unavailable',
      reason: 'Exports omit untraced and evicted sessions; captured/export cohort is a lower bound.',
    },
    capped: { turns: cappedTurns, events: cappedEvents },
    explainedExclusions: explained,
  };
  const fidelity = { checkedSessions: usable.length, mismatches, passed: mismatches.length === 0 };
  if (mismatches.length) return { status: 'blocked', fidelity, coverage };
  const problems = evidenceProblems(exports);
  const autoInputIncomplete = usable.flatMap((item) =>
    [...(problems.get(item.key) ?? [])].map((seq) => ({ cohort: item.cohort, seq, reason: 'auto-input-incomplete' })),
  );
  if (autoInputIncomplete.length) return { status: 'blocked', fidelity, coverage, autoInputIncomplete };
  const sessions = usable.map((item) => sessionReport(item, reversalWindow));
  const stopped = sessions.filter((item) => item.stoppedAt !== undefined);
  if (stopped.length) return { status: 'blocked', fidelity, coverage, stopped };
  const modes = {};
  for (const item of usable) {
    for (const mode of ['cost', 'balanced', 'quality']) {
      const turns = new Set(
        item.record.events
          .filter(
            (event) =>
              event.type === 'request' &&
              item.table.find((row) => row.seq === event.seq)?.mode === mode &&
              event.operations.some(exposureChoice),
          )
          .map((event) => event.turn),
      ).size;
      if (!turns) continue;
      const exposure = modes[mode] ?? { sessions: 0, turns: 0 };
      exposure.sessions++;
      exposure.turns += turns;
      modes[mode] = exposure;
    }
  }
  return {
    status: 'ok',
    fidelity,
    coverage,
    reversalWindow,
    semantics:
      'Recorded mode history; independent stateful auto; frozen transcript conditional estimates, no savings or quality result.',
    exposureDiagnostic: {
      completeSessions: usable.filter(
        (item) =>
          !item.record.capped &&
          item.record.events.some((event) => event.type === 'request' && event.operations.some(exposureChoice)),
      ).length,
      usablePrefixSessions: usable.length,
      capturedMainTurns: usableTurns,
      eligibleRoutedTurns: Object.values(modes).reduce((n, mode) => n + mode.turns, 0),
      modes,
      thresholds: { sessions: 30, turns: 1000, turnsPerMode: 200 },
      freshness: 'unverified',
      gate: 'not-established',
    },
    sessions,
  };
}
