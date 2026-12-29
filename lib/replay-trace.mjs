// Narrow replay inputs, not transcripts. Host I/O belongs in hooks/native-router.mjs.
import { PHASE_VALUES } from './classifier-contract.mjs';
import { ACTIVITIES, AUTO_TUNING_CHOICES, DEFAULTS, EFFORTS, RETURN_RULES, ROUTING_MODES, TIERS } from './config.mjs';
import { KEYWORDS } from './keywords.mjs';
import { PRESET_TOP } from './providers.mjs';
import { packEvents, tracePacker, unpackEvents } from './trace-codec.mjs';

// Version 3 stores events packed (trace-codec.mjs); version 2 stores them whole with activity capability maps, and
// version 1 with capability numbers only. Reads accept all three, writes use 3.
export const TRACE_VERSION = 3;
const VERSIONS = [1, 2, TRACE_VERSION];
export const TRACE_PREFIX = `trace:v${TRACE_VERSION}:`;
// Records of every schema version are read and retired; a session writes only the current one.
// A session's second record, kept while the recorder cannot read its first: exports merge the two as one session.
export const asideKey = (key) => `${key}:aside`;
export const sessionKey = (key) => key.replace(/:aside$/, '');
export const isTraceKey = (key) => VERSIONS.some((version) => key.startsWith(`trace:v${version}:`));
export const TRACE_SESSION_BYTES = 512 * 1024;
export const TRACE_BUDGET_BYTES = 1024 * 1024;
export const TRACE_STORE_BYTES = 3 * 1024 * 1024;
export const TRACE_EXPORT_BYTES = 3 * 1024 * 1024;
export const TRACE_RETAIN_MS = 30 * 86400_000;
export const TRACE_ACTIVE_MS = 60 * 60 * 1000;
const REASONS = [
  'mid-session',
  'resume',
  'reload',
  'lost-write',
  'recorder-error',
  'store-guard',
  'gap',
  'conflict',
  'reset',
  'mode-gap',
  'aborted',
];
// What can go wrong with a turn that is not recorded. A capped record records no later one, so these leave the turns
// it holds as they were.
const OMITTED_TURN_REASONS = ['gap', 'mode-gap', 'aborted', 'lost-write', 'recorder-error'];
const number = (v) => (Number.isFinite(v) ? v : null);
const oneOf = (v, values) => (values.includes(v) ? v : null);
// Validated routing identifiers may contain spaces, Unicode and provider-specific punctuation.
const identifier = (v) => (typeof v === 'string' ? v : null);
const effort = (v) => (Number.isFinite(v) ? v : oneOf(v, EFFORTS));
const signature = (v) => (typeof v === 'string' && /^[a-f0-9]{1,16}$/.test(v) ? v : null);
const numbers = (object, keys) =>
  Object.fromEntries(keys.filter((key) => Number.isFinite(object?.[key])).map((key) => [key, object[key]]));
const strings = (values) => (Array.isArray(values) ? values.map(identifier).filter(Boolean) : []);
const mapOf = (object, project) =>
  Object.fromEntries(Object.entries(object ?? {}).map(([key, value]) => [key, project(value)]));
export const traceBytes = (value) => new TextEncoder().encode(JSON.stringify(value)).length;
// A configured route keeps a preset's top effort, so a replay resolves it and tells it from a written `max` as the run did.
const pair = (v) =>
  v && {
    ...(Object.hasOwn(v, 'model') ? { model: identifier(v.model) } : {}),
    ...(Object.hasOwn(v, 'effort') ? { effort: v.effort === PRESET_TOP ? PRESET_TOP : effort(v.effort) } : {}),
  };
const routingMode = (v) =>
  v && {
    mode: oneOf(v.mode, ROUTING_MODES),
    source: oneOf(v.source, ['session', 'setup', 'project', 'profile', 'default']),
  };
// A `null` cell (use the tier's model) is kept: opsFloor leaves it alone and may raise a missing one.
const routeTable = (v) =>
  Object.fromEntries(TIERS.filter((tier) => v?.[tier] || v?.[tier] === null).map((tier) => [tier, pair(v[tier])]));
const activities = (v) => Object.fromEntries(ACTIVITIES.filter((a) => v?.[a]).map((a) => [a, routeTable(v[a])]));
const policyKeys = [
  'upgradeVotes',
  'upgradeBase',
  'upgradeSlope',
  'upgradePivotUsd',
  'jumpConfidence',
  'downgradeVotes',
  'downgradeMass',
  'downgradeSlope',
  'downgradePivotUsd',
  'downgradeHorizonTurns',
  'continuationMass',
  'escalationHoldTurns',
  'reviewEveryRequests',
  'minDwellRequests',
  'cashCapUsd',
  'activityMass',
];

// The numeric policy fields and the return rule, which is a word.
const policyOf = (v) => ({
  ...numbers(v, policyKeys),
  ...(RETURN_RULES.includes(v?.returnRule) ? { returnRule: v.returnRule } : {}),
});

const capabilityLevel = (v) => (Number.isFinite(v) && v >= 0 && v <= 3 && Number.isInteger(v * 2) ? v : null);
function capabilityValue(v) {
  if (capabilityLevel(v) !== null) return v;
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const cells = Object.fromEntries(
    [...ACTIVITIES, 'default']
      .filter((activity) => capabilityLevel(v[activity]) !== null)
      .map((activity) => [activity, v[activity]]),
  );
  return Object.keys(cells).length ? cells : null;
}

const CACHE_MODES = ['explicit', 'automatic', 'disabled'];
const EFFORT_SCOPES = ['auto', 'shared', 'separate', 'unknown'];
// `lookbackRequests: null` is a cache with no lookback limit, which is not the same as one that sets none.
const cacheNumbers = (v) => ({
  ...numbers(v, ['warmMarginMs', 'lookbackRequests', 'lifetimeMs']),
  ...(v?.lookbackRequests === null ? { lookbackRequests: null } : {}),
});
const allNumbers = (v) => numbers(v, Object.keys(v ?? {}));
// A model's own cache policy holds only the fields it sets.
const modelCachePolicy = (v) => ({
  ...(CACHE_MODES.includes(v.mode) ? { mode: v.mode } : {}),
  ...(EFFORT_SCOPES.includes(v.effortScope) ? { effortScope: v.effortScope } : {}),
  ...(v.writeMultiplier ? { writeMultiplier: allNumbers(v.writeMultiplier) } : {}),
  ...(v.ttlMs ? { ttlMs: allNumbers(v.ttlMs) } : {}),
  ...cacheNumbers(v),
});

function model(v) {
  return {
    id: identifier(v?.id),
    ...numbers(v, ['strength', 'contextWindow', 'input', 'cacheRead', 'output']),
    billing: oneOf(v?.billing, ['plan', 'credits']),
    ...(typeof v?.account === 'string' ? { account: v.account } : {}),
    efforts: (v?.efforts ?? []).map((e) => oneOf(e, EFFORTS)).filter(Boolean),
    capability: Object.fromEntries(
      [...EFFORTS, 'default']
        .map((e) => [e, capabilityValue(v?.capability?.[e])])
        .filter(([, value]) => value !== null),
    ),
    ...(typeof v?.imageInput === 'boolean' ? { imageInput: v.imageInput } : {}),
    ...(typeof v?.requiresOwnHistory === 'boolean' ? { requiresOwnHistory: v.requiresOwnHistory } : {}),
    ...(v?.autoUse
      ? {
          autoUse: Object.fromEntries(
            ROUTING_MODES.filter((mode) => ['never', 'recovery'].includes(v.autoUse[mode])).map((mode) => [
              mode,
              v.autoUse[mode],
            ]),
          ),
        }
      : {}),
    ...(v?.outputScale ? { outputScale: numbers(v.outputScale, [...EFFORTS, 'default']) } : {}),
    ...(v?.cache ? { cache: modelCachePolicy(v.cache) } : {}),
    ...(v?.longContext ? { longContext: numbers(v.longContext, ['above', 'multiplier']) } : {}),
    ...(v?.offPeak
      ? {
          offPeak: {
            ...numbers(v.offPeak, ['multiplier']),
            peakDays: (v.offPeak.peakDays ?? []).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6),
            peakHoursUtc: (v.offPeak.peakHoursUtc ?? [])
              .filter((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))
              .map((p) => [...p]),
          },
        }
      : {}),
  };
}

// Only catalog aliases and supported efforts can enter a fallback snapshot.
function fallbackChains(v) {
  const models = v?.models ?? {};
  return Object.fromEntries(
    Object.entries(v?.fallbacks ?? {})
      .filter(([source, chain]) => Object.hasOwn(models, source) && Array.isArray(chain))
      .map(([source, chain]) => [
        source,
        chain.filter((entry) => {
          if (typeof entry !== 'string') return false;
          const [alias, named, ...extra] = entry.split('@');
          return Boolean(
            alias &&
              !extra.length &&
              Object.hasOwn(models, alias) &&
              (named === undefined || (EFFORTS.includes(named) && models[alias]?.efforts?.includes(named))),
          );
        }),
      ]),
  );
}

// Configuration paths, classifier URLs/options/keys and source notes are deliberately not copied.
// Prices are frozen on each model, including configured overrides and time/context-dependent rates.
export function traceConfig(v) {
  return {
    provider: identifier(v?.provider) ?? 'anthropic',
    routingEngine: oneOf(v?.routingEngine, ['table', 'shadow', 'auto']),
    ...(v?.autoPolicy === 'session' || v?.autoPolicy === 'episode' ? { autoPolicy: v.autoPolicy } : {}),
    baselineTier: oneOf(v?.baselineTier, TIERS),
    routes: routeTable(v?.routes),
    activities: activities(v?.activities),
    configuredActivities: activities(v?.configuredActivities ?? v?.activities),
    activityRouting: oneOf(v?.activityRouting, ['off', 'on']),
    mode: oneOf(v?.mode, ROUTING_MODES),
    routingMode: routingMode(v?.routingMode),
    modes: Object.fromEntries(
      ROUTING_MODES.filter((m) => v?.modes?.[m]).map((m) => [m, { policy: policyOf(v.modes[m].policy) }]),
    ),
    policy: policyOf(v?.policy),
    ...(v?.autoTuning
      ? {
          autoTuning: Object.fromEntries(
            Object.entries(AUTO_TUNING_CHOICES).map(([key, choices]) => [
              key,
              oneOf(v.autoTuning[key], choices) ?? DEFAULTS.autoTuning[key],
            ]),
          ),
        }
      : {}),
    models: mapOf(v?.models, model),
    ...(v?.fallbacks !== undefined ? { fallbacks: fallbackChains(v) } : {}),
    effortSplitsCache: Boolean(v?.effortSplitsCache),
    cache: {
      mode: oneOf(v?.cache?.mode, CACHE_MODES),
      effortScope: oneOf(v?.cache?.effortScope, EFFORT_SCOPES),
      writeMultiplier: allNumbers(v?.cache?.writeMultiplier),
      ttlMs: allNumbers(v?.cache?.ttlMs),
      ...cacheNumbers(v?.cache),
    },
    context: numbers(v?.context, ['recentTurns', 'maxTextChars']),
  };
}

const lastRequest = (v) =>
  v && {
    model: identifier(v.model),
    ...(Object.hasOwn(v, 'effort') ? { effort: effort(v.effort) } : {}),
    ...numbers(v, ['tokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'at']),
  };
const cache = (v) =>
  mapOf(v, (entry) => ({
    ...numbers(entry, ['lastAt', 'prefixTokens', 'requests', 'restAt']),
    ...(oneOf(entry?.ttl, ['5m', '1h']) ? { ttl: entry.ttl } : {}),
  }));
const state = (v) => ({
  ...numbers(v, ['turn', 'holdUntilTurn']),
  ...(typeof v?.holdExhausted === 'boolean' ? { holdExhausted: v.holdExhausted } : {}),
  votes: (v?.votes ?? []).map((vote) => ({ tier: oneOf(vote.tier, TIERS), turn: number(vote.turn) })),
  escalatedSignature: signature(v?.escalatedSignature),
});

export function traceDecision(v) {
  return (
    v && {
      tier: oneOf(v.tier, TIERS),
      activity: oneOf(v.activity, ACTIVITIES),
      floorActivity: oneOf(v.floorActivity, ACTIVITIES),
      goal: oneOf(v.goal, [...ACTIVITIES, 'uncertain']),
      taskPhase: oneOf(v.taskPhase, PHASE_VALUES),
      model: identifier(v.model),
      effort: effort(v.effort),
      route: pair(v.route),
      pinned: Boolean(v.pinned),
      reason: identifier(v.reason),
    }
  );
}

export function traceLoop(v) {
  return {
    lastRoute: oneOf(v?.lastRoute, TIERS),
    lastActivity: oneOf(v?.lastActivity, ACTIVITIES),
    route: pair(v?.route),
    state: state(v?.state),
    models: cache(v?.models),
    resolutions: mapOf(v?.resolutions, identifier),
    lastRequest: lastRequest(v?.lastRequest),
    historyMeasured: Boolean(v?.historyMeasured),
    ...(typeof v?.hasRoutedDecision === 'boolean' ? { hasRoutedDecision: v.hasRoutedDecision } : {}),
    ...numbers(v, ['lastMessageCount', 'historyCursor', 'generation', 'requests', 'reviewedAt', 'observedFrom']),
    switchedAt: v?.switchedAt
      ? {
          ...numbers(v.switchedAt, ['requests', 'messageCount', 'historyCursor']),
          cursorDomain: oneOf(v.switchedAt.cursorDomain, ['normalized']),
        }
      : null,
    ineligible: strings(v?.ineligible),
    suspended: Boolean(v?.suspended),
    engineModel: identifier(v?.engineModel),
    servedRoute: identifier(v?.servedRoute),
    decision: traceDecision(v?.decision),
  };
}

const vector = (v, labels) =>
  v && {
    choice: oneOf(v.choice, labels),
    probabilities: numbers(v.probabilities, labels),
  };
export const traceAdvice = (v) =>
  v && {
    ...vector(v, [...TIERS, 'uncertain']),
    confidence: number(v.confidence),
    continuation: number(v.continuation),
    activity: vector(v.activity, [...ACTIVITIES, 'uncertain']),
    phase: vector(v.phase, PHASE_VALUES),
    // The classifier's own answer, where an unread brief changed the one that routed (withoutMicro).
    ...(v.own ? { own: vector(v.own, [...TIERS, 'uncertain']) } : {}),
  };

export function traceFacts(v) {
  return {
    hasImages: Boolean(v?.hasImages),
    continuation: Boolean(v?.continuation),
    downAllowed: Boolean(v?.downAllowed),
    // A trace from before the field keeps it unknown, which holds the move as the router then did.
    ...(typeof v?.editsOpen === 'boolean' ? { editsOpen: v.editsOpen } : {}),
    progress: Boolean(v?.progress),
    midTurn: Boolean(v?.midTurn),
    effort: effort(v?.effort),
    contextTokens: number(v?.contextTokens),
    failure: v?.failure ? { signature: signature(v.failure.signature), index: number(v.failure.index) } : null,
  };
}

const checkpoint = (v) => v && { index: number(v.index), ok: Boolean(v.ok) };
export function traceProgress(v) {
  return (
    v && {
      cursorDomain: oneOf(v.cursorDomain, ['normalized']),
      cursor: Number.isSafeInteger(v.cursor) && v.cursor >= 0 ? v.cursor : null,
      check: checkpoint(v.check),
      edit: checkpoint(v.edit),
      run: checkpoint(v.run),
      ...numbers(v, ['delegate', 'anyCheck', 'nonDocEdit', 'prompt', 'lastTool']),
      result: v.result ? { index: number(v.result.index), error: Boolean(v.result.error) } : null,
    }
  );
}

// Same priority as routingBucket(observedActivity), evaluated against the caller's own cursor.
export function observedFromTrace(v, from) {
  if (!Number.isSafeInteger(from) || from < -1) return 'talk';
  if (v.nonDocEdit > from) return 'code';
  if (v.edit?.index > from) return 'docs';
  if (v.run?.index > from || v.anyCheck > from) return 'ops';
  return v.lastTool > from ? 'read' : 'talk';
}

export function validProgressBounds(v) {
  if (v?.cursorDomain !== 'normalized' || !Number.isSafeInteger(v.cursor) || v.cursor < 0) return false;
  const valid = (index) => Number.isSafeInteger(index) && index >= -1 && index < v.cursor;
  for (const key of ['delegate', 'anyCheck', 'nonDocEdit', 'prompt', 'lastTool']) if (!valid(v[key])) return false;
  for (const key of ['check', 'edit', 'run', 'result'])
    if (v[key] !== null && (!valid(v[key]?.index) || v[key].index < 0)) return false;
  return true;
}

export function completedFromTrace(v, from, activity) {
  if (!validProgressBounds(v) || !Number.isSafeInteger(from) || from < 0) return false;
  const since = from;
  if (v?.check && v.check.index >= since && v.check.ok) return true;
  if (!v || v.delegate >= since || v.anyCheck >= since) return false;
  const edited = v.edit && v.edit.index >= since;
  const ran = v.run && v.run.index >= since;
  if (activity === 'ops') return !edited && Boolean(ran && v.run.ok);
  if (activity === 'docs') return !ran && Boolean(edited && v.edit.ok && v.nonDocEdit < since);
  if (['explore', 'plan', 'review'].includes(activity))
    return !edited && !ran && v.prompt >= from && from >= 0 && !(v.result?.index >= since && v.result.error);
  return false;
}

// The plan accounts near their limit, or `true` from a trace that did not name them.
function pressureOf(value) {
  if (Array.isArray(value)) return value.length ? { planPressure: strings(value) } : {};
  return value === true ? { planPressure: true } : {};
}

// The plan accounts with a limit used up; a trace from before 2.4.1 has none.
const fullOf = (value) => (Array.isArray(value) && value.length ? { planFull: strings(value) } : {});

export function traceOperation(kind, at, input, result) {
  return {
    kind: oneOf(kind, ['choose', 'observed', 'continue']),
    at,
    taskProgress: traceProgress(input.taskProgress),
    ...(Object.hasOwn(input, 'cursorUsed') ? { cursorUsed: input.cursorUsed === true } : {}),
    facts: input.facts ? traceFacts(input.facts) : null,
    ...pressureOf(input.planPressure || input.facts?.planPressure),
    ...fullOf(input.planFull || input.facts?.planFull),
    ...(input.progress === true ? { progress: true } : {}),
    ...(input.replacedHistory === true ? { replacedHistory: true } : {}),
    advice: traceAdvice(input.advice),
    pin: oneOf(input.pin, TIERS),
    ...(input.keyword ? { keyword: oneOf(input.keyword, Object.keys(KEYWORDS)) } : {}),
    nativeModel: identifier(input.nativeModel),
    ...(input.ownModel ? { ownModel: true } : {}),
    ...(input.availableModels !== undefined
      ? { availableModels: Array.isArray(input.availableModels) ? strings(input.availableModels) : null }
      : {}),
    // The model ids held out as this op ran, so replay reproduces a hold-aware proposal (auto holds design).
    ...(Array.isArray(input.held) && input.held.length ? { held: strings(input.held) } : {}),
    contextKnown: Boolean(input.contextKnown),
    contextTokens: number(input.contextTokens),
    hasImages: Boolean(input.hasImages),
    ...(Object.hasOwn(input, 'actualHasImages')
      ? { actualHasImages: typeof input.actualHasImages === 'boolean' ? input.actualHasImages : null }
      : {}),
    effort: effort(input.effort),
    // The effort a tool-result step had to keep (lib/wire-effort.mjs).
    ...(input.wireHold
      ? { wireHold: { model: identifier(input.wireHold.model), effort: effort(input.wireHold.effort) } }
      : {}),
    ...(input.effortOverride
      ? {
          effortOverride: {
            model: identifier(input.effortOverride.model),
            id: identifier(input.effortOverride.id),
            from: effort(input.effortOverride.from),
            effort: effort(input.effortOverride.effort),
            cache: oneOf(input.effortOverride.cache, ['shared', 'separate', 'disabled', 'unknown']),
          },
        }
      : {}),
    observed: oneOf(input.observed, [...ACTIVITIES, 'read', 'talk']),
    expected: traceDecision(result?.decision),
  };
}

export function traceResponse(at, request, response, ttl) {
  return {
    type: 'response',
    at,
    requestedModel: identifier(request.model),
    effort: effort(request.effort),
    servedModel: identifier(response.usage?.model),
    usage: response.usage
      ? numbers(response.usage, [
          'input_tokens',
          'cache_read_input_tokens',
          'cache_creation_input_tokens',
          'output_tokens',
        ])
      : null,
    stopReason:
      response.stopReason === null
        ? null
        : (oneOf(response.stopReason, [
            'end_turn',
            'tool_use',
            'max_tokens',
            'stop_sequence',
            'model_context_window_exceeded',
            'refusal',
            'pause_turn',
          ]) ?? 'other'),
    ttl: oneOf(ttl, ['5m', '1h']),
  };
}

export function traceEvent(v) {
  const common = {
    type: v.type,
    at: number(v.at),
    ...numbers(v, ['seq', 'turn', 'index', 'messageCount', 'generation', 'requestSeq']),
  };
  switch (v.type) {
    case 'initial':
      return {
        ...common,
        configured: traceConfig(v.configured),
        config: traceConfig(v.config),
        loop: traceLoop(v.loop),
        ...(v.historyVerified === true ? { historyVerified: true } : {}),
      };
    case 'config':
      return {
        ...common,
        configured: traceConfig(v.configured),
        config: traceConfig(v.config),
        ...(v.historyVerified === true ? { historyVerified: true } : {}),
      };
    case 'request':
      return {
        ...common,
        model: identifier(v.model),
        effort: effort(v.effort),
        mode: oneOf(v.mode, ['auto', 'manual']),
        engineModel: identifier(v.engineModel),
        engineEffort: effort(v.engineEffort),
        ...numbers(v, ['reviewedAt', 'observedFrom']),
        ...(v.queued ? { queued: true } : {}),
        operations: (v.operations ?? []).map((op) => traceOperation(op.kind, op.at, op, { decision: op.expected })),
      };
    case 'response':
      return {
        ...common,
        ...traceResponse(
          v.at,
          { model: v.requestedModel, effort: v.effort },
          { usage: v.usage && { ...v.usage, model: v.servedModel }, stopReason: v.stopReason },
          v.ttl,
        ),
        ...(v.unanswered ? { unanswered: true } : {}),
      };
    case 'reset':
      return {
        ...common,
        cause: oneOf(v.cause, ['clear', 'compact', 'rewind', 'history', 'delete-history']),
        loop: traceLoop(v.loop),
      };
    case 'control':
      return { ...common, mode: routingMode(v.mode), pin: oneOf(v.pin, TIERS), enabled: Boolean(v.enabled) };
    case 'end':
      return common;
    default:
      throw new Error('unknown trace event');
  }
}

// A record as the store and an export file keep it.
export function storedTrace(record) {
  const { events, ...head } = record;
  return { ...head, packed: packEvents(events) };
}

export const storedBytes = (record) => traceBytes(storedTrace(record));

// A record's events, however it keeps them: packed since version 3, whole before and once read. Null when unreadable.
export function eventsOf(v) {
  if (!Array.isArray(v?.packed)) return v?.events;
  try {
    return unpackEvents(v.packed);
  } catch {
    return null;
  }
}

export function readTrace(v) {
  const events = eventsOf(v);
  if (
    !VERSIONS.includes(v?.version) ||
    !Array.isArray(events) ||
    !Number.isFinite(v.startedAt) ||
    !Number.isFinite(v.updatedAt)
  )
    return null;
  try {
    const record = {
      version: TRACE_VERSION,
      startedAt: v.startedAt,
      updatedAt: v.updatedAt,
      active: v.active === true,
      incomplete: Array.isArray(v.incomplete) ? v.incomplete.map((r) => oneOf(r, REASONS) ?? 'gap') : ['gap'],
      lostWrites: Number.isSafeInteger(v.lostWrites) && v.lostWrites >= 0 ? v.lostWrites : 1,
      capped: v.capped ? numbers(v.capped, ['at', 'turns', 'events']) : null,
      events: events.map(traceEvent),
    };
    const problems = traceProblems(record);
    return { ...record, incomplete: [...new Set([...record.incomplete, ...problems])] };
  } catch {
    return null;
  }
}

export function newTrace(at, snapshot, incomplete = []) {
  return {
    version: TRACE_VERSION,
    startedAt: at,
    updatedAt: at,
    active: true,
    incomplete: incomplete.filter((r) => REASONS.includes(r)),
    lostWrites: 0,
    capped: null,
    events: [traceEvent({ type: 'initial', seq: 1, at, ...snapshot, historyVerified: true })],
  };
}

// A buffer's bytes are those its events take packed on their own, a little over what they add to a record.
export function bufferTrace(buffer, event, maxBytes = TRACE_SESSION_BYTES) {
  const held = buffer ?? { events: [], bytes: 2, excludedEvents: 0, pack: tracePacker() };
  if (held.excludedEvents) return { ...held, excludedEvents: held.excludedEvents + 1 };
  const projected = traceEvent(event);
  const bytes = held.bytes + traceBytes(held.pack(projected)) + 1;
  if (bytes > maxBytes) return { events: [], bytes: 2, excludedEvents: held.events.length + 1 };
  return { events: [...held.events, projected], bytes, excludedEvents: 0, pack: held.pack };
}

// A completed turn's request with no reply (stopped, or the API failed) changed nothing a reply would have: the live
// loop observed none, so it is recorded as unanswered and replay observes none either.
export function settleTrace(events) {
  const place = (event) => `${event.turn}:${event.index}`;
  const answered = new Set(events.filter((event) => event.type === 'response').map(place));
  return events.flatMap((event) => {
    if (event.type !== 'request' || answered.has(place(event))) return [event];
    const { at, turn, index } = event;
    const reply = { type: 'response', at, turn, index, requestedModel: event.model, effort: event.effort };
    return [event, traceEvent({ ...reply, unanswered: true })];
  });
}

// Append complete turn batches. A cap keeps the prior, usable prefix, never half a turn. `openTurn` is the lowest
// turn still unfinished: recording a later one leaves a hole where it ran.
export function appendTrace(
  record,
  events,
  at,
  {
    lostWrites = 0,
    reasons = /** @type {string[]} */ ([]),
    maxBytes = TRACE_SESSION_BYTES,
    excludedEvents = 0,
    openTurn = Number.POSITIVE_INFINITY,
  } = {},
) {
  const lost = record.capped ? 0 : lostWrites;
  const marks = reasons.filter((r) => REASONS.includes(r) && !(record.capped && OMITTED_TURN_REASONS.includes(r)));
  const next = {
    ...record,
    updatedAt: at,
    lostWrites: record.lostWrites + lost,
    incomplete: [...new Set([...record.incomplete, ...marks, ...(lost ? ['lost-write'] : [])])],
  };
  const capped = () => ({
    ...next,
    capped: {
      at: next.capped?.at ?? at,
      turns: (next.capped?.turns ?? 0) + 1,
      events: (next.capped?.events ?? 0) + events.length + excludedEvents,
    },
  });
  if (excludedEvents) return capped();
  if (!events.length) return next;
  if (record.capped) return capped();
  const added = events.map((event, i) => ({ ...traceEvent(event), seq: record.events.length + i + 1 }));
  const all = [...record.events];
  for (const event of added) {
    if (event.type === 'response') {
      const request = all.findLast((e) => e.type === 'request' && e.turn === event.turn && e.index === event.index);
      if (request) event.requestSeq = request.seq;
      else next.incomplete = [...new Set([...next.incomplete, 'gap'])];
    }
    all.push(event);
  }
  const appended = { ...next, events: all };
  const hole = added.some((event) => event.turn > openTurn) ? ['aborted'] : [];
  appended.incomplete = [...new Set([...appended.incomplete, ...hole, ...traceProblems(appended)])];
  return storedBytes(appended) > maxBytes ? capped() : appended;
}

export function traceProblems(record) {
  if (
    record?.version !== TRACE_VERSION ||
    !Array.isArray(record.events) ||
    record.events[0]?.type !== 'initial' ||
    !record.events[0]?.configured ||
    !record.events[0]?.config ||
    !record.events[0]?.loop ||
    !Number.isFinite(record.events[0]?.loop?.state?.turn) ||
    ![record.events[0]?.configured, record.events[0]?.config].every(
      (config) =>
        config &&
        TIERS.includes(config.baselineTier) &&
        TIERS.every((tier) => config.routes?.[tier]?.model && config.models?.[config.routes[tier].model]?.id),
    )
  )
    return ['mid-session'];
  return [
    ...new Set([
      ...(Array.isArray(record.incomplete) ? record.incomplete : ['gap']),
      ...(record.lostWrites > 0 ? ['lost-write'] : []),
      ...(record.events.every((event, i) => event.seq === i + 1 && Number.isFinite(event.at)) ? [] : ['gap']),
      ...(paired(record.events) ? [] : ['gap']),
    ]),
  ];
}

// Every request has a reply, and every reply follows the request it names, at the same turn and step.
function paired(events) {
  const requests = new Map();
  const answered = new Set();
  for (const event of events) {
    if (event.type === 'request') requests.set(event.seq, event);
    if (event.type !== 'response') continue;
    const request = requests.get(event.requestSeq);
    if (!request || request.seq >= event.seq || request.turn !== event.turn || request.index !== event.index)
      return false;
    answered.add(event.requestSeq);
  }
  return [...requests.keys()].every((seq) => answered.has(seq));
}

export const usableTrace = (record) => traceProblems(record).length === 0;

// No record-count limit. Whole inactive records leave by age or oldest first for the byte budget.
// A recent active lease protects writers; stale activity never defeats day retention.
export function traceVictims(entries, at, ownKey, candidate, active = new Set()) {
  const others = entries.filter(
    ([key, v]) => key !== ownKey && isTraceKey(key) && VERSIONS.includes(v?.version) && Number.isFinite(v.updatedAt),
  );
  // A record this build cannot read is never deleted, so its bytes stay counted.
  const expired = others.filter(([, v]) => at - v.updatedAt > TRACE_RETAIN_MS && readTrace(v));
  const victims = new Set(expired.map(([key]) => key));
  let bytes =
    traceBytes(ownKey) +
    traceBytes(candidate) +
    2 +
    entries
      .filter(([key]) => key !== ownKey && !victims.has(key))
      .reduce((sum, [key, v]) => sum + traceBytes(key) + traceBytes(v) + 2, 0);
  for (const [key, v] of others
    .filter(
      ([name, entry]) =>
        !victims.has(name) && !(at - entry.updatedAt <= TRACE_ACTIVE_MS && (active.has(name) || entry.active)),
    )
    .sort((a, b) => a[1].updatedAt - b[1].updatedAt)) {
    if (bytes <= TRACE_BUDGET_BYTES) break;
    if (!readTrace(v)) continue;
    victims.add(key);
    bytes -= traceBytes(key) + traceBytes(v) + 2;
  }
  return [...victims];
}

// `otherBytes`: the bytes of the store's records `entries` leaves out, so a caller that holds only the trace records
// still checks the whole store.
export function traceAdmission(entries, key, candidate, otherBytes = 0) {
  const total = traceBytes(Object.fromEntries(entries)) + otherBytes;
  const projected = traceBytes({ ...Object.fromEntries(entries), [key]: candidate }) + otherBytes;
  const traces = entries.filter(([name]) => isTraceKey(name) && name !== key);
  const traceTotal =
    traceBytes(candidate) +
    traceBytes(key) +
    2 +
    traces.reduce((n, [name, value]) => n + traceBytes(name) + traceBytes(value) + 2, 0);
  return total <= TRACE_STORE_BYTES && projected <= TRACE_STORE_BYTES && traceTotal <= TRACE_BUDGET_BYTES;
}

export const countTurns = (events) => new Set(events.filter((e) => e.type === 'request').map((e) => e.turn)).size;

/** @param {number | null} [resetAt] */
export function mergeTraceExport(previous, entries, resetAt = null) {
  if (
    previous !== null &&
    (previous?.version !== 1 ||
      typeof previous.sessions !== 'object' ||
      Array.isArray(previous.sessions) ||
      (previous.resetAt !== undefined && !Number.isFinite(previous.resetAt)))
  )
    throw new Error('invalid trace export');
  const reset = Math.max(
    number(previous?.resetAt) ?? Number.NEGATIVE_INFINITY,
    number(resetAt) ?? Number.NEGATIVE_INFINITY,
  );
  const sessions = {};
  for (const [key, value] of [...Object.entries(previous?.sessions ?? {}), ...entries]) {
    if (!isTraceKey(key)) throw new Error('invalid trace key');
    const projected = readTrace(value);
    if (!projected) throw new Error('invalid trace record');
    const session = sessionKey(key);
    const old = sessions[session];
    if (!old) {
      sessions[session] = projected;
      continue;
    }
    const [earlier, later] = old.startedAt <= projected.startedAt ? [old, projected] : [projected, old];
    // A restarted recorder has no continuity with the earlier one. Its marks apply only to the omitted segment,
    // except for Delete history, which must not make the earlier recording usable again.
    const keepPrefix =
      earlier.startedAt < later.startedAt &&
      earlier.startedAt >= reset &&
      !later.incomplete.includes('reset') &&
      usableTrace(earlier);
    // An idle writer can refresh a shorter prefix without recording another event.
    const longest =
      projected.events.length > old.events.length ||
      (projected.events.length === old.events.length && projected.updatedAt > old.updatedAt)
        ? projected
        : old;
    const conflict =
      !keepPrefix &&
      old.events
        .slice(0, Math.min(old.events.length, projected.events.length))
        .some((event, index) => JSON.stringify(event) !== JSON.stringify(projected.events[index]));
    const caps = (
      keepPrefix
        ? [
            earlier.capped,
            {
              at: later.startedAt,
              turns: countTurns(later.events) + (later.capped?.turns ?? 0),
              events: later.events.length + (later.capped?.events ?? 0),
            },
          ]
        : [old.capped, projected.capped]
    ).filter(Boolean);
    sessions[session] = {
      ...(keepPrefix ? earlier : longest),
      updatedAt: Math.max(old.updatedAt, projected.updatedAt),
      incomplete: keepPrefix
        ? earlier.incomplete
        : [...new Set([...old.incomplete, ...projected.incomplete, ...(conflict ? ['conflict'] : [])])],
      lostWrites: keepPrefix ? earlier.lostWrites : Math.max(old.lostWrites, projected.lostWrites),
      capped: caps.length
        ? {
            at: Math.min(...caps.map((cap) => cap.at)),
            turns: Math.max(...caps.map((cap) => cap.turns)),
            events: Math.max(...caps.map((cap) => cap.events)),
          }
        : null,
    };
  }
  return { version: 1, ...(Number.isFinite(reset) ? { resetAt: reset } : {}), sessions };
}

export const storedTraceExport = (merged) => ({
  version: merged.version,
  ...(merged.resetAt === undefined ? {} : { resetAt: merged.resetAt }),
  sessions: mapOf(merged.sessions, storedTrace),
});
