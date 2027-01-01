import { acceptActivity, acceptPhase } from '../lib/activity.mjs';
import {
  ACTIVITY_CONTRACT,
  advanceDown,
  advanceRun,
  emptySession,
  recordMetrics,
  recordStore,
  recordTurn,
  turnActivity,
} from '../lib/activity-stats.mjs';
import {
  advanceDemand,
  assessCandidates,
  blockedCandidates,
  counterfactualMove,
  initialAutoState,
  initialIncumbentState,
  restartsCold,
  selectTarget,
} from '../lib/auto-engine.mjs';
import {
  adviceActivity,
  autoRoute,
  autoStateVersion,
  externalIncumbent,
  liveEvidence,
  observeAutoFallback,
  restoreSavedPin,
} from '../lib/auto-route.mjs';
import { renderBand, renderRouteLine, switchToast } from '../lib/band.mjs';
import { cacheLossOf } from '../lib/cache-loss.mjs';
import { emptyLearned, mergeLearned, readLearned, storedLearned } from '../lib/cache-model.mjs';
import { ClassifierClient } from '../lib/classifier-client.mjs';
import { classifierDestination, resolveCredentials } from '../lib/classifier-contract.mjs';
import { compactProposal } from '../lib/compact-shadow.mjs';
import {
  ACTIVITY_MODES,
  activeClassifier,
  CLASSIFIER_OPTIONS,
  CLASSIFY,
  ConfigError,
  configError,
  DEFAULTS,
  EFFORTS,
  editActivity,
  editTier,
  effortFirst,
  episodePolicy,
  isSelfRouted,
  isSetupName,
  loadConfig,
  MIN_CLAUDE_CODE,
  maskProblem,
  NO_SETUP,
  PLAN_ACCOUNT,
  ROUTING_ENGINES,
  ROUTING_MODES,
  resolveRoute,
  SETUP_NAME_RULE,
  sessionPolicy,
  supportedVersion,
  TIERS,
  tuningOf,
  versionAtLeast,
} from '../lib/config.mjs';
import {
  CONSULT_SYSTEM,
  consultBudget,
  consultEnabled,
  consultFilePath,
  consultFileText,
  consultFollowup,
  consultFrequent,
  consultPacket,
  consultPacketDensity,
  consultPair,
  consultPrice,
  consultReplyMedian,
  consultResult,
  consultRetentionWindow,
  forgetUnattachedConsult,
  noteConsultDispatch,
  recordConsult,
  recordConsultAttempt,
} from '../lib/consultant.mjs';
import { cacheKey, cachePolicy, nextContextTokens, reportedUsage } from '../lib/cost.mjs';
import { billingOf, planLimits } from '../lib/costs.mjs';
import {
  addTurnRow,
  appendDecisions,
  continuedGoal,
  DECISIONS_PREFIX,
  decisionLines,
  decisionRow,
  decisionsAfterReset,
  endRow,
  failureRow,
  isGoalOrigin,
  isProgressOrigin,
  MAX_ROWS,
  originKind,
  profileTag,
  progressInput,
  prunedDecisions,
  queueOrigin,
  readDecisions,
  takeOrigin,
} from '../lib/decisions.mjs';
import {
  activityDetailLines,
  classifierSent,
  classifierStatus,
  classifierTimed,
  GATEWAY_CLEANUP,
  GATEWAY_SETTINGS,
  missingCredentials,
  modelName,
  NOT_A_TIER_REASON,
  pinCard,
  pluginIdOf,
  SELF_ROUTED_REFUSAL,
  savingsLine,
  storeAgreementLine,
  unavailableReason,
  unpricedLine,
} from '../lib/display.mjs';
import { bindEffort } from '../lib/effort-override.mjs';
import { effortRoute } from '../lib/effort-route.mjs';
import {
  applyBundledEvidence,
  applyEvidenceOverlay,
  copiedCapabilities,
  parseEvidenceOverlay,
} from '../lib/evidence-apply.mjs';
import {
  clip,
  consultFailureEvidence,
  consultHistory,
  currentStepText,
  hasImages,
  historySignature,
  maskedClip,
  observedActivity,
  observedActivityBoundary,
  progressEvidence,
  promptIndex,
  recentFailedToolIds,
  routingBucket,
  userText,
} from '../lib/facts.mjs';
import {
  accountNames,
  accountOfModel,
  activeHolds,
  classifyFailure,
  clearedModel,
  clearedSince,
  dueProbes,
  failureHold,
  HOLDS_PREFIX,
  heldAsSeen,
  heldIds,
  heldKey,
  holdCause,
  holdModel,
  isActive,
  localFailure,
  planAccountsOf,
  probeFailed,
  readHold,
  releaseHold,
} from '../lib/failover.mjs';
import {
  classifierReading,
  EXCERPT_CHARS,
  fileDigest,
  NAMED_FILE_MAX_BYTES,
  namedFiles,
  unreadDocument,
} from '../lib/handoff.mjs';
import { heldCause, heldRows, holdsText, holdText, releaseRow } from '../lib/holds.mjs';
import {
  KEEP_WARM_LEAD_MS,
  KEEP_WARM_PROMPT,
  keepWarmPlan,
  pingFailure,
  renewedRead,
  worthPing,
} from '../lib/keep-warm.mjs';
import { KEYWORDS, keywordRaises, promptKeyword } from '../lib/keywords.mjs';
import {
  absorbedKeys,
  archiveKey,
  archiveValue,
  deadKeys,
  foldChunks,
  isSeenKey,
  seenKey,
  seenSessions,
  settledSessions,
  withoutFolded,
} from '../lib/ledger-fold.mjs';
import { addTurn, checkDue, checkedHeld, heldRecord, historyKeys, LEDGER_KINDS, LEDGERS } from '../lib/ledgers.mjs';
import { applyMode, modeLabel, readProjectMode, resolveRoutingMode } from '../lib/modes.mjs';
import { renderPanel } from '../lib/panel.mjs';
import { installRecord, newerInstalled } from '../lib/plugin-version.mjs';
import { adviceOutage, CLASSIFIER_OUTAGE, cashGate, sameTaskOf } from '../lib/policy.mjs';
import {
  applyRoutingEdits,
  applyRoutingPatch,
  applyStoredRouting,
  ProjectSettingError,
  projectFileNotice,
  readRoutingPreference,
  routingConflict,
  routingEdits,
  SELECTED_AUTO,
} from '../lib/project-routing.mjs';
import { canonicalModel, profileLabel, providerFile, providerName } from '../lib/providers.mjs';
import { otherPlanAccounts, parseQuota, planFacts, proxyKey, QUOTA_FROM, quotaUrl } from '../lib/quota.mjs';
import { startedSince } from '../lib/records.mjs';
import {
  appendTrace,
  asideKey,
  bufferTrace,
  isTraceKey,
  mergeTraceExport,
  newTrace,
  readTrace,
  sessionKey,
  settleTrace,
  storedBytes,
  storedTrace,
  storedTraceExport,
  TRACE_ACTIVE_MS,
  TRACE_EXPORT_BYTES,
  TRACE_PREFIX,
  TRACE_SESSION_BYTES,
  TRACE_STORE_BYTES,
  TRACE_VERSION,
  traceAdmission,
  traceBytes,
  traceConfig,
  traceOperation,
  traceResponse,
  traceVictims,
} from '../lib/replay-trace.mjs';
import {
  autoModelAllowed,
  canMoveUp,
  canTakeOver,
  cellForModel,
  chooseRoute,
  continueRoute,
  economicConfig,
  emptyLoop,
  HISTORY_SHRINK,
  hasRoutedDecision,
  historyCompatible,
  invalidateChangedRouteCheckpoint,
  isModelAllowed,
  isNativeFallback,
  isSameModel,
  learnFromReply,
  nativeFacts,
  observedMove,
  observeResponse,
  ownRoute,
  prepareLoop,
  resetHistory,
  samePhysicalModel,
  selectableModels,
  servesOneTurn,
  withHistoryCursor,
} from '../lib/route.mjs';
import { routeEvidence } from '../lib/route-evidence.mjs';
import { LINE_MODES, lineId, lineModeOf, lineOf, routeOf, showsLine } from '../lib/route-line.mjs';
import {
  compareModels,
  modelAlias,
  modelSpec,
  observedReplyUsd,
  SAVINGS_RESET_KEY,
  sessionCacheTtl,
  subagentCacheTtl,
  unpricedCause,
} from '../lib/savings.mjs';
import { sessionRefuses } from '../lib/session-policy.mjs';
import { sessionReport } from '../lib/session-report.mjs';
import { recordSpeed, speedRows } from '../lib/session-speed.mjs';
import {
  allSetups,
  checkSetups,
  describeSetup,
  readSavedSetups,
  sessionSetup,
  settingsOf,
  setupHides,
  setupLock,
  setupRecord,
  withSetup,
} from '../lib/setups.mjs';
import {
  addAgentReply,
  agentFrontmatter,
  classifiedAlias,
  coreModelOf,
  flushedAgent,
  moveOf,
  passReason,
  RESPAWN_WINDOW_MS,
  recordAgent,
  SPAWN_DEADLINE_MS,
  spawnPrompt,
  spawnRecord,
  typeRoute,
} from '../lib/subagents.mjs';
import { argumentHint, routerSuggestions } from '../lib/subcommands.mjs';
import { draftPatch, POLICY_ROWS, routeDraftOf, routingChanges } from '../lib/ui/model/draft.mjs';
import { keyHelpOf } from '../lib/ui/model/frame.mjs';
import { isGraphical, isNarrow } from '../lib/ui/tokens.mjs';
import { addPing, PERIOD_KEY, PERIODS, recordUsage, replyEntry } from '../lib/usage.mjs';
import {
  CLEARED_READINGS,
  continuationView,
  healthOf,
  initialView,
  responseMetrics,
  routeSnapshot,
  switchView,
} from '../lib/view.mjs';
import {
  holdWireEffort,
  holdWirePair,
  observedNativePair,
  takesEffortPerMessage,
  wireEffortSupported,
  wireHoldOf,
} from '../lib/wire-effort.mjs';

// The engine follows $ only into functions declared in this file, never across an import: every helper that takes $
// lives here, and the pure parts live in lib/.

const VIEW = { plugin: 'router', key: 'view' };
const LOOP = { plugin: 'router', key: 'loops' };
const INTENT = { ...LOOP, id: 'intent' };
// One record per route line placed, by its `$.ui.place` id: what its `Placed` row draws.
const LINES = { plugin: 'router', key: 'lines' };
const PANE = 'jev-router';
const PANE_TITLE = 'Router';
const BAND_DETAIL = 'band:detail';
// Whether and when a turn leaves a route line (lib/route-line.mjs), kept across sessions.
const ROUTE_LINE = 'route:line';
const MODE_PREFIX = 'mode:';
// When the toast for one reason routing cannot run last showed; the reason is appended.
const UNAVAILABLE_NOTICE_PREFIX = 'notice:unavailable:';
const UNAVAILABLE_NOTICE_INTERVAL_MS = 24 * 60 * 60 * 1000;
// The session's routing mode override (lib/modes.mjs), apart from its auto|manual MODE_PREFIX.
const ROUTING_MODE_PREFIX = 'routing-mode:';
// The setup the session uses (lib/setups.mjs); the saved setups themselves are one record per profile.
const SETUP_USE_PREFIX = 'setup-use:';
const isSet = (value) => /^(1|true|yes|on)$/i.test(String(value ?? '').trim());

// Claude Code runs one plugin's $.store calls one at a time, each reading the whole store file. A bulk read goes
// STORE_SLICE keys at a time, so a press or a turn's store call waits for one slice, not for the whole read.
const STORE_SLICE = 20;
// A named file's read gives up after this, or half the classifier's deadline when that is less.
const BRIEF_READ_MS = 500;
const NAMED_FILES_TRIED = 4;
// A person's own typed prompt. Only its named document counts as a brief the classifier may have missed.
const TYPED_ORIGINS = ['composer', 'bridge'];
// A slash command's own text, or the echo Claude Code makes of it: its file is never sent, though a document it names
// still counts as unread.
const COMMAND_PROMPT = /^\s*(?:<command-|\/[\w:-]+(?:\s|$))/;

/** The values of `keys`, in order, read STORE_SLICE at a time. */
async function getMany($, keys) {
  const values = [];
  for (let i = 0; i < keys.length; i += STORE_SLICE)
    values.push(...(await Promise.all(keys.slice(i, i + STORE_SLICE).map((key) => $.store.get(key)))));
  return values;
}

/** @typedef {import('../lib/ledger-fold.mjs').LedgerRead} LedgerRead */
/** @typedef {ReturnType<typeof readTrace> | ReturnType<typeof newTrace>} TraceRecord */
/**
 * @typedef {object} TraceHold
 * @property {string} sessionId
 * @property {string} key where the record is stored: the session's key, or its asideKey
 * @property {TraceRecord | null} record
 * @property {unknown} persisted
 * @property {number} lostWrites
 * @property {Set<string>} reasons
 * @property {Map<string, any>} turns
 * @property {number} nextTurn
 * @property {string | null} config
 * @property {{ events: object[], excludedEvents?: number } | null} controls
 * @property {{ bytes: number, at: number } | null} [measured] the store's bytes outside the trace records, and when
 * @property {{ record: TraceRecord, bytes: number } | null} [measuredRecord] `record`'s stored bytes
 */

/** A main turn an API error ended, with the count of re-runs it belongs to. @typedef {{ turnId: string, model: string, cause: string, interrupted?: boolean, reruns: { count: number } }} FailedTurn */

// Everything the hooks change between events, in one object `register()` creates and passes to its helpers. Module
// variables, not $.state: a reload starts them over, and the view is written through to $.state as it changes.
function createRouter(options) {
  return {
    options,
    initialized: false,
    sessionEpoch: 0,
    initializing: null,
    // router.json failed to load at this session's start: it is not read again before the next start.
    loadFailed: false,
    // The classifier options project or local settings set through `env`, read only from plugin options (settingOf).
    /** @type {Set<string>} */
    projectEnv: new Set(),
    config: loadConfig(),
    // Each turn's config, fixed at turn.start, so a pane save mid-turn does not change the turn.
    turnConfigs: new Map(),
    // Advice is not part of a store record. Each run and batch belongs to just one live session/turn.
    consultRunning: null,
    consultBatch: null,
    consultEarly: new Map(),
    consultAdvice: new Map(),
    consultContinuation: null,
    consultSerial: 0,
    consultAttempts: new Map(),
    consultStrengthNoticed: false,
    consultOpen: new Set(),
    consultPrompts: new Map(),
    // The main turns whose turn.complete runs and has not yet taken their decision rows: a failure row added meanwhile
    // goes out with them and the turn's end row.
    completing: new Set(),
    // One client per classifier, each with its own breaker and in-flight slot: a turn that started under one
    // classifier finishes with it, and its answer, failures or pause never land on another. Reviews and spawns have
    // clients of their own (reviewClientOf, spawnClientOf).
    clients: new Map(),
    prompts: new Map(),
    // The files each turn's prompt names, read from its full text, and the excerpt and digest sent of one (namedBrief),
    // with its path in the project; `untyped` when the prompt holds nothing a person typed. In memory only.
    turnFiles: new Map(),
    decisions: new Map(),
    // Where each turn's prompt came from (originKind), matched at turn.start: the submission running its prompt.submit
    // (`submitting`), else the oldest queued one with the turn's text (`origins`, queueOrigin).
    submitting: null,
    origins: [],
    turnOrigins: new Map(),
    // The session's active goal, the last prompt from a goal origin, clipped, `{ sessionId, text }`, in memory only;
    // and each progress turn's report (`progressNotes`), which the classifier reads as dialogue (progressInput).
    goal: null,
    goalTurnId: null,
    goalEpoch: 0,
    turnGoals: new Map(),
    progressNotes: new Map(),
    // Each turn's decision rows until turn.complete writes them, with the turn's end, to the session's record, held as
    // `{ sessionId, record }` once read (`decisionRecord`).
    turnDecisions: new Map(),
    // The route the last routed turn ran, to tell whether the next one moved it; null at a session's start.
    lastRoute: null,
    // The model of the last main request sent: the one an API error that ends the turn failed on (holdFailedModel).
    lastRequested: /** @type {string | null} */ (null),
    // The main conversation's last answered request while its cache may be kept warm, and the long tools running.
    warm: /** @type {Warm | null} */ (null),
    warmTools: new Set(),
    // Who a dialog may be waiting on, so that no ping goes out: the tools each subagent asked permission for, and the
    // count of MCP questions still open.
    permissionPauses: new Map(),
    elicitations: 0,
    warmMisses: 0,
    // When a ping last restarted a cache lifetime and for how many tokens, until a reply says so itself.
    renewed: /** @type {{ at: number, tokens: number, model: string } | null} */ (null),
    // The model hold that a turn's failed retry renewed, until a model answers (undoRenewedHold).
    renewedHold:
      /** @type {{turnId:string, key:string, was:import('../lib/failover.mjs').Hold, since:number} | null} */ (null),
    lastServedEffort: /** @type {{model:string, effort:string | number | null} | null} */ (null),
    // A person's prompt queued over a running turn (noteDelivery). Claude Code sends a new effort on the step that
    // carries it, so that step has no wire hold. `sdk` keeps the texts an SDK host queued: their rows name no origin.
    queued: {
      sdk: /** @type {string[]} */ ([]),
      delivered: false,
      step: /** @type {{turnId:string, index:number} | null} */ (null),
    },
    // The turn's last request with user input: what it sent, and to which model (holdWireEffort).
    firstEffort:
      /** @type {{sessionId:string, turnId:string, model:string, effort:string | number | null, attempt?:number, startupSpent?:boolean, suspended?:boolean} | null} */ (
        null
      ),
    // The latest main turn's id: `StopFailure` carries none, and its failure row belongs to that turn.
    mainTurnId: /** @type {string | null} */ (null),
    // The main turn whose API error held something, and the main turn that completed on an error: the engine raises
    // StopFailure and turn.complete in either order, so whichever comes second runs the turn again (rerunTurn). And
    // how many re-runs in a row were queued: a turn that ends any other way starts a new count, so a failure or a
    // rejected submit that belongs to the old one leaves the new one alone.
    failedTurn: /** @type {FailedTurn | null} */ (null),
    erroredTurn: /** @type {string | null} */ (null),
    reruns: { count: 0 },
    decisionRecord: null,
    trace: /** @type {TraceHold | null} */ (null),
    traceFreshSession: null,
    traceClearSession: null,
    traceStartedSession: null,
    traceFailures: 0,
    // The trace flush in progress (flushTraceLater), so flushes run one at a time and session.end waits for the last;
    // and the starts of flushes whose timer has not fired, which session.end runs at once.
    traceFlushing: /** @type {Promise<void> | null} */ (null),
    traceDue: /** @type {Set<() => void>} */ (new Set()),
    // The account holds a turn read (accountHoldsOf), by the accounts' names; null to read them again.
    accountHolds: /** @type {{ id: string, value: Record<string, import('../lib/failover.mjs').Hold> } | null} */ (
      null
    ),
    // The auto|manual mode this process last wrote or read for each session, so a turn does not write it again.
    storedModes: /** @type {Map<string, string>} */ (new Map()),
    // The `seen:` keys this process wrote (markSeen), one a session and day.
    seen: /** @type {Set<string>} */ (new Set()),
    // The read of the counts kept across sessions in progress (readLedgers), a refresh of them due from a timer
    // (refreshLedgersLater), and the pane's refresh (refreshPane).
    ledgerRead: /** @type {{ sessionId: string, read: Promise<{ patch: object, read: LedgerRead[] }> } | null} */ (
      null
    ),
    ledgerRefreshDue: false,
    // What the replies taught about each automatic cache (cache-model.mjs): kept here, read from the store at the start
    // and written at the end of a turn that learned something (flushLearned). One record for every session.
    learned: emptyLearned(),
    learnedDirty: false,
    // The checks of this session's records against the store in progress, by kind (checkOwn), and a fold chain
    // running (foldLater).
    ownChecks: /** @type {Map<string, Promise<void>>} */ (new Map()),
    folding: false,
    paneRefresh: /** @type {Promise<void> | null} */ (null),
    traceOperations: new Map(),
    // The surfaces that showed the unavailable toast this session, so an attach never repeats it on the same one.
    noticeSurfaces: new Set(),
    // Whether this session already said its auto catalog declares no capability, so it says it once.
    capabilityNoticed: false,
    pressureNoticed: false,
    /** @type {{ at: number, accounts: ReturnType<typeof parseQuota> } | null} */
    quota: null,
    projectNoticed: false,
    copiedNoticed: false,
    // The session start or surface attachment a notice can be drawn for; null before either.
    audience: /** @type {{ isInteractive: boolean, surface?: string | null } | null} */ (null),
    controllers: new Set(),
    turnControllers: new Map(),
    view: /** @type {Record<string, unknown> | null} */ (null),
    modes: new Map(),
    // Each session's routing mode override (null: none), as read from or written to the store.
    routingModes: new Map(),
    // The setup composed into `config` ({ name, patch, saved }), and the session's choice as last read or set.
    setup: /** @type {{ name: string, patch: any, saved: boolean } | null} */ (null),
    setupUse: /** @type {{ sessionId: string, name: string | null, retry?: boolean } | null} */ (null),
    project: null,
    projectWrite: /** @type {Promise<unknown> | null} */ (null),
    // The last of the session's routing commands (inSession), which the next one waits for.
    sessionChanges: /** @type {Promise<unknown>} */ (Promise.resolve()),
    projectUndo: null,
    // Each routed turn's activity record until turn.complete adds it to the stats, and the session's open run of
    // one activity, flushed to the store when it ends.
    turnActivities: new Map(),
    // Each turn's classifier review in flight or answered (reviewMidTurn): `{ controller, generation, observedUpTo, answer }`.
    reviews: new Map(),
    run: null,
    // The session and route watched after a cheaper move (advanceDown); else null.
    afterDown: null,
    // Counts every switch to routing off; a turn compares it with its own start to see routing went off meanwhile.
    offSwitches: 0,
    // Whether a person, not a plugin, ran the last `/model`: whose the next 'command' model switch is. A cancel raises
    // no event, so one leaves it set until a switch, a plugin's model change or a new session.
    modelTyped: false,
    // Each turn's routed replies (replyEntry) until turn.complete adds them to the session's usage record.
    turnUsage: new Map(),
    // The counts kept across sessions, by LEDGERS kind: this session's record (`own`, `{ sessionId, record }`), held
    // here so a refresh never reads it back from the store while a write of it is pending, and the sum of every other
    // session's (`others`), read on refresh. The view shows their sum.
    // `othersResetAt` is the reset marker the others were read under: a newer one means they are read again.
    ledgers: Object.fromEntries(
      Object.keys(LEDGERS).map((kind) => [kind, { own: null, others: null, othersResetAt: null }]),
    ),
    // Bumped by Reset activity stats, so a store write that read the counts before the reset skips.
    statsResets: 0,
    // The last reset (ms) any store read saw, for what a pane draws without a store read; null for none.
    resetAt: /** @type {number | null} */ (null),
    // Bumped by each pin press, and each pinned turn's count when its route was written: the pin is used up when the
    // first request goes out on that route, unless it was pressed again meanwhile.
    pinPresses: 0,
    intentWrites: 0,
    turnPins: new Map(),
    // Each spawned agent's record by agentId (spawnRecord, `running` between its steps and its turn's end), and when
    // each parent loop last finished an agent of a type, for respawns.
    agents: new Map(),
    finished: new Map(),
    // The request of each agent that a StopFailure, which names no model, is about (stepAgent).
    agentRequests: new Map(),
    // Main steps in flight, and the agent's hold clears they must merge into their own loop write (clearAgentHeld).
    mainInFlight: 0,
    mainSerial: 0,
    speed: null,
    // State reads are frozen. A hold added while a main step awaits its
    // reservation must block both the candidate and a held native fallback.
    newHolds: new Set(),
    agentClears: new Map(),
    // Each agent type's definition frontmatter by provider and type, read once per session (agentDefinition).
    definitions: new Map(),
  };
}

// A stored record this build cannot read, which a newer version may have written, is never written over or deleted by
// the recorder: the session's trace goes to a second key beside it.
const isUnreadableTrace = (raw) => raw !== undefined && !readTrace(raw);

// These writes share the main-turn lifecycle with decision rows. There is no background writer.
// Quota scans fail closed; the host has no transaction spanning scans, deletes and a set.
function traceFailed(router) {
  if (router.trace) {
    router.trace.lostWrites++;
    router.trace.reasons.add('recorder-error');
  } else router.traceFailures++;
}

async function ensureTrace($, router, e, turn, loop, loaded, fresh) {
  try {
    if (turn.config.routingEngine !== 'shadow' || router.config.routingEngine !== 'shadow') {
      if (router.trace) router.trace.reasons.add('mode-gap');
      return;
    }
    const sessionId = await $.session.id();
    if (router.trace?.sessionId === sessionId && router.trace.record) return;
    const previous = router.trace?.sessionId === sessionId ? router.trace : null;
    const at = Date.now();
    /** @type {TraceHold} */
    const held = {
      sessionId,
      key: `${TRACE_PREFIX}${sessionId}`,
      record: null,
      persisted: null,
      lostWrites: (previous?.lostWrites ?? 0) + router.traceFailures,
      reasons: new Set(previous?.reasons ?? []),
      turns: new Map(),
      nextTurn: 1,
      config: null,
      controls: null,
      measured: null,
      measuredRecord: null,
    };
    router.trace = held;
    router.traceFailures = 0;
    /** @type {TraceRecord | null} */
    let stored = null;
    try {
      let raw = await $.store.get(held.key);
      if (isUnreadableTrace(raw)) {
        held.key = asideKey(held.key);
        raw = await $.store.get(held.key);
      }
      stored = readTrace(raw);
      held.persisted = raw;
      // A reload or a resume lost what the earlier process still held, so a stored trace takes no more events: they
      // count as capped, and the turns before them stay usable.
      if (stored) held.record = { ...stored, active: true, capped: stored.capped ?? { at, turns: 0, events: 0 } };
      else if (raw !== undefined || held.key !== `${TRACE_PREFIX}${sessionId}`)
        held.reasons.add(loaded ? 'reload' : 'resume');
    } catch {
      held.lostWrites++;
      held.reasons.add('lost-write');
    }
    let freshHistory = false;
    if (fresh && e.index === 0 && !loaded && held.persisted === undefined) {
      // API history is normalized for this request; startup reminders are user rows, not prior assistant work.
      const messages = await transcript($);
      freshHistory =
        Array.isArray(messages) &&
        messages.length > 0 &&
        messages.every(
          (message) =>
            message?.role === 'user' &&
            Array.isArray(message.content) &&
            message.content.length > 0 &&
            message.content.every((block) => block && typeof block.type === 'string' && block.type.length > 0),
        );
    }
    // A restored record is capped, so it keeps its turns however full it is.
    if (!stored) {
      if (!freshHistory) held.reasons.add('mid-session');
      held.record = newTrace(at, { configured: turn.configured, config: turn.config, loop }, [...held.reasons]);
      if (storedBytes(held.record) > TRACE_SESSION_BYTES - 1024) {
        held.record = {
          version: TRACE_VERSION,
          startedAt: at,
          updatedAt: at,
          active: true,
          incomplete: ['mid-session', 'store-guard'],
          lostWrites: 0,
          capped: { at, turns: 0, events: 0 },
          events: [],
        };
        held.reasons.add('store-guard');
      }
    }
    held.config = JSON.stringify({ configured: traceConfig(turn.configured), config: traceConfig(turn.config) });
  } catch {
    traceFailed(router);
  }
}

function traceTurn(router, e) {
  const held = router.trace;
  if (!held) return null;
  if (!held.turns.has(e.turnId)) held.turns.set(e.turnId, { number: held.nextTurn++, buffer: null });
  return held.turns.get(e.turnId);
}

function addTrace(router, e, event) {
  try {
    const held = router.trace;
    if (!held || router.config.routingEngine !== 'shadow') return;
    const turn = traceTurn(router, e);
    if (held.record.capped || turn.buffer?.excludedEvents) {
      turn.buffer = { events: [], bytes: 2, excludedEvents: (turn.buffer?.excludedEvents ?? 0) + 1 };
      return;
    }
    // Measured once per turn: the record changes only when a turn's flush appends to it.
    if (held.measuredRecord?.record !== held.record)
      held.measuredRecord = { record: held.record, bytes: storedBytes(held.record) };
    const remaining = Math.max(0, TRACE_SESSION_BYTES - held.measuredRecord.bytes - 1024);
    turn.buffer = bufferTrace(turn.buffer, { ...event, turn: turn.number, index: e.index }, remaining);
  } catch {
    traceFailed(router);
  }
}

/** @param {any[] | null} messages */
function traceOp(router, e, cfg, kind, input, selected, messages = null) {
  try {
    if (cfg.routingEngine !== 'shadow' || !router.trace || router.config.routingEngine !== 'shadow') return;
    if (router.trace.record.capped || traceTurn(router, e).buffer?.excludedEvents) return;
    const operations = router.traceOperations.get(e.turnId) ?? [];
    operations.push(
      traceOperation(
        kind,
        input.now ?? Date.now(),
        {
          ...input,
          wireHold: wireHoldFor(router, cfg, e),
          taskProgress: messages ? progressEvidence(messages) : null,
          cursorUsed: Boolean(messages && selected?.historyCursor === messages.length),
        },
        selected,
      ),
    );
    router.traceOperations.set(e.turnId, operations);
  } catch {
    traceFailed(router);
  }
}

function traceRequest(router, e, turn, request, mode, loop) {
  try {
    if (turn.config.routingEngine !== 'shadow' || router.config.routingEngine !== 'shadow' || !router.trace) return;
    const cfg = { configured: traceConfig(turn.configured), config: traceConfig(turn.config) };
    const fingerprint = JSON.stringify(cfg);
    if (router.trace.config !== fingerprint) {
      addTrace(router, e, { type: 'config', at: Date.now(), ...cfg });
      router.trace.config = fingerprint;
    }
    if (router.trace.controls) {
      const controls = router.trace.controls;
      router.trace.controls = null;
      if (controls.excludedEvents) {
        const active = traceTurn(router, e);
        active.buffer = {
          events: [],
          bytes: 2,
          excludedEvents: controls.excludedEvents + (active.buffer?.events.length ?? 0),
        };
      } else for (const event of controls.events) addTrace(router, e, event);
    }
    addTrace(router, e, {
      type: 'request',
      at: Date.now(),
      model: request.model,
      effort: request.effort,
      engineModel: e.model,
      engineEffort: e.effort,
      mode,
      messageCount: e.messageCount,
      ...(carriesInput(router, e) ? { queued: true } : {}),
      reviewedAt: loop.reviewedAt,
      observedFrom: loop.observedFrom,
      operations: router.traceOperations.get(e.turnId) ?? [],
    });
    router.traceOperations.delete(e.turnId);
  } catch {
    traceFailed(router);
  }
}

function recordTraceResponse(router, e, request, response, ttl, at) {
  try {
    addTrace(router, e, traceResponse(at, request, response, ttl));
  } catch {
    traceFailed(router);
  }
}

function traceReset(router, event) {
  try {
    router.trace.controls = bufferTrace(router.trace.controls, event, 4096);
  } catch {
    traceFailed(router);
  }
}

function traceControl(router) {
  try {
    if (router.config.routingEngine !== 'shadow' || !router.trace) return;
    const view = router.view;
    const event = {
      type: 'control',
      at: Date.now(),
      mode: view?.routingMode,
      pin: view?.pendingPin,
      enabled: view?.mode !== 'manual',
    };
    router.trace.controls = bufferTrace(router.trace.controls, event, 4096);
  } catch {
    traceFailed(router);
  }
}

// What a flush adds to the held record: the turn's events, and at session end the controls no request followed.
function pendingTrace(held, turn, ending) {
  const events = settleTrace(turn?.buffer?.events ?? []);
  const controls = ending && held.controls && !held.controls.excludedEvents ? held.controls.events : [];
  return {
    events: [...events, ...controls],
    excludedEvents: turn?.buffer?.excludedEvents ?? held.controls?.excludedEvents ?? 0,
    // `held.turns` holds the turns that have not completed (flushTraceLater takes a completed one).
    openTurn: Math.min(...[...held.turns.values()].map((open) => open.number)),
  };
}

// The record takes the turn in memory before it is written, and each write holds the whole record, so a refused or
// failed write loses nothing: a later flush writes it, and until then the stored prefix stays usable. Nothing from
// before the last reset is kept: a turn whose flush waited across a reset in another session keeps only what came
// after it.
function appendHeld(held, { events, excludedEvents, openTurn }, at, resetAt) {
  held.record = appendTrace(
    held.record,
    events.filter((event) => !(Number.isFinite(resetAt) && event.at < resetAt)),
    at,
    { lostWrites: held.lostWrites, reasons: [...held.reasons], excludedEvents, openTurn },
  );
  held.lostWrites = 0;
  held.reasons.clear();
}

// A record begun before the last reset is history it deleted: the session starts over, unusable.
function restartHeld(held, at, resetAt) {
  if (!Number.isFinite(resetAt) || held.record.startedAt >= resetAt) return;
  held.record = {
    version: TRACE_VERSION,
    startedAt: at,
    updatedAt: at,
    active: true,
    incomplete: ['reset', 'mid-session'],
    lostWrites: 0,
    capped: null,
    events: [],
  };
  held.persisted = undefined;
  held.reasons.add('reset');
}

// Takes in a stored record this process did not write.
function mergeHeld(held, key, raw, resetAt) {
  if (isUnreadableTrace(raw)) throw new Error('conflict');
  // A record gone from the store was evicted to make room, not written by another: the held one is written again. A
  // stored trace from before the last reset is history it deleted, though another session's background delete may not
  // have reached it yet: it is written over, never merged back.
  if (raw === undefined || (Number.isFinite(resetAt) && !startedSince(raw, resetAt))) return;
  if (JSON.stringify(raw) === JSON.stringify(held.persisted)) return;
  held.reasons.add('conflict');
  held.record = mergeTraceExport(null, [
    [key, held.record],
    [key, raw],
  ]).sessions[sessionKey(key)];
  held.persisted = raw;
}

function commitHeld(held, record, stored, ending) {
  held.record = record;
  held.persisted = stored;
  // Sized here, after the turn, so the next turn's first event does not pack the whole record to learn it.
  held.measuredRecord = { record, bytes: traceBytes(stored) };
  if (ending) held.controls = null;
}

const measuredAs = (held, bytes, at) => Object.assign(held, { measured: { bytes, at } });

// `captured`: a completed turn flushTraceLater took when the turn ended, written even after the engine left shadow.
async function flushTrace($, router, turnId = null, ending = false, captured = null) {
  try {
    const held = router.trace;
    if (!held || (router.config.routingEngine !== 'shadow' && !captured)) return;
    const turn = captured ?? held.turns.get(turnId);
    held.turns.delete(turnId);
    const at = Date.now();
    const pending = pendingTrace(held, turn, ending);
    let resetAt;
    let appended = false;
    const append = () => {
      if (appended) return;
      appended = true;
      try {
        appendHeld(held, pending, at, resetAt);
      } catch {
        // The turn is lost: the record is marked at once, so no write can show a usable trace with a hole in it.
        held.lostWrites++;
        held.reasons.add('recorder-error');
        appendHeld(held, { ...pending, events: [], excludedEvents: 0 }, at, resetAt);
      }
    };
    try {
      // Only the trace records are read each time; the rest of the store is measured now and then (measureStore).
      const keys = await $.store.keys();
      let traces = await readTraces($, keys);
      if (traces.some(([, value]) => value === undefined)) throw new Error('store-guard');
      const traceTotal = traceBytes(Object.fromEntries(traces));
      const { measured } = held;
      if (
        !measured ||
        at - measured.at > TRACE_MEASURE_MS ||
        measured.bytes + traceTotal > TRACE_STORE_BYTES - TRACE_MEASURE_MARGIN
      )
        measuredAs(held, await measureStore($, keys), at);
      const otherBytes = held.measured?.bytes ?? 0;
      if (otherBytes + traceTotal > TRACE_STORE_BYTES) throw new Error('store-guard');
      resetAt = await $.store.get(SAVINGS_RESET_KEY);
      restartHeld(held, at, resetAt);
      let { key } = held;
      // It turned unreadable while the session recorded: what is held goes beside it.
      const own = `${TRACE_PREFIX}${held.sessionId}`;
      if (key === own && isUnreadableTrace(traces.find(([name]) => name === own)?.[1])) {
        key = held.key = asideKey(own);
        held.persisted = undefined;
        held.reasons.add('conflict');
      }
      mergeHeld(held, key, traces.find(([name]) => name === key)?.[1], resetAt);
      append();
      const candidate = { ...held.record, active: !ending };
      const stored = storedTrace(candidate);
      for (const victim of traceVictims(traces, at, key, stored)) {
        const previous = traces.find(([name]) => name === victim)?.[1];
        const current = await $.store.get(victim);
        if (
          readTrace(current) &&
          JSON.stringify(current) === JSON.stringify(previous) &&
          !(current.active && at - current.updatedAt <= TRACE_ACTIVE_MS)
        )
          await $.store.delete(victim);
      }
      // Read the traces again after eviction: missing/unreadable values never become a quota undercount.
      traces = await readTraces($, await $.store.keys());
      if (traces.some(([, value]) => value === undefined) || !traceAdmission(traces, key, stored, otherBytes))
        throw new Error('store-guard');
      await $.store.set(key, stored);
      commitHeld(held, candidate, stored, ending);
    } catch (error) {
      if (/** @type {Error} */ (error).message === 'conflict') held.reasons.add('conflict');
      append();
    }
  } catch {
    traceFailed(router);
  }
}

// The trace records of `keys`, read.
const readTraces = ($, keys) =>
  Promise.all(keys.filter((key) => isTraceKey(key)).map(async (key) => [key, await $.store.get(key)]));

// The shared-store guard needs the bytes of every record, but each store read waits behind every other store call of
// the router and reads the whole file: the records outside the traces are measured once per session, again when the
// figure is older than TRACE_MEASURE_MS, and again whenever the guard would be within TRACE_MEASURE_MARGIN of its
// limit, so a store that shrank lets traces back at once.
const TRACE_MEASURE_MS = 15 * 60 * 1000;
const TRACE_MEASURE_MARGIN = 256 * 1024;

// The bytes of the records of `keys` outside the traces. A record deleted since the listing counts nothing; one that
// cannot be read throws. A `seen:` key is not read: what it holds is always `true`.
async function measureStore($, keys) {
  const names = keys.filter((key) => !isTraceKey(key) && !isSeenKey(key));
  const values = await getMany($, names);
  const bytesOf = (key, value) => traceBytes(key) + traceBytes(value) + 2;
  const seen = keys.filter(isSeenKey).reduce((bytes, key) => bytes + bytesOf(key, true), 2);
  return values.reduce((bytes, value, i) => (value === undefined ? bytes : bytes + bytesOf(names[i], value)), seen);
}

// A turn's trace is written after the turn, from a timer, one flush at a time: the next prompt does not wait on it.
// The flush joins the queue at once, so session.end, which starts any whose timer has not fired, waits for it.
function flushTraceLater($, router, turnId) {
  // The turn is taken now: a switch away from shadow before the flush clears what the trace holds.
  const turn = router.trace?.turns.get(turnId) ?? null;
  router.trace?.turns.delete(turnId);
  /** @type {() => void} */
  let start = () => {};
  const due = new Promise((resolve) => {
    start = () => resolve(undefined);
  });
  router.traceDue.add(start);
  const flushed = (router.traceFlushing ?? Promise.resolve())
    .then(() => due)
    .then(() => flushTrace($, router, turnId, false, turn));
  router.traceFlushing = flushed;
  $.clock.after(0, () => {
    router.traceDue.delete(start);
    start();
    return flushed;
  });
}

// The queued trace flushes started at once and awaited (flushTraceLater): what completed turns hold is written.
async function drainTraces(router) {
  for (const start of router.traceDue) start();
  router.traceDue.clear();
  await router.traceFlushing?.catch(() => {});
}

async function exportTraces($, router) {
  try {
    // The turns that completed are written first, so the export ends at the last of them.
    await drainTraces(router);
    const keys = (await $.store.keys()).filter((key) => isTraceKey(key));
    const resetAt = await $.store.get(SAVINGS_RESET_KEY);
    // A trace from before the last reset is history Delete history removed, though its background delete may not have
    // run yet.
    const retained = (await Promise.all(keys.map(async (key) => [key, await $.store.get(key)]))).filter(
      ([, value]) => value !== undefined && (!Number.isFinite(resetAt) || startedSince(value, resetAt)),
    );
    const entries = retained.filter(([, value]) => readTrace(value));
    const skipped = retained.length - entries.length;
    if (!router.config.nativePath) throw new Error('profile unavailable');
    const root = router.config.nativePath.slice(
      0,
      Math.max(router.config.nativePath.lastIndexOf('/'), router.config.nativePath.lastIndexOf('\\')),
    );
    let path = `${root}/router-traces.json`;
    if ((await $.fs.exists(path)) && (await $.fs.stat(path)).isLink) throw new Error('linked export');
    const previous = (await $.fs.exists(path)) ? JSON.parse(await $.fs.read(path)) : null;
    let merged = storedTraceExport(mergeTraceExport(previous, entries, resetAt));
    if (traceBytes(merged) > TRACE_EXPORT_BYTES) {
      path = `${root}/router-traces-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
      if ((await $.fs.exists(path)) && (await $.fs.stat(path)).isLink) throw new Error('linked export');
      const prior = (await $.fs.exists(path)) ? JSON.parse(await $.fs.read(path)) : null;
      merged = storedTraceExport(mergeTraceExport(prior, entries, resetAt));
    }
    if (traceBytes(merged) > TRACE_EXPORT_BYTES) return 'Trace export exceeds the file budget; no file changed.';
    await $.fs.write(path, JSON.stringify(merged));
    const skippedNote = skipped ? ` Skipped ${skipped} unreadable trace ${skipped === 1 ? 'record' : 'records'}.` : '';
    return `Exported ${Object.keys(merged.sessions).length} retained trace sessions to ${path}.${skippedNote}`;
  } catch {
    return 'Trace export failed; retained traces and existing exports were not intentionally removed.';
  }
}

function clientOf(router, id) {
  if (!router.clients.has(id)) router.clients.set(id, new ClassifierClient({ now: Date.now }));
  return router.clients.get(id);
}

// The mid-turn review's classifier client: an in-flight slot of its own, since a review's HTTP call cannot be aborted
// and outlives the turn that asked it; on the turn's client it would answer the next turn's decision `busy`.
function reviewClientOf(router, id) {
  const key = `review:${id}`;
  if (!router.clients.has(key)) router.clients.set(key, new ClassifierClient({ now: Date.now }));
  return router.clients.get(key);
}

// `router.view` is a write-through cache of $.state, because state reads are frozen within one dispatch.
function intentPayload(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (TIERS.includes(value.pendingPin) && value.pendingEffort === null)
    return { pendingPin: value.pendingPin, pendingEffort: null };
  const effort = value.pendingEffort;
  const safe = (text) =>
    typeof text === 'string' && text.length > 0 && text.length <= 128 && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text);
  if (
    value.pendingPin !== null ||
    !effort ||
    !safe(effort.model) ||
    !safe(effort.id) ||
    !EFFORTS.includes(effort.from) ||
    !EFFORTS.includes(effort.effort) ||
    !['disabled', 'separate', 'unknown', 'shared'].includes(effort.cache)
  )
    return null;
  return {
    pendingPin: null,
    pendingEffort: {
      model: effort.model,
      id: effort.id,
      from: effort.from,
      effort: effort.effort,
      cache: effort.cache,
    },
  };
}

async function readView($, router) {
  const generation = router.pinPresses;
  const view = (await $.state.get(VIEW)).value ?? router.view ?? initialView(await $.session.model());
  const receipt = await $.state.get(INTENT).catch(() => null);
  if (!receipt) return { ...view, intentUnverified: true, intentReadGeneration: generation };
  const payload = intentPayload(receipt.value);
  const legacy = receipt.value === true && receipt.version === view.intentVersion;
  const pending = payload ?? (legacy || (receipt.version === 0 && !view.intentVersion) ? view : null);
  if (!pending?.pendingPin && !pending?.pendingEffort)
    return {
      ...view,
      pendingPin: null,
      pendingEffort: null,
      intentVersion: null,
      intentUnverified: false,
      intentReadGeneration: generation,
    };
  const loop = await $.state.get({ ...LOOP, id: 'main' }).catch(() => null);
  if (loop?.value?.attemptedIntent === receipt.version)
    return {
      ...view,
      pendingPin: null,
      pendingEffort: null,
      intentVersion: null,
      intentUnverified: false,
      intentReadGeneration: generation,
    };
  return {
    ...view,
    pendingPin: pending.pendingPin ?? null,
    pendingEffort: pending.pendingEffort ?? null,
    intentVersion: receipt.version,
    intentUnverified: !loop,
    intentReadGeneration: generation,
  };
}

// The session's mode as held or saved: null when none is saved, undefined when the store cannot be read. Only a saved
// mode is cached: the engine can draw the band before session.start, and a cached fallback from that render would
// override the start rule.
async function savedMode($, router) {
  const sessionId = await $.session.id();
  // Every session reads its mode at its start and in each turn, so this one place names a session at work.
  markSeen($, router, sessionId);
  if (router.modes.has(sessionId)) return router.modes.get(sessionId);
  let saved;
  try {
    saved = await $.store.get(`${MODE_PREFIX}${sessionId}`);
  } catch {
    return undefined;
  }
  if (saved !== 'manual' && saved !== 'auto') return null;
  router.modes.set(sessionId, saved);
  router.storedModes.set(sessionId, saved);
  return saved;
}

// Names a session as at work today (seenKey), so a start's pruning leaves its saved choices. The choices themselves are
// not written again: a write of its own made meanwhile would be lost. From a timer, as a draw reads choices too.
function markSeen($, router, sessionId) {
  const key = seenKey(sessionId, Date.now());
  if (router.seen.has(key)) return;
  router.seen.add(key);
  $.clock.after(0, () => $.store.set(key, true).catch(() => router.seen.delete(key)));
}

// Whether the session's model, or `model`, chooses the real model itself (`selfRouted`): routing is off while it does.
// This is never saved, so the choice to route or not stays the person's.
async function routesItself($, router, model) {
  const patterns = router.config?.selfRouted ?? [];
  return patterns.length > 0 && isSelfRouted(patterns, model ?? (await $.session.model()));
}

// A store that cannot be read gives `fallback`, as no saved mode does: one failed read never turns routing off.
async function modeOf($, router, fallback = /** @type {string | null} */ ('auto')) {
  if (await routesItself($, router)) return 'manual';
  return (await savedMode($, router)) ?? fallback;
}

// A saved preference wins. A fresh auto-engine session starts on for any catalog model; table/shadow require a tier
// route or, with activity routing on, an activity override. Other models start with routing off. A mode the store could
// not give is not held, so a later read can still find the saved one.
async function startMode($, router, model) {
  const listed =
    router.config.routingEngine === 'auto'
      ? Object.values(router.config.models).some((spec) => isSameModel(spec.id, model))
      : cellForModel(router.config, model) !== null;
  const saved = await savedMode($, router);
  const mode = saved ?? (listed ? 'auto' : 'manual');
  if (saved !== undefined) router.modes.set(await $.session.id(), mode);
  return mode;
}

// A fresh Manual start on a non-tier model gets a reason the band can show; a saved mode carries none.
async function startView($, router, model) {
  if (await routesItself($, router, model)) return { mode: 'manual', forcedOff: true };
  const fresh = (await savedMode($, router)) == null;
  const mode = await startMode($, router, model);
  return fresh && mode === 'manual' ? { mode, reason: NOT_A_TIER_REASON } : { mode };
}

// The Usage tab's period as last chosen in any session; Session when none was or the store cannot be read.
async function periodOf($) {
  const saved = await $.store.get(PERIOD_KEY).catch(() => null);
  return PERIODS.includes(saved) ? saved : 'session';
}

async function rememberMode($, mode) {
  try {
    await $.store.set(`${MODE_PREFIX}${await $.session.id()}`, mode);
    return true;
  } catch {
    return false;
  }
}

// The mode each of the project's and profile's layers sets.
const projectModes = (project) => ({
  preference: project?.preference.record?.patch.mode,
  local: project?.localMode,
  project: project?.sharedMode,
  profile: project?.profileMode,
});

// The routing mode a turn starts with and where it comes from. A store that cannot be read counts as no override.
async function routingModeOf($, router) {
  const { project, setup } = router;
  // Read with the config it goes with, before the first await: a switch meanwhile gives the next turn both.
  const active = { setup: setup?.patch.mode, ...projectModes(project) };
  const sessionId = await $.session.id();
  if (!router.routingModes.has(sessionId)) {
    const saved = await $.store.get(`${ROUTING_MODE_PREFIX}${sessionId}`).catch(() => null);
    router.routingModes.set(sessionId, ROUTING_MODES.includes(saved) ? saved : null);
  }
  const routingMode = resolveRoutingMode({ ...active, session: router.routingModes.get(sessionId) });
  return routingMode.source === 'setup' ? { ...routingMode, setup: setup.name } : routingMode;
}

// The prompt footer's word for the router: paused or broken routing, or a routing mode other than balanced, which
// changes what every routed turn costs. Null for none.
async function footerLabel($, router, view, short) {
  if (view.phase === 'unavailable') return 'routing unavailable';
  if ((await modeOf($, router, view.mode)) === 'manual') return 'routing off';
  const { routingMode, setup } = view;
  // A setup is named whenever it is in use, and the mode beside it when the setup did not set it.
  const changed = routingMode && (routingMode.mode !== 'balanced' || (setup && routingMode.source === 'session'));
  // A narrow footer has no row to spare: the mode's name alone stays beside Claude Code's own words.
  const words = () => (short ? routingMode.mode : `${routingMode.mode} mode (${routingMode.source})`);
  const mode = changed && routingMode.source !== 'setup' ? words() : null;
  return [setup ? `setup ${setup}` : null, mode].filter(Boolean).join(', ') || null;
}

const sameMode = (a, b) => a?.mode === b?.mode && a?.source === b?.source && a?.setup === b?.setup;

// A turn's configs when turn.start did not record them, as after a reload of the Mod mid-turn.
async function turnConfigOf($, router) {
  const configured = router.config;
  const routingMode = await routingModeOf($, router);
  return {
    config: configured.routingEngine === 'auto' ? { ...configured, routingMode } : applyMode(configured, routingMode),
    configured,
  };
}

// The turn routes on the configured routes as its routing mode moves them, fixed now so a change mid-turn waits for
// the next turn; a pin uses `configured` (decideTurn).
async function fixTurnConfig($, router, turnId, sessionEpoch) {
  await syncSetup($, router).catch(() => {});
  const turn = await turnConfigOf($, router);
  if (router.sessionEpoch !== sessionEpoch) return;
  router.turnConfigs.set(turnId, turn);
  const { routingMode } = turn.config;
  if (router.view && !sameMode(router.view.routingMode, routingMode)) await updateView($, router, { routingMode });
}

// `/router mode <mode|default>`: the session's override, kept for a resume of this session only. It changes the
// preferred route from the next turn; the route in use moves through the gates. No turn is aborted.
async function setRoutingMode($, router, value, sessionId) {
  const key = `${ROUTING_MODE_PREFIX}${sessionId}`;
  let saved = true;
  try {
    if (value === 'default') await $.store.delete(key);
    else await $.store.set(key, value);
  } catch {
    saved = false;
  }
  router.routingModes.set(sessionId, value === 'default' ? null : value);
  const routingMode = await routingModeOf($, router);
  await updateView($, router, { routingMode });
  if (router.config.routingEngine === 'shadow') traceControl(router);
  const unsaved =
    value === 'default'
      ? 'A resume of this session may bring the cleared mode back: the store could not be written.'
      : 'A resume of this session will not keep it: the store could not be written.';
  return [`Routing mode: ${modeLabel(routingMode)}, from the next turn.`, ...(saved ? [] : [unsaved])].join(' ');
}

function projectPath(dir, name) {
  const separator = dir.startsWith('/') ? '/' : '\\';
  return `${dir}${dir.endsWith(separator) ? '' : separator}${name}`;
}
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const digest = async (text) =>
  hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));

/** @param {string | null | undefined} path */
async function canonicalDirectory($, path) {
  if (!path) return null;
  const stat = await $.fs.stat(path, { resolve: true });
  return stat.kind === 'dir' && typeof stat.realPath === 'string' && stat.realPath ? stat.realPath : null;
}

// An existence probe can report false for both absence and denial (and for dangling links). Only a successful
// listing can establish absence after a failed stat on the floor; reject entries reported as links.
async function projectEntry($, parent, name) {
  try {
    return await $.fs.stat(projectPath(parent, name), { resolve: true });
  } catch (error) {
    if ((await $.fs.list(parent)).some((entry) => entry.name === name)) throw error;
    return null;
  }
}

async function projectScope($, profilePath, provider) {
  try {
    const [root, home, profile] = await Promise.all([
      canonicalDirectory($, await $.session.root()),
      canonicalDirectory($, await homeDir($)),
      canonicalDirectory($, profilePath),
    ]);
    if (!root || !home || !profile || root === home || root === profile) return null;
    const dir = projectPath(root, '.claude');
    const entry = await projectEntry($, root, '.claude').catch(() => undefined);
    if (entry === undefined)
      return { error: 'project .claude could not be verified; check its access and reload plugins' };
    if (entry?.realPath === profile) return null;
    if (entry?.isLink && !entry.realPath)
      return { error: 'project .claude is an unresolved symlink; remove it and reload plugins' };
    const id = JSON.stringify([root, profile, provider]);
    return {
      root,
      dir: entry ? dir : null,
      dirError: entry && (entry.isLink || entry.kind !== 'dir' || entry.realPath !== dir),
      localFile: providerFile(provider).replace(/\.json$/, '.local.json'),
      key: `project-routing:v1:${await digest(`key:${id}`)}`,
      identity: await digest(`identity:${id}`),
    };
  } catch {
    return null;
  }
}

async function readProjectFile($, scope, name, parse) {
  if (!scope?.dir) return { value: null, error: null };
  const label = `project .claude/${name}`;
  const recovery = 'edit or remove it and reload plugins';
  const ignored = (why) => ({ value: null, error: `${label} ${why}; ${recovery}` });
  if (scope.dirError) return ignored('is outside a regular, unlinked .claude directory');
  let text;
  try {
    const stat = await projectEntry($, scope.dir, name);
    if (!stat) return { value: null, error: null };
    const path = projectPath(scope.dir, name);
    if (stat.isLink) return ignored('is a symlink');
    if (stat.kind !== 'file' || stat.realPath !== path) return ignored('is not a regular file in the project scope');
    // The floor reads by path, so the link check is best effort if the filesystem changes before the read.
    text = await $.fs.read(path);
    if (typeof text !== 'string') return ignored('could not be read');
  } catch {
    return ignored('could not be read');
  }
  try {
    return { value: parse(text), error: null };
  } catch (error) {
    return ignored(
      error instanceof ProjectSettingError ? error.message : 'has invalid or unsupported routing settings',
    );
  }
}

async function projectPreference($, scope, base, adaptive) {
  if (!scope) return readRoutingPreference(undefined, '', base);
  try {
    const raw = await $.store.get(scope.key);
    return { ...readRoutingPreference(raw, scope.identity, base, adaptive), raw };
  } catch {
    return {
      record: null,
      config: base,
      resettable: false,
      error: 'project routing preferences could not be read. Check plugin storage and refresh',
    };
  }
}

async function readSetupRecord($, scope) {
  if (!scope) return { setups: {}, error: null, replaceable: false, unread: false };
  try {
    return { ...readSavedSetups(await $.store.get(scope.key), scope.identity), unread: false };
  } catch {
    const error = 'saved setups could not be read. Check plugin storage';
    return { setups: {}, error, replaceable: false, unread: true };
  }
}

// The setups saved for this profile folder and provider: two config folders can share one store file.
async function savedSetups($, profilePath, provider) {
  let scope = /** @type {{ key: string, identity: string } | null} */ (null);
  try {
    const profile = await canonicalDirectory($, profilePath);
    if (profile) {
      const id = JSON.stringify([profile, provider]);
      scope = {
        key: `setups:v1:${await digest(`setups-key:${id}`)}`,
        identity: await digest(`setups-identity:${id}`),
      };
    }
  } catch {}
  return { scope, ...(await readSetupRecord($, scope)) };
}

async function rereadSetups($, project) {
  const { scope, setups } = project.setups;
  const record = await readSetupRecord($, scope);
  // A read that failed says nothing about the setups: the ones read before stay, so the one in use does too.
  Object.assign(project, { setups: { scope, ...record, ...(record.unread ? { setups } : {}) } });
}

const setupsOf = (project) => allSetups(project.base.setups, project.setups.setups);

// What the pane, band and typeahead know of the setups.
const setupView = (router, project) => ({
  setup: router.setup?.name ?? null,
  setups: Object.keys(setupsOf(project)),
  savedSetups: Object.keys(project.setups.setups),
  setupsError: project.setups.error,
});

// The setup this session chose, read from the store once; a store that cannot be read counts as none for now.
async function chosenSetup($, router) {
  const sessionId = await $.session.id();
  if (router.setupUse?.sessionId === sessionId) return router.setupUse;
  let name;
  try {
    name = await $.store.get(`${SETUP_USE_PREFIX}${sessionId}`);
  } catch {
    return { sessionId, name: null };
  }
  const use = { sessionId, name: typeof name === 'string' ? name : null };
  Object.assign(router, { setupUse: use });
  return use;
}

// The project's layers with the session's setup on them. A setup that is gone or no longer fits is dropped, said once.
async function composeRouting($, router, project, preference) {
  const use = await chosenSetup($, router);
  const result = withSetup({ ...project, preference }, setupsOf(project), use.name);
  if (result.problem) {
    // Saved setups that could not be read may still hold it: the choice stays stored, and the next start reads it again.
    const { error } = project.setups;
    Object.assign(router, { setupUse: { ...use, name: null, retry: Boolean(error) } });
    if (!error) await $.store.delete(`${SETUP_USE_PREFIX}${use.sessionId}`).catch(() => {});
    $.ui.toast(
      maskProblem(`Setup ${use.name} ${error ? `is not available: ${error}` : result.problem}. Using the profile.`),
    );
  }
  return result;
}

async function loadProjectRouting($, { config, profile, userFile }, overlay) {
  const resolved = await projectScope($, profile, config.provider);
  const scope = resolved?.key ? resolved : null;
  const rated = (cfg) => applyEvidenceOverlay(applyBundledEvidence(cfg, userFile), overlay, userFile);
  const trusted = rated(config);
  const shared = await readProjectFile($, scope, 'router.json', readProjectMode);
  const sharedMode = shared.value?.mode ?? null;
  const inherited = sharedMode === null ? trusted : { ...trusted, mode: sharedMode };
  const local = await readProjectFile($, scope, scope?.localFile, (text) => {
    const patch = JSON.parse(text);
    const applied = applyRoutingPatch(inherited, patch);
    return { config: applied, mode: patch.mode ?? null, settings: Object.keys(patch) };
  });
  const base = local.value?.config ?? inherited;
  // Build both catalogs from the trusted profile, never from a project's routes or an already rated model. A session
  // with no project scope needs it too, for a saved setup that picks Auto.
  const adaptive = userFile?.autoPolicy
    ? null
    : { ...base, autoPolicy: 'episode', models: rated({ ...config, autoPolicy: 'episode' }).models };
  return {
    scope,
    base,
    adaptive,
    // What a copied-capability warning is judged from: the profile as loaded, before any rating.
    ratingSource: { config, userFile, overlay },
    sharedMode,
    profileMode: userFile?.mode ?? null,
    localMode: local.value?.mode ?? null,
    localNotice: scope && local.value ? projectFileNotice(scope.localFile, local.value.settings) : null,
    fileErrors: [
      resolved?.error,
      shared.error ?? (shared.value?.error && `${shared.value.error}; edit or remove it and reload plugins`),
      local.error,
    ].filter(Boolean),
    preference: await projectPreference($, scope, base, adaptive),
    setups: await savedSetups($, profile, config.provider),
  };
}

function projectRoutingView(project) {
  return {
    projectRoot: project.scope?.root ?? null,
    projectLocalFile: project.scope?.localFile ?? null,
    projectError: project.fileErrors.join(' · ') || null,
    projectPreferenceError: project.preference.error,
    projectClearDestination:
      project.preference.config.classifier !== project.base.classifier
        ? classifierDestination(activeClassifier(project.base).endpoint).text
        : null,
    canClearProject:
      project.preference.resettable &&
      Boolean(project.preference.error || Object.keys(project.preference.record?.patch ?? {}).length),
  };
}

// Candidate UI is a per-step draft. Only the final, authorized dispatch publishes it.
function choiceView($, router, wire, patch) {
  if (!wire) return updateView($, router, patch);
  wire.view = { ...wire.view, ...patch };
  return undefined;
}

async function updateView($, router, patch) {
  // Read the stored view only when none is held, and merge into whatever is held once it arrives: a patch applied
  // during that read stays.
  const stored = router.view ? null : await readView($, router);
  router.view = { ...(router.view ?? stored), ...patch };
  await $.state.set(VIEW, router.view);
}

// This session's record of `kind`, read from the store once per session (heldRecord), and the last reset (ms) from any
// session, read each time: a Reset in another session empties a record held from before it. The reset is kept in
// `router.resetAt` too, for what a pane draws without a store read.
async function ownRecord($, router, kind) {
  const spec = LEDGERS[kind];
  const held = router.ledgers[kind];
  const sessionId = await $.session.id();
  const resetAt = await $.store.get(SAVINGS_RESET_KEY);
  // biome-ignore lint/nursery/useAtomicUpdates: the newest read of the one marker wins; any order of reads is right
  router.resetAt = resetAt ?? null;
  if (held.own?.sessionId !== sessionId) {
    const stored = await $.store.get(`${spec.prefix}${sessionId}`);
    // Another call may have read it meanwhile and a turn added to it: that one stands.
    if (held.own?.sessionId !== sessionId) held.own = heldRecord(spec, sessionId, stored);
  }
  held.own.record = spec.afterReset(held.own.record, resetAt);
  return { own: held.own, resetAt };
}

// Deletes each of `keys`, unless `keep(value, key)` holds for its value read just before (no `keep`: no read). $.store
// has no conditional delete, so a write between that read and the delete is still lost; a key at a time keeps that
// window to one read. A failed read or delete leaves its key. Returns the keys deleted.
/**
 * @param {string[]} keys
 * @param {((value: unknown, key: string) => boolean) | null} [keep]
 * @returns {Promise<Set<string>>}
 */
async function deleteUnless($, keys, keep = null) {
  /** @type {Set<string>} */
  const deleted = new Set();
  for (const key of keys) {
    try {
      if (keep?.(await $.store.get(key), key)) continue;
      await $.store.delete(key);
      deleted.add(key);
    } catch {}
  }
  return deleted;
}

// Every other session's record of `kind` since the last reset, added up and held. `keys` is one $.store.keys() listing.
// Returns what it read, for a fold.
/** @returns {Promise<Pick<LedgerRead, 'entries' | 'absorbed'>>} */
async function readOthers($, router, kind, { sessionId, resetAt, keys }) {
  const { prefix, legacy, merge, prune, read } = LEDGERS[kind];
  const own = `${prefix}${sessionId}`;
  const names = keys.filter((key) => (key.startsWith(prefix) && key !== own) || key === legacy);
  const values = new Map((await getMany($, names)).map((value, i) => [names[i], value]));
  if (prune) {
    // An expired record holds nothing a period shows, a capped one only the oldest days; a session still running
    // writes its own again at its next turn. One its session wrote since stays, and counts as written.
    const gone = prune([...values], Date.now());
    const deleted = await deleteUnless($, [...gone], (current, key) => {
      const changed = JSON.stringify(current) !== JSON.stringify(values.get(key));
      if (changed) values.set(key, current);
      return changed;
    });
    for (const key of deleted) values.delete(key);
  }
  /** @type {Array<[string, unknown]>} */
  const entries = [...values];
  // A record an archive holds, left by a fold cut off before its delete, counts in the archive alone.
  const absorbed = absorbedKeys(entries, { prefix, read });
  const others = merge(
    entries.filter(([key]) => !absorbed.has(key)).map(([, value]) => withoutFolded(value)),
    resetAt,
  );
  router.ledgers[kind] = { ...router.ledgers[kind], others, othersResetAt: resetAt ?? null };
  return { entries, absorbed };
}

// This session's record of `kind` checked against the store right before its write (checkDue): its stored value and
// the archives of its kind, read fresh, as only an archive lists what it holds. A record a fold took, or one an archive
// holds, starts over (checkedHeld). A few reads; one check of a kind at a time, which every write of it shares. A
// failed check leaves the record as held: the write goes ahead, and the next write checks again.
function checkOwn($, router, kind) {
  if (!router.ownChecks.has(kind))
    router.ownChecks.set(
      kind,
      checkOwnNow($, router, kind)
        .catch(() => {})
        .finally(() => router.ownChecks.delete(kind)),
    );
  return router.ownChecks.get(kind);
}

async function checkOwnNow($, router, kind) {
  const held = router.ledgers[kind].own;
  const { prefix, read } = LEDGERS[kind];
  const own = `${prefix}${held.sessionId}`;
  const keys = await $.store.keys();
  const resetAt = await $.store.get(SAVINGS_RESET_KEY);
  const archives = keys.filter((key) => key.startsWith(archiveKey(prefix, '')));
  const values = await getMany($, [...archives, own]);
  const value = keys.includes(own) ? values.at(-1) : undefined;
  const entries = [...archives.map((key, i) => /** @type {[string, unknown]} */ ([key, values[i]])), [own, value]];
  const absorbed = value !== undefined && absorbedKeys(entries, { prefix, read }).has(own);
  // A reset or another session replaced the held record meanwhile: that one is checked at its own write.
  if (router.ledgers[kind].own === held) Object.assign(held, checkedHeld(LEDGERS[kind], { value, absorbed, resetAt }));
}

// Claude Code runs one plugin's $.store calls one at a time, each reading the whole store file, and a delete writes it
// again: a fold in one go held every other store call (a pane's draw, a turn's records) for seconds. It goes a chunk at
// a time (foldChunks), FOLD_PAUSE_MS apart, from a timer.
const FOLD_PAUSE_MS = 1000;

// Folds `chunks` (foldChunks) one at a time into this session's archive of each kind, while this session holds the
// lease. A chunk with `drop` deletes keys: with `held`, records an archive already holds, each only if unchanged since
// read; without, keys nothing reads. `done`: the records this chain saw deleted, which archives stop listing
// (archiveValue). The chain stops at a Reset in this session.
function foldLater($, router, chunks, sessionId, resets = router.statsResets, done = new Set()) {
  const [chunk, ...rest] = chunks;
  if (!chunk || router.statsResets !== resets) {
    endFold($, router, sessionId);
    return;
  }
  $.clock.after(FOLD_PAUSE_MS, async () => {
    try {
      if (router.statsResets !== resets || !(await renewFoldLease($, sessionId))) {
        endFold($, router, sessionId);
        return;
      }
      if (chunk.stillDead) {
        for (const key of chunk.drop) if (await chunk.stillDead(key)) await deleteUnless($, [key]);
      } else if (chunk.drop) {
        const changed =
          chunk.held && ((current, key) => JSON.stringify(current) !== JSON.stringify(chunk.held.get(key)));
        for (const key of await deleteUnless($, chunk.drop, changed)) done.add(key);
      } else await foldChunk($, chunk, archiveKey(LEDGERS[chunk.kind].prefix, sessionId), done);
      foldLater($, router, rest, sessionId, resets, done);
    } catch {
      endFold($, router, sessionId);
    }
  });
}

// A fold chain's end: the lease goes back, and this process may fold again.
function endFold($, router, sessionId) {
  router.folding = false;
  releaseFoldLease($, sessionId).catch(() => {});
}

// One chunk of a kind's settled records folded into `own`, this session's archive of the kind. Each record is read
// again first, as in readOthers: one its session wrote since stays out. The archive is written before the records are
// deleted and lists them until their deletes are seen to finish, so a reader in between, or after a fold cut off,
// counts each record once; the sums do not move, as the archive adds up to what it replaces.
async function foldChunk($, chunk, own, done) {
  const { prefix, read } = LEDGERS[chunk.kind];
  const current = await Promise.all(chunk.keys.map((key) => $.store.get(key)));
  // The archives as they stand now: another start may have folded a record of this chunk since it was planned, and
  // been cut off before its delete; that record is the other archive's.
  const listing = await $.store.keys();
  const archiveKeys = listing.filter((key) => key.startsWith(archiveKey(prefix, '')));
  const archives = await getMany($, archiveKeys);
  const held = absorbedKeys(
    [
      ...archiveKeys.map((key, i) => /** @type {[string, unknown]} */ ([key, archives[i]])),
      ...chunk.keys.map((key, i) => /** @type {[string, unknown]} */ ([key, current[i]])),
    ],
    { prefix, read },
  );
  // An undated record folds while its session is done (settledSessions): its usage record read again, as the session
  // may have resumed since the read that planned the fold. A usage record gone since was folded, by this chain first.
  const dated = Boolean(LEDGERS[chunk.kind].dated);
  const sessionOf = (key) => (key.startsWith(prefix) ? key.slice(prefix.length) : null);
  const ids = dated ? [] : chunk.keys.map(sessionOf).filter((id) => id !== null);
  const usageKeys = ids.map((id) => `${LEDGERS.usage.prefix}${id}`);
  const usage = await getMany($, usageKeys);
  const finished = settledSessions(
    usageKeys.map((key, i) => /** @type {[string, unknown]} */ ([key, usage[i]])),
    { prefix: LEDGERS.usage.prefix, read: LEDGERS.usage.read, now: Date.now() },
  );
  const gone = new Set(ids.filter((_, i) => usage[i] === undefined));
  const settled = (key) => {
    const id = sessionOf(key);
    return dated || id === null || finished.has(id) || gone.has(id);
  };
  const keys = chunk.keys.filter(
    (key, i) => !held.has(key) && settled(key) && JSON.stringify(current[i]) === JSON.stringify(chunk.held.get(key)),
  );
  if (!keys.length) return;
  const values = keys.map((key) => current[chunk.keys.indexOf(key)]);
  const archive = archives[archiveKeys.indexOf(own)];
  await $.store.set(
    own,
    archiveValue(LEDGERS[chunk.kind], {
      archive,
      keys,
      values,
      resetAt: chunk.resetAt,
      now: Date.now(),
      present: chunk.present,
      done,
    }),
  );
  const deletes = await Promise.allSettled(keys.map((key) => $.store.delete(key)));
  deletes.forEach((one, i) => {
    if (one.status === 'fulfilled') done.add(keys[i]);
  });
}

// Only one session folds at a time: two folding the same record would each keep it in their archive. A session claims
// the lease and renews it before each chunk, folding only while it is still its own, so a start that claimed it
// meanwhile wins. A lease older than FOLD_LEASE_MS is a session that stopped while folding.
const FOLD_LEASE = 'ledger:fold:v1';
const FOLD_LEASE_MS = 2 * 60 * 1000;

async function claimFoldLease($, sessionId) {
  const held = await $.store.get(FOLD_LEASE);
  if (held?.sessionId !== sessionId && Number.isFinite(held?.at) && Date.now() - held.at < FOLD_LEASE_MS) return false;
  await $.store.set(FOLD_LEASE, { sessionId, at: Date.now() });
  return true;
}

async function renewFoldLease($, sessionId) {
  if ((await $.store.get(FOLD_LEASE))?.sessionId !== sessionId) return false;
  await $.store.set(FOLD_LEASE, { sessionId, at: Date.now() });
  return true;
}

async function releaseFoldLease($, sessionId) {
  if ((await $.store.get(FOLD_LEASE))?.sessionId === sessionId) await $.store.delete(FOLD_LEASE);
}

// The view's sums of `kinds`, this session's record and the others', from what the router holds; a kind whose others
// were never read gives nothing.
// The replies of turns still running, in the view, so the band and the pane count them before the turn is recorded.
const liveUsage = (router) => [...router.turnUsage.values()].flat();

function ledgerView(router, kinds = LEDGER_KINDS) {
  // The running turns' replies always go with the usage sums: a turn moves from one to the other, so a view written
  // with only one of them would count it twice or miss it.
  const patch = { usageLive: liveUsage(router) };
  for (const kind of new Set([...kinds, 'usage'])) {
    const { others, own } = router.ledgers[kind];
    const { field, ownField, merge, empty } = LEDGERS[kind];
    if (!others) continue;
    patch[field] = merge([others, own?.record]);
    if (ownField) patch[ownField] = own?.record ?? empty();
  }
  return patch;
}

// Adds a turn to this session's record of `kind` (addTurn) and writes it. A record read before a Reset is never written
// back: the reset counter is compared after the reads. The record is added to in memory before the write, so a refresh
// during the write counts it once. True when the view may show the new sums: no reset ran meanwhile.
async function addToLedger($, router, kind, add, sessionId = /** @type {string | null} */ (null)) {
  const resets = router.statsResets;
  const { own, resetAt } = await ownRecord($, router, kind);
  if (sessionId !== null && own.sessionId !== sessionId) return false;
  const held = router.ledgers[kind];
  // The others' sums are only for the view, and reading them takes a store read per record: the turn writes its own
  // record without them. They are read from a timer when not yet read, or held from before a reset in another session
  // (a record from before 1.10.3 has no `since` to tell).
  if (!held.others || held.othersResetAt !== (resetAt ?? null)) refreshLedgersLater($, router);
  if (router.statsResets !== resets) return false;
  const key = `${LEDGERS[kind].prefix}${own.sessionId}`;
  // A stored record another session's fold may hold is checked right before the write (checkDue), so its counts are
  // never written beside an archive that holds them.
  if (checkDue(LEDGERS[kind], own, Date.now(), router.ledgers.usage.own)) await checkOwn($, router, kind);
  if (router.statsResets !== resets || router.ledgers[kind].own !== own) return false;
  const { patch, write } = addTurn(own, (record, at) => add(record, at, router.resetAt), Date.now());
  Object.assign(own, patch);
  if (write) {
    await $.store.set(key, write);
    own.stored = true;
  }
  return router.statsResets === resets;
}

// The counts kept across sessions for the view, read when the session starts and the pane opens: another session
// may have added to them. A failed read keeps what the view has; it never breaks a turn or a render. The sums are
// taken from the router after the reads, so a turn that finished meanwhile counts once; a Reset meanwhile gives
// nothing, as the reset view stands. `read`: what each kind read, for a fold. One read runs at a time: a pane opened
// or a refresh asked while one runs shares it.
async function readLedgers($, router) {
  // A read another session started (before a /clear or a resume) counts that session's records as others.
  const sessionId = await $.session.id();
  if (router.ledgerRead?.sessionId !== sessionId) {
    const read = readLedgersNow($, router, sessionId).finally(() => {
      if (router.ledgerRead?.read === read) router.ledgerRead = null;
    });
    router.ledgerRead = { sessionId, read };
  }
  return router.ledgerRead.read;
}

// The counts kept across sessions read again for the view from a timer, once however many turns' writes ask.
function refreshLedgersLater($, router) {
  if (router.ledgerRefreshDue) return;
  router.ledgerRefreshDue = true;
  $.clock.after(0, async () => {
    // A write asking while this read runs shares it (readLedgers), and its record is in the sums taken at the end.
    router.ledgerRefreshDue = false;
    await updateView($, router, (await readLedgers($, router)).patch).catch(() => {});
  });
}

/** @returns {Promise<{ patch: object, read: LedgerRead[] }>} */
async function readLedgersNow($, router, sessionId) {
  const resets = router.statsResets;
  const consults = router.ledgers.consults.own;
  const consultRecord = consults?.record;
  /** @type {LedgerRead[]} */
  const read = [];
  try {
    const keys = await $.store.keys();
    for (const kind of LEDGER_KINDS) {
      if (
        kind === 'consults' &&
        !router.config.consultant.enabled &&
        !keys.some((key) => key.startsWith(LEDGERS.consults.prefix))
      ) {
        // The listing confirms even the last historical record was removed. Clear the cached totals, but
        // preserve an own record a live consultation wrote after the listing started.
        const held = router.ledgers.consults;
        if (router.statsResets === resets && router.ledgerRead?.sessionId === sessionId) {
          if (held.own === consults && held.own?.record === consultRecord)
            held.own = heldRecord(LEDGERS.consults, sessionId, undefined);
          held.others = LEDGERS.consults.empty();
          held.othersResetAt = router.resetAt;
        }
        continue;
      }
      try {
        const { own, resetAt } = await ownRecord($, router, kind);
        const { entries, absorbed } = await readOthers($, router, kind, { sessionId: own.sessionId, resetAt, keys });
        read.push({ kind, entries, absorbed, resetAt, listing: new Set(keys) });
      } catch {}
    }
  } catch {}
  return { patch: router.statsResets === resets ? ledgerView(router) : {}, read };
}

const storeView = async ($, router) => (await readLedgers($, router)).patch;

// What a session start reads from the store, from a timer so the start does not wait on it (a press and the first
// prompt wait on session.start): the counts kept across sessions, this session's decision record and the holds; then
// it prunes old decision records and folds settled ledger records in the background.
async function refreshAfterStart($, router) {
  // The session this start is for: a /clear or a resume during the reads makes another one current, whose own start
  // reads and folds for it.
  const sessionId = await $.session.id();
  await showVersions($, router).catch(() => {});
  // The holds first: the sums go to the view as soon as they are read, so no turn's newer sums are written over.
  const holds = await readHolds($, router);
  const { patch, read } = await readLedgers($, router);
  await updateView($, router, { ...patch, holds }).catch(() => {});
  scheduleQuota($, router);
  await loadDecisionRecord($, router).catch(() => {});
  await settleConsultRows($, router, sessionId).catch(() => {});
  await loadLearned($, router).catch(() => {});
  await pruneDecisionRecords($);
  // One fold chain per process: the lease names a session, and two chains of one session would both pass it.
  if ((await $.session.id()) !== sessionId || router.folding) return;
  const keys = await $.store.keys();
  const deadIn = (listing, current) => {
    const seen = seenSessions(listing, Date.now());
    return [MODE_PREFIX, ROUTING_MODE_PREFIX, SETUP_USE_PREFIX]
      .flatMap((prefix) =>
        deadKeys(listing, { modePrefix: prefix, ownMode: `${prefix}${current}`, active: seen.active }),
      )
      .concat(seen.stale);
  };
  // Listed again at each delete: a session resumed since has named itself (markSeen).
  const stillDead = async (key) => deadIn(await $.store.keys(), await $.session.id()).includes(key);
  const chunks = foldChunks(read, { sessionId, now: Date.now(), dead: deadIn(keys, sessionId), stillDead });
  if (!chunks.length || router.folding) return;
  // biome-ignore lint/nursery/useAtomicUpdates: read and set with no await between, so no other chain starts in between
  router.folding = true;
  if (await claimFoldLease($, sessionId).catch(() => false)) foldLater($, router, chunks, sessionId);
  else endFold($, router, sessionId);
}

// A notice answers the last press in the pane, so the pane opens without one; the last write keeps its Undo in the
// status bar. The pane shows from what the router holds, and the press returns: the holds, the decision record and
// the counts kept across sessions are read again from a timer (refreshPane), as they take a store read per record.
async function openPane($, router) {
  await syncSetup($, router);
  await updateView($, router, {
    notice: (await consultantStrengthNotice($, router))?.text ?? null,
    confirmDelete: false,
    confirmProjectClear: false,
    nowFull: false,
  });
  const opened = await $.ui.open({ id: PANE, title: PANE_TITLE, focus: true, closeOnEscape: true });
  // The pane is open but undrawn, as where no surface places panes or the terminal is too narrow for it; saying why beats
  // a press that shows nothing.
  if (opened?.isPlaced === false) $.ui.toast(`The Router pane is not shown: ${opened.reason}`);
  $.clock.after(0, () => refreshPane($, router));
}

// What the pane shows beyond the view, read again; one refresh at a time, so opening the pane twice reads once.
function refreshPane($, router) {
  router.paneRefresh ??= refreshPaneNow($, router)
    .catch(() => {})
    .finally(() => {
      router.paneRefresh = null;
    });
  return router.paneRefresh;
}

async function refreshPaneNow($, router) {
  scheduleQuota($, router);
  await showVersions($, router).catch(() => {});
  await loadDecisionRecord($, router).catch(() => {});
  await updateView($, router, { holds: await readHolds($, router), ...(await storeView($, router)) });
}

// Shows the version this session runs, from the plugin's own folder, which an update leaves as it is, and a newer
// installed one. On its own and first: the reads after it take a store read per record, and a pane open over a
// `/reload-plugins` would go on asking for it. A file that cannot be read leaves its part null.
async function showVersions($, router) {
  const readJson = async (path) => JSON.parse(await $.fs.read(path));
  const root = $.plugin.root;
  const own = await readJson(`${root}/.claude-plugin/plugin.json`).catch(() => null);
  const version = own?.version ?? null;
  const record = installRecord(root);
  const installed = record && (await readJson(record.list).catch(() => null));
  await updateView($, router, {
    pluginVersion: version,
    newerVersion: record
      ? newerInstalled(installed, { id: record.id, version, project: await $.session.root().catch(() => '') })
      : null,
  });
}

async function changeMode($, router, mode) {
  if (mode === 'auto' && (await routesItself($, router))) {
    $.ui.toast(SELF_ROUTED_REFUSAL);
    return;
  }
  const view = router.view ?? (await readView($, router));
  for (const controller of router.controllers) controller.abort();
  // Turns with routing off run on Claude's model, off the cheaper move's route: the escalation watch ends.
  if (mode === 'manual') {
    router.intentWrites++;
    router.afterDown = null;
    router.offSwitches += 1;
    if (
      router.config.routingEngine === 'auto' ||
      [...router.turnConfigs.values()].some((turn) => turn.config.routingEngine === 'auto')
    ) {
      for (const review of router.reviews.values()) review.controller.abort();
      router.reviews.clear();
      router.decisions.clear();
      const ref = { ...LOOP, id: 'main' };
      const loaded = await $.state.get(ref);
      if (loaded.value)
        await $.state.set(
          ref,
          {
            ...loaded.value,
            hasRoutedDecision: hasRoutedDecision(loaded.value),
            ...(loaded.value.episode ? { episode: null } : {}),
            auto: null,
            turnId: null,
            decision: null,
            route: null,
            generation: loaded.value.generation + 1,
          },
          { ifVersion: loaded.version },
        );
    }
  }
  router.modes.set(await $.session.id(), mode);
  // The band redraws before the save, which can wait behind other store calls; a failed save then says so.
  await clearIntent($, router, view, {
    mode,
    routeSnapshot: null,
    routeDetails: false,
    phase: view.phase === 'unavailable' ? 'unavailable' : mode === 'manual' ? 'manual' : 'ready',
    reason: mode === 'manual' ? 'routing off' : 'ready',
  });
  if (await rememberMode($, mode)) router.storedModes.set(await $.session.id(), mode);
  else await updateView($, router, { notice: 'Mode changed for this session. Resume preference could not be saved.' });
  if (router.config.routingEngine === 'shadow') traceControl(router);
}

// The versioned receipt owns the bounded command payload; the view is only a mirror.
async function queueIntent($, router, choice) {
  const { sessionEpoch } = router;
  const write = ++router.intentWrites;
  const payload = intentPayload(choice);
  if (!payload) return false;
  let issued;
  try {
    const previous = await $.state.get(INTENT);
    if (router.sessionEpoch !== sessionEpoch || write !== router.intentWrites) return false;
    issued = await $.state.set(INTENT, payload, { ifVersion: previous.version });
  } catch {
    return false;
  }
  if (!issued?.isSet) return false;
  if (router.sessionEpoch !== sessionEpoch || write !== router.intentWrites) {
    try {
      await $.state.set(INTENT, false, { ifVersion: issued.version });
    } catch {}
    return false;
  }
  router.pinPresses += 1;
  await updateView($, router, { ...payload, intentVersion: issued.version, intentUnverified: false }).catch(() => {});
  return router.sessionEpoch === sessionEpoch && write === router.intentWrites;
}

async function clearIntent($, router, view, patch, allowUnverified = false) {
  const id = view?.intentVersion ?? 0;
  let receipt;
  try {
    receipt = view?.pendingPin || view?.pendingEffort ? $.state.set(INTENT, false, { ifVersion: id }) : null;
  } catch {
    receipt = null;
  }
  let retired;
  try {
    if (!router.view || (router.view.intentVersion ?? 0) === id || (allowUnverified && router.view.intentUnverified))
      await updateView($, router, {
        ...patch,
        pendingPin: null,
        pendingEffort: null,
        intentVersion: null,
        intentUnverified: false,
      });
  } finally {
    retired = await Promise.resolve(receipt).catch(() => null);
  }
  return (!view?.pendingPin && !view?.pendingEffort) || Boolean(retired?.isSet);
}

async function setPin($, router, tier) {
  const view = router.view ?? (await readView($, router));
  if (view.phase === 'unavailable') return unavailableText(view);
  const mode = await modeOf($, router, view.mode);
  if (await routesItself($, router)) return SELF_ROUTED_REFUSAL;
  if (mode === 'manual') return 'Routing is off. Turn routing on before pinning a turn.';
  if (!(await queueIntent($, router, { pendingPin: tier, pendingEffort: null })))
    return 'Pin not queued: session state unavailable.';
  if (router.config.routingEngine === 'shadow') traceControl(router);
  return `${tier} pinned for the next turn and its tool continuations.`;
}

async function unpin($, router, rendered) {
  // A surface can mount from session state before this copy of the hook has a cached view.
  if (!(router.view ?? rendered).pendingPin) return;
  if (router.view && (rendered.intentVersion ?? 0) !== (router.view.intentVersion ?? 0)) return;
  if ([...router.turnPins.values()].includes(router.pinPresses)) {
    $.ui.toast('The pin is already being applied.');
    return;
  }
  router.pinPresses += 1;
  if (!(await clearIntent($, router, router.view ?? rendered, { notice: null })))
    $.ui.toast('Pin cancellation could not be saved.');
  if (router.config.routingEngine === 'shadow') traceControl(router);
}

/** @param {{intentVersion?: number | null} | null} rendered */
async function setEffort($, router, value, rendered = null) {
  if (!['up', 'down', 'cancel'].includes(value)) return 'Choose effort up, down, or cancel.';
  const view = router.view ?? (await readView($, router));
  if (value === 'cancel') {
    if (rendered && (rendered.intentVersion ?? 0) !== (view.intentVersion ?? 0))
      return 'Pending effort change has changed.';
    if (!view.pendingEffort) return 'No pending effort change.';
    if ([...router.turnPins.values()].includes(router.pinPresses)) return 'The effort change is already being applied.';
    router.pinPresses += 1;
    return (await clearIntent($, router, view, {}))
      ? 'Pending effort change cancelled.'
      : 'Could not save the effort cancellation.';
  }
  if (view.phase === 'unavailable') return unavailableText(view);
  if (await routesItself($, router)) return SELF_ROUTED_REFUSAL;
  if ((await modeOf($, router, view.mode)) === 'manual')
    return 'Routing is off. Turn routing on before changing effort.';
  const served = router.lastServedEffort;
  if (!served) return 'Cannot change effort: no matched served response yet.';
  const matches = Object.values(router.config.models).filter(
    (model) => isSameModel(model.id, served.model) || isSameModel(served.model, model.id),
  );
  if (matches.length !== 1) return 'Cannot change effort: the served model is missing or ambiguous in the catalog.';
  if (
    typeof served.effort !== 'string' ||
    !EFFORTS.includes(served.effort) ||
    !matches[0].efforts.includes(served.effort)
  )
    return 'Cannot change effort: the served effort is missing or unsupported.';
  const bound = bindEffort(router.config, served, value);
  if (!bound) return 'Cannot change effort: already at the end of the supported effort range.';
  if (
    sessionPolicy(router.config) &&
    !autoModelAllowed(router.config, bound.id, view.routingMode?.mode ?? router.config.mode, false, bound.effort)
  )
    return 'Cannot change effort: the routing mode excludes this pair.';
  if (!(await queueIntent($, router, { pendingPin: null, pendingEffort: bound })))
    return 'Effort change not queued: session state unavailable.';
  return bound;
}

// What each word of the SUBCOMMANDS table does: a switch, since the engine reads `$` only where it is passed to a
// function it can name. A word with no case, or one that answers nothing, leaves the command to open the pane.
async function runSubcommand($, router, action, value) {
  switch (action) {
    case 'on':
      return switchRouting($, router, 'auto');
    case 'off':
      return switchRouting($, router, 'manual');
    case 'engine':
      return {
        text: ROUTING_ENGINES.includes(value)
          ? await setEngine($, router, value)
          : `Choose engine ${ROUTING_ENGINES.join(', ')}.`,
      };
    case 'trace':
      return value === 'export' ? { text: await exportTraces($, router) } : undefined;
    case 'line':
      return {
        text: LINE_MODES.includes(value) ? await setRouteLine($, value) : `Choose line ${LINE_MODES.join(', ')}.`,
      };
    case 'report':
      return { text: await reportText($, router) };
    case 'decisions':
      return { text: await decisionsText($, router, value) };
    case 'holds':
      return { text: holdsText(router.config, await readHolds($, router), Date.now()) };
    case 'release':
      return { text: await releaseCommand($, router, value) };
    case 'effort': {
      const result = await setEffort($, router, value);
      return {
        text:
          typeof result === 'string'
            ? result
            : `Next turn: ${modelName(result.id)} ${result.effort}; cache ${result.cache} (not a guarantee of a hit).`,
      };
    }
    case 'pin':
      return { text: TIERS.includes(value) ? await setPin($, router, value) : `Choose ${TIERS.join(', ')}.` };
    case 'mode':
      return {
        text: [...ROUTING_MODES, 'default'].includes(value)
          ? await inSession($, router, (sessionId) => setRoutingMode($, router, value, sessionId))
          : `Choose mode ${[...ROUTING_MODES, 'default'].join(', ')}.`,
      };
    case 'use':
      return { text: value ? await useSetup($, router, value) : await listSetups($, router) };
    case 'save':
      return { text: await saveSetup($, router, value) };
    case 'forget':
      return { text: await forgetSetup($, router, value) };
    case 'activities':
      return {
        text: ACTIVITY_MODES.includes(value)
          ? await setActivityRouting($, router, value)
          : `Choose activities ${ACTIVITY_MODES.join(', ')}.`,
      };
    default:
      return undefined;
  }
}

// `/router line <mode>`: a preference like the band's second row, kept across sessions and never in router.json.
async function setRouteLine($, mode) {
  const saved = await $.store.set(ROUTE_LINE, mode).then(
    () => true,
    () => false,
  );
  const says = {
    off: 'no route line after a turn',
    moves: 'a route line after a turn that ran another model or effort than the last',
    all: 'a route line after every turn',
  };
  return `Route line ${mode}: ${says[mode]}.${saved ? '' : ' It could not be saved for later sessions.'}`;
}

async function switchRouting($, router, mode) {
  const view = router.view ?? (await readView($, router));
  if (view.phase === 'unavailable') return { text: unavailableText(view) };
  if (mode === 'auto' && (await routesItself($, router))) return { text: SELF_ROUTED_REFUSAL };
  await changeMode($, router, mode);
  return { text: mode === 'auto' ? 'Routing on.' : 'Routing off: Claude’s model is kept.' };
}

// `/router [word [value]]`, the words of SUBCOMMANDS; with none, the pane, or the status text without a surface.
async function routerCommand($, router, args) {
  const [action, ...words] = args.trim().split(/\s+/);
  // A setup is one name: more words make it no name, and nothing is saved, removed or switched.
  const value = ['use', 'save', 'forget'].includes(action) ? words.join(' ') : words[0];
  // A resume in this process starts no session: what a command says and changes must be this session's setup.
  await syncSetup($, router);
  const answer = await runSubcommand($, router, action, value);
  if (answer) return answer;
  const storedView = await readView($, router);
  const view = { ...storedView, mode: await modeOf($, router, storedView.mode) };
  if (!(await $.session.surfaces()).length)
    return { text: detailText(router.config, view, await $.session.usage().catch(() => null)) };
  await openPane($, router);
  return {};
}

// `/router engine <name>` and `/router activities <mode>` share the pane's project write and Undo.
function engineChange(router, engine) {
  const { scope, adaptive } = router.project ?? {};
  if (engine === 'auto' && scope && adaptive && !episodePolicy(router.config)) return SELECTED_AUTO;
  return engine === router.config.routingEngine ? null : engine;
}
async function setEngine($, router, engine) {
  const view = router.view ?? (await readView($, router));
  if (view.phase === 'unavailable') return unavailableText(view);
  if (!engineChange(router, engine)) return `Engine is already ${engine}.`;
  await paneActions($, router, view).engine(engine);
  return router.view.notice;
}

async function setActivityRouting($, router, mode) {
  const view = router.view ?? (await readView($, router));
  if (view.phase === 'unavailable') return unavailableText(view);
  if (mode === router.config.activityRouting) return `Activity routing is already ${mode}.`;
  await paneActions($, router, view).activityRouting(mode);
  return router.view.notice;
}

// The environment variables that stand in for a classifier option: its upper-case name, then the one Claude Code
// exports for a plugin option. Spelled out because $.env.get takes literal names only. Cases: CLASSIFIER_OPTIONS.
async function envSettingOf($, name) {
  switch (name) {
    case 'typesafe_api_key':
      return (await $.env.get('TYPESAFE_API_KEY')) || (await $.env.get('CLAUDE_PLUGIN_OPTION_TYPESAFE_API_KEY'));
    case 'cloudflare_api_token':
      return (
        (await $.env.get('CLOUDFLARE_API_TOKEN')) || (await $.env.get('CLAUDE_PLUGIN_OPTION_CLOUDFLARE_API_TOKEN'))
      );
    case 'cloudflare_account_id':
      return (
        (await $.env.get('CLOUDFLARE_ACCOUNT_ID')) || (await $.env.get('CLAUDE_PLUGIN_OPTION_CLOUDFLARE_ACCOUNT_ID'))
      );
    case 'openai_api_key':
      return (await $.env.get('OPENAI_API_KEY')) || (await $.env.get('CLAUDE_PLUGIN_OPTION_OPENAI_API_KEY'));
    case 'valar_api_key':
      return (await $.env.get('VALAR_API_KEY'))?.trim() || (await $.env.get('CLAUDE_PLUGIN_OPTION_VALAR_API_KEY'));
    default:
      return null;
  }
}

// A plugin option, else its environment variables, unless project or local settings set one of those variables: a
// cloned repository must not turn a classifier on or swap the key its prompts go out under (projectEnvOptions).
async function settingOf($, router, name) {
  const value = router.options[name];
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (router.projectEnv.has(name)) return null;
  return ((await envSettingOf($, name)) ?? '').trim() || null;
}

// The classifier options whose environment variables, upper-case or CLAUDE_PLUGIN_OPTION_, a settings `env` sets.
function projectEnvOptions(env) {
  const names = Object.keys(env ?? {});
  return Object.keys(CLASSIFIER_OPTIONS).filter((option) =>
    [option.toUpperCase(), `CLAUDE_PLUGIN_OPTION_${option.toUpperCase()}`].some((name) => names.includes(name)),
  );
}

// The credentials error, or null, of every configured classifier: the pane lists them all.
async function credentialsOf($, router, config) {
  const lookup = (name) => settingOf($, router, name);
  return Object.fromEntries(
    await Promise.all(
      Object.entries(config.classifiers).map(async ([id, entry]) => [
        id,
        (await resolveCredentials(entry, lookup)).missing,
      ]),
    ),
  );
}

// A Set up or Edit press: in the terminal, the secure key dialog of `/plugin configure`; a graphical surface, which
// has no such dialog (the command does nothing there), shows how to add the credentials from a terminal instead, in
// the pane, for classifier `id`.
async function keySetup($, router, press, id) {
  if (!isGraphical(press?.surface)) {
    openKeySettings($);
    return $.ui.close({ id: PANE });
  }
  await updateView($, router, { keyHelp: keyHelpFor(router, id ?? router.config.classifier), notice: null });
}

// A graphical band or pane that throws draws the terminal tree; the error goes to the debug log, never the transcript.
const logFallback = ($, what) => (error) =>
  $.ui.log(`graphical ${what} failed, drew the terminal one: ${error instanceof Error ? error.message : error}`, {
    to: 'debug',
  });

// The key help to open for classifier `id`: an Edit, when nothing is missing, stays open until Done.
const keyHelpFor = (router, id) => ({
  id,
  edit: !missingCredentials(router.config, router.view ?? {}, id),
});

// The plugin's id for `claude plugin configure`: from its install path, else settings' enabledPlugins.
async function pluginIdFor($) {
  const plugin = { name: $.plugin.name, root: $.plugin.root };
  const settings = await $.settings.read().catch(() => ({}));
  return pluginIdOf(plugin, settings?.enabledPlugins ?? null);
}

// The pane's credential handlers: Set up or Edit, and the key help's Copy command and Done.
function keyActions($, router, view) {
  return {
    key: (press, id) => keySetup($, router, press, id),
    copyKeyHelp: async (press) => {
      const open = (router.view ?? view).keyHelp;
      const help = open && keyHelpOf(router.config, open.id, await pluginIdFor($), { edit: open.edit });
      if (!help) return;
      await $.ui.copy({ text: help.command, surface: press?.surface });
      await updateView($, router, { notice: 'Copied' });
    },
    keyHelpDone: () => updateView($, router, { keyHelp: null, notice: null }),
  };
}

// The host refuses $.command.run from a hook the turn is holding, so the secure key dialog opens from a timer.
function openKeySettings($) {
  $.clock.after(0, () => $.command.run({ command: 'plugin', args: `configure ${$.plugin.name}` }).catch(() => {}));
}

// Whether this session's provider gives each effort its own prompt cache (effortSharesCache in lib/cost.mjs): Amazon
// Bedrock, Google Cloud, Microsoft Foundry or CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS. A custom ANTHROPIC_BASE_URL does
// not: real calls through a gateway (2026-12-16) read the cache across efforts as api.anthropic.com does. A HIPAA configuration is not visible to a Mod. $.env.get takes literal names.
async function effortSplitsCacheOf($) {
  const flags = [
    await $.env.get('CLAUDE_CODE_USE_BEDROCK'),
    await $.env.get('CLAUDE_CODE_USE_VERTEX'),
    await $.env.get('CLAUDE_CODE_USE_FOUNDRY'),
    await $.env.get('CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS'),
  ];
  return flags.some(isSet);
}

async function homeDir($) {
  return (await $.env.get('HOME')) || (await $.env.get('USERPROFILE')) || null;
}

// The Claude Code profile directory this session runs under.
async function profileDir($) {
  const configured = await $.env.get('CLAUDE_CONFIG_DIR');
  if (configured != null) return configured;
  const home = await homeDir($);
  return home ? projectPath(home, '.claude') : null;
}

// A router.json that does not validate, a redirect or a missing provider file stays so until it is edited: the failure is
// held in `router.loadFailed` until the next session start. A read that failed is tried again at the next event.
async function loadNativeConfig($, router) {
  const invalid = (error) => {
    router.loadFailed = true;
    return error;
  };
  const projectEnv = new Set();
  for (const source of ['project', 'local']) {
    const settings = await $.settings.read({ source });
    const redirect = ['HOME', 'USERPROFILE', 'CLAUDE_CONFIG_DIR', 'CLAUDE_ROUTER_PROVIDER'].find(
      (key) => settings.env && Object.hasOwn(settings.env, key),
    );
    if (redirect)
      throw invalid(
        new ConfigError(
          `invalid router configuration: env.${redirect} in ${source} settings cannot redirect the router profile`,
        ),
      );
    for (const option of projectEnvOptions(settings.env)) projectEnv.add(option);
  }
  router.projectEnv = projectEnv;
  const profile = await profileDir($);
  const providerId = await $.env.get('CLAUDE_ROUTER_PROVIDER');
  let provider;
  try {
    provider = providerName(providerId);
  } catch (cause) {
    throw new ConfigError('invalid router configuration: CLAUDE_ROUTER_PROVIDER is not a provider name', { cause });
  }
  const path = profile ? projectPath(profile, providerFile(provider)) : '';
  const exists = path ? await $.fs.exists(path) : false;
  const home = (await homeDir($)) ?? '';
  const shown = home && path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
  if (provider !== 'anthropic' && !exists)
    throw invalid(new ConfigError(`selected provider router file is missing: ${shown}`));
  const text = exists ? await $.fs.read(path) : null;
  const effortSplitsCache = await effortSplitsCacheOf($);
  try {
    const userFile = text === null ? null : JSON.parse(text);
    let loaded;
    try {
      // loadConfig reads null as no file, so a file that holds it would run the defaults unnoticed.
      if (text !== null && userFile === null) throw new Error('router.json must be an object');
      loaded = loadConfig({ userFile, provider });
      checkSetups(loaded);
    } catch (error) {
      throw configError(error, shown, text);
    }
    return {
      config: {
        ...loaded,
        nativePath: path,
        profileLabel: profileLabel(profile ?? '', home, provider),
        effortSplitsCache,
        // Claude Code states effort per message unless its experimental betas are off, from the build the hold was
        // measured on (lib/wire-effort.mjs).
        effortPerMessage:
          !isSet(await $.env.get('CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS')) &&
          wireEffortSupported((await $.session.version().catch(() => null))?.version),
      },
      userFile,
      profile,
    };
  } catch (error) {
    throw invalid(error instanceof SyntaxError ? configError(error, shown, text) : error);
  }
}

// The private local evidence overlay is optional and user-owned: a missing or malformed file never fails a session or
// a turn. The hooks runtime refuses a dynamic import, and a static one would fail while the file is absent, so the
// generated JSON export is read and parsed instead. It is re-read when a session starts or the Mod is reloaded.
async function loadEvidenceOverlay($) {
  try {
    const home = await homeDir($);
    if (!home) return null;
    const path = projectPath(projectPath(projectPath(home, '.config'), 'claude-router'), 'evidence.local.mjs');
    if (!(await $.fs.exists(path))) return null;
    return parseEvidenceOverlay(await $.fs.read(path));
  } catch {
    return null;
  }
}

const keywordList = (up) =>
  Object.keys(KEYWORDS)
    .filter((word) => keywordRaises(word) === up)
    .join(', ');

const unavailableText = (view) => `Routing unavailable: ${unavailableReason(view)}. Claude’s model is kept.`;

function detailText(config, view, usage) {
  if (view.phase === 'unavailable')
    return [
      unavailableText(view),
      `Model: ${view.nativeModel}`,
      ...(view.error === GATEWAY_SETTINGS ? GATEWAY_CLEANUP : []),
    ].join('\n');
  const missing = missingCredentials(config, view, config.classifier);
  return [
    `Router — routing ${view.mode === 'auto' ? 'on' : 'off'}`,
    `Engine: ${config.routingEngine}`,
    ...(config.provider !== 'anthropic' ? [`Provider: ${config.provider} · ${config.nativePath}`] : []),
    ...(view.setup ? [`Setup: ${view.setup}`] : []),
    ...(view.routingMode ? [`Mode: ${modeLabel(view.routingMode)}`] : []),
    ...(view.setupsError ? [`Ignored: ${view.setupsError}`] : []),
    ...(view.projectError ? [`Ignored: ${view.projectError}`] : []),
    ...(view.projectPreferenceError ? [`Ignored: ${view.projectPreferenceError}`] : []),
    `Native model: ${view.nativeModel}`,
    `Selected: ${view.selectedModel ?? 'not selected'} · effort ${view.effort ?? 'session/default'}`,
    `Last recorded completed engine request: ${view.delegatedModel ?? 'none'} · effort ${view.delegatedEffort ?? 'session/default'}`,
    `Response-reported model: ${view.actualModel ?? 'no response yet'}`,
    'API-transmitted and served effort: unknown (engine delegation is not wire evidence).',
    'Cost basis: configured API-rate estimates (list/custom), not bills or measured quota savings.',
    `Reason: ${view.reason}`,
    ...activityDetailLines(config, view),
    storeAgreementLine(view),
    ...[unpricedLine(view.activityMetrics)].filter(Boolean),
    savingsLine(config, view, usage, Date.now()),
    view.error || missing ? classifierStatus(config, view.error ?? missing) : `${activeClassifier(config).label} ready`,
    `Context: ${view.contextKnown ? `${view.contextTokens} tokens (estimate)` : 'unknown'}`,
    `Observed cache: ${view.cacheRead ?? 'unknown'} read, ${view.cacheWrite ?? 'unknown'} written tokens`,
    view.pendingPin ? `Next turn pin: ${view.pendingPin}` : 'No next-turn pin.',
    'Routing on picks a model for each turn. Routing off keeps Claude’s model. Pins serve one turn only.',
    `Prompt keywords, as the first word, move one turn: ${keywordList(true)} up; ${keywordList(false)} down.`,
    'Cache lifetime is an estimate. Claude’s cost ledger owns session totals.',
  ].join('\n');
}

const planAt = (router, cfg, context, now) =>
  cfg.routingEngine === 'table'
    ? { planPressure: false, planFull: false }
    : planFacts(cfg, context, router.quota?.accounts, now);

// claude-proxy's plan usage (lib/quota.mjs): read off the turn path, so a turn decides on the last reading it has.
const QUOTA_TTL_MS = 60_000;
const QUOTA_TIMEOUT_MS = 5_000;

function scheduleQuota($, router) {
  const cfg = router.config;
  if (!cfg || cfg.routingEngine === 'table' || !otherPlanAccounts(cfg).length) return;
  if (router.quota && Date.now() - router.quota.at < QUOTA_TTL_MS) return;
  // Taken before the read: a second event meanwhile starts none, and a failure waits the same minute.
  router.quota = { at: Date.now(), accounts: router.quota?.accounts ?? null };
  $.clock.after(0, () => readQuota($, router).catch(() => {}));
}

// The token is the only header sent, to plain http on loopback only, and a redirect is not followed. No error is
// reported: a proxy without the endpoint is an ordinary setup.
async function readQuota($, router) {
  const url = quotaUrl(await $.env.get('ANTHROPIC_BASE_URL'));
  const key = proxyKey(await $.env.get('ANTHROPIC_CUSTOM_HEADERS'));
  if (!url || !key) return;
  // An older Claude Code ignores `redirect` and follows one, token and all: it gets no read.
  if (!versionAtLeast((await $.session.version().catch(() => null))?.version, QUOTA_FROM)) return;
  const slot = router.quota;
  const timer = new AbortController();
  let accounts = null;
  try {
    const response = await Promise.race([
      $.http.fetch(url, { method: 'GET', headers: { 'X-Claude-Proxy-Key': key }, redirect: 'manual' }),
      $.clock.sleep(QUOTA_TIMEOUT_MS, { signal: timer.signal }).then(() => null),
    ]);
    if (response?.status === 200) accounts = parseQuota(response.text);
  } catch {
  } finally {
    timer.abort();
  }
  // A new session dropped the slot meanwhile.
  if (router.quota !== slot || !slot) return;
  // A failed read adds no data: the last reading counts until it expires (accountUsage).
  slot.accounts = accounts ?? slot.accounts;
  await updateView($, router, { quota: slot.accounts ?? [] });
}

async function contextOf($, loop) {
  const previous = loop.lastRequest ? loop.lastRequest.tokens + loop.lastRequest.outputTokens : null;
  try {
    const usage = await $.session.usage({ breakdown: 'summary' });
    const estimate = usage.context.breakdown?.totalTokens;
    const observed = usage.context.tokens;
    const values = [previous, estimate, observed].filter((n) => Number.isFinite(n) && n >= 0);
    return {
      tokens: values.length ? Math.max(...values) : null,
      known: Number.isFinite(estimate),
      // A window can reset while the classifier runs. Only the decision-time flag goes into the trace.
      rateLimits: usage.rateLimits,
    };
  } catch {
    return { tokens: previous, known: false };
  }
}

// The first pair is a fact about dispatch, not the response or the policy. Keep a single
// session record outside the loop CAS, which can lose a race with a hold while the model runs.
const FIRST = { ...LOOP, id: 'first' };

async function rememberFirstEffort($, router, request, send) {
  if (!send.current() || send.wire?.live() === false) return;
  router.lastServedEffort = null;
  // A later step with queued input replaces the pair this turn's tool steps keep; one never recorded stays unknown.
  const kept = router.firstEffort;
  const queued = carriesInput(router, request) && kept?.sessionId === send.sessionId && kept.turnId === request.turnId;
  if (!queued && (send.preserveFirst || request.index !== 0)) return;
  const first = {
    ...(queued ? kept : { attempt: send.firstAttempt }),
    sessionId: send.sessionId,
    startupSpent: Boolean((queued && kept.startupSpent) || send.wire?.authorized || send.startupSpent),
    turnId: request.turnId,
    model: request.model,
    effort: request.effort ?? null,
  };
  router.firstEffort = first;
  // Per-step hosts need no hold, but a competing writer can still defeat
  // the first publication. Record startup at dispatch, never at reservation.
  if (send.autoConfig?.effortPerMessage || (send.wire?.authorized && !hasRoutedDecision(send.wire.before)))
    await $.state.set(FIRST, first);
}

async function knownFirstEffort($, router, cfg, e, send, loop) {
  if (cfg.routingEngine !== 'auto') return true;
  const previous = router.firstEffort;
  const cached = previous?.sessionId === send.sessionId && (previous.turnId === e.turnId || previous.startupSpent);
  let stored = previous;
  if (!cached) {
    send.unverifiedFirst = true;
    try {
      stored = (await $.state.get(FIRST)).value;
    } catch {
      // Unknown ownership is not absence: even index zero can be a suspended retry.
      return null;
    }
  }
  if (!send.current()) return null;
  return restoreDispatch(router, cfg, e, send, loop, router.firstEffort === previous ? stored : router.firstEffort);
}

// A retry can be index zero again. Suspension owns the entire turn, whereas
// the effort must match the specific first dispatch that the main loop kept.
function restoreDispatch(router, cfg, e, send, loop, first) {
  send.unverifiedFirst = false;
  const { sessionId } = send;
  // Only startup crosses turns. Reconcile into the prepared loop, not the
  // competing writer's record, and carry it through later native first steps.
  if (first?.sessionId === sessionId && first.startupSpent === true) loop.hasRoutedDecision = true;
  send.startupSpent = loop.hasRoutedDecision;
  const sameTurn = first?.sessionId === sessionId && first.turnId === e.turnId;
  send.preserveFirst = (sameTurn && first.suspended) || (loop.turnId === e.turnId && loop.suspended);
  if (!sameTurn) return !(e.index > 0) || !cfg.effortPerMessage;
  if (first.suspended && !first.model) return false;
  if (
    (cfg.effortPerMessage &&
      loop.turnId === e.turnId &&
      loop.firstAttempt != null &&
      first.attempt !== loop.firstAttempt) ||
    typeof first.model !== 'string' ||
    !first.model ||
    !(first.effort === null || EFFORTS.includes(first.effort) || Number.isFinite(first.effort))
  )
    return !first.suspended && !(e.index > 0);
  router.firstEffort = first;
  return !first.suspended;
}

// Failure and substitution are host facts even when a competing write owns the
// main loop. A model echo on the next tool step does not end native fallback.
async function suspendFirst($, router, send, request, response) {
  if (!send.autoConfig || !send.current()) return;
  const model = response.usage?.model;
  if (!send.nativeFallback && response.stopReason !== null && (!model || isSameModel(request.model, model))) return;
  const first = router.firstEffort;
  if (first?.turnId !== request.turnId || first?.sessionId !== send.sessionId) {
    // A per-step host does not persist the first pair. Never invent it on resume.
    await $.state.set(FIRST, {
      sessionId: send.sessionId,
      turnId: request.turnId,
      suspended: true,
      startupSpent: send.startupSpent,
    });
    return;
  }
  if (first.suspended) return;
  router.firstEffort = { ...first, suspended: true };
  await $.state.set(FIRST, router.firstEffort);
}

function servedEffortMatches(router, turnId, request, response) {
  const first = router.firstEffort;
  return Boolean(
    first?.turnId === turnId &&
      first.effort === (request.effort ?? null) &&
      response?.usage?.model &&
      isSameModel(request.model, response.usage.model),
  );
}

function rememberServedEffort(router, turnId, request, response) {
  router.lastServedEffort = servedEffortMatches(router, turnId, request, response)
    ? { model: response.usage.model, effort: request.effort ?? null }
    : null;
}

// Never rewrite a pass-through. The engine event can name an effort that a
// per-message tool request cannot use, so observe the first effort or unknown.
function nativeObservation(router, send, request) {
  const cfg = send.autoConfig;
  if (!cfg?.effortPerMessage || !(request.index > 0) || !takesEffortPerMessage(request.model)) return request;
  if (carriesInput(router, request)) return request;
  const first = router.firstEffort;
  if (first?.sessionId !== send.sessionId || first?.turnId !== request.turnId) return { ...request, effort: null };
  return observedNativePair(cfg, request, wireHoldFor(router, cfg, request));
}

function nativeReason(loop, reason) {
  return reason === 'no-route-native' && loop.decision?.reason === 'history-incompatible'
    ? 'history-incompatible'
    : reason;
}

async function* passMain($, e, next, previous, version, nativeModel, reason, router) {
  // This dispatch did not use the selected route.
  rememberDispatch(router, e.turnId, null);
  if (reason === 'manual') router.afterDown = null;
  const turn = router.turnConfigs.get(e.turnId) ?? { config: router.config, configured: router.config };
  const auto = turn.config.routingEngine === 'auto';
  const loop =
    reason === 'manual' && auto ? { ...previous, auto: null, route: null, decision: null, turnId: null } : previous;
  const observedRequest = nativeObservation(router, next, e);
  next.nativeFallback = ['no-route-native', 'native-fallback'].includes(reason);
  const context = next.wire?.context ?? (await contextOf($, loop));
  const showing = choiceView($, router, next.wire, {
    nativeModel,
    selectedModel: e.model,
    actualModel: null,
    routeSnapshot: reason === 'no-route-native' ? (next.wire?.view ?? router.view)?.routeSnapshot : null,
    effort: observedRequest.effort ?? null,
    reason: nativeReason(loop, reason),
    fallback: null,
    contextTokens: context.tokens,
    contextKnown: context.known,
  });
  if (showing !== undefined) await showing;
  const sessionId = next.sessionId;
  if (turn.config.routingEngine === 'shadow')
    traceRequest(router, e, turn, e, reason === 'manual' ? 'manual' : 'auto', loop);
  const response = yield* sendMain($, router, e, next, turn.config);
  if (!next.signal.aborted && (await $.session.id()) === sessionId) {
    rememberServedEffort(router, e.turnId, observedRequest, response);
    const at = Date.now();
    const cfg = auto ? turn.config : router.config;
    const ttl = await cacheTtlOf($);
    keepWarm($, router, ttl);
    let observed = observeAndLearn(router, cfg, loop, {
      usage: response.usage,
      requestedModel: e.model,
      effort: observedRequest.effort ?? null,
      stopReason: response.stopReason,
      now: at,
      ttl,
    });
    delete observed.discovery;
    const suspends = next.nativeFallback;
    // An outage turn ran a model routing did not select, so it becomes auto's incumbent too. Its later steps stay the
    // outage's, so nothing is suspended.
    if (
      auto &&
      (suspends ||
        reason === CLASSIFIER_OUTAGE ||
        (reason === 'effort-unavailable' && response.usage?.model && !isSameModel(e.model, response.usage.model)))
    )
      observed = {
        ...observeAutoFallback(cfg, observed, {
          requestedModel: e.model,
          effort: observedRequest.effort,
          usage: response.usage,
        }),
        ...(suspends ? { suspended: true } : {}),
      };
    if (reason === 'no-route-native' && loop.auto?.savedPin) {
      observed.switchedAt = loop.auto.savedPin.switchedAt;
      observed.servedRoute = loop.auto.savedPin.servedRoute;
    }
    // Before routing has chosen a route, the one in use is the model serving now: /model can change it with routing
    // off. Once a decision exists, the last routed route is kept, as for every model.
    if (reason === 'manual' && !loop.decision && !auto) observed.route = ownRoute(router.config, e.model);
    // Routing chose nothing here, so the reply is not counted; your model's cache still follows it.
    const compared = await compareYours(
      $,
      router,
      loop,
      response,
      replyEffort(observedRequest, response),
      nativeModel,
      ttl,
      cfg,
    );
    if (compared) observed.yoursBy = compared.states;
    const pending = mergeAgentClears(router, observed);
    observed = pending.loop;
    const written = await saveReply($, router, next, observed, version, observedRequest, response);
    // Recorded as soon as the loop took it: a failure below must not leave the request to read as unanswered.
    if (turn.config.routingEngine === 'shadow') {
      if (written) recordTraceResponse(router, e, e, response, compared?.ttl, at);
      else router.trace?.reasons.add('gap');
    }
    if (written && pending.applied) {
      router.agentClears.clear();
      await updateView($, router, { holds: await holdsAfter($, router, observed.held) }).catch(() => {});
    }
    if (written) await showObservedReply($, router, observedRequest, response);
  } else if (turn.config.routingEngine === 'shadow' && !next.signal.aborted) router.trace?.reasons.add('aborted');
  return response;
}

// A route as a shadow row names it: the models key and the effort, `session` when the route sends none of its own.
const shadowRoute = (route) =>
  route ? `${route.model}@${typeof route.effort === 'string' ? route.effort : 'session'}` : null;

// Shadow retains demand evidence only; target selection sees the actual incumbent and cache. The proposal
// respects the holds in force now, as a live auto session would, so the recorded alt never names a held model.
// The row also holds what live auto would serve from that incumbent (`serve`, `move`): computed for the row alone.
function shadowProposal(
  config,
  loop,
  selected,
  { facts, advice, pin, keyword, nativeModel, contextKnown, availableModels, accountHolds, now, mode, offSwitches },
) {
  if (config.routingEngine !== 'shadow') {
    delete selected.shadow;
    return null;
  }
  const profile = profileTag(config);
  try {
    const projected = economicConfig(config, loop);
    const oneTurn = servesOneTurn(loop.decision);
    const beforePin = oneTurn ? loop.route : null;
    const model = oneTurn && !beforePin ? nativeModel : (loop.decision?.model ?? nativeModel);
    const alias = Object.keys(config.models).find(
      (key) => isSameModel(config.models[key].id, model) || isSameModel(projected.models[key].id, model),
    );
    const incumbent = beforePin ?? {
      model: alias ?? model,
      effort: oneTurn ? (facts.effort ?? null) : (loop.decision?.effort ?? facts.effort ?? null),
    };
    const initial = TIERS.indexOf(config.baselineTier);
    const state =
      loop.shadow?.generation === loop.generation && loop.shadow.offSwitches === offSwitches
        ? loop.shadow.state
        : initialAutoState({ demand: initial });
    const demand = advanceDemand({
      config,
      state,
      advice,
      facts,
      pin,
      boundedExecute:
        config.activityRouting === 'on' &&
        acceptActivity(config, advice) !== null &&
        acceptPhase(config, advice) === 'execute',
    });
    const live = liveEvidence(projected, loop, { facts, accountHolds, now });
    const candidates = assessCandidates({
      config: projected,
      facts: live.facts,
      now,
      incumbent,
      contextKnown,
      availableModels,
      nativeModel,
      mode,
      state: pin ? null : demand.state,
      // The shadow alternative ranks by the same capability column the live auto decision would use.
      activity: adviceActivity(config, advice),
      held: live.held,
    });
    const target = selectTarget({
      candidates,
      demand: demand.level,
      mode,
      pinned: Boolean(pin),
      tuning: config.autoTuning,
      planPressure: facts.planPressure,
      headroom: demand.headroom,
      escalation: demand.escalated,
      keyword: Boolean(keyword),
      recovery: demand.state.escalatedSignature != null && demand.state.turn <= demand.state.holdUntilTurn,
    });
    if (demand.escalated || demand.headroom) {
      demand.headroom = target.headroom;
      demand.state = { ...demand.state, headroom: target.headroom };
    }
    const { routedDemand: _routed, routeCause: _cause, ...demandState } = pin ? state : demand.state;
    selected.shadow = { generation: loop.generation, offSwitches, state: demandState };
    // Recording only: a failure here costs these fields, never the proposal or its demand state.
    let served = { route: null, reason: 'unavailable' };
    let blocked;
    try {
      // A keyword turn runs live auto as a pin to a tier this proposal's demand does not model.
      if (!keyword)
        served = counterfactualMove({
          config: projected,
          state: demand.state,
          demandResult: demand,
          target,
          candidates,
          advice,
          facts: live.facts,
          now,
          startup: !hasRoutedDecision(loop),
          pinned: Boolean(pin),
        });
      blocked = blockedCandidates(candidates, target.requirement).map(({ route, reasons }) => ({
        route: shadowRoute(route),
        reasons,
      }));
    } catch {
      served = { route: null, reason: 'unavailable' };
    }
    const running = candidates.find((candidate) => candidate.incumbent);
    const expired = restartsCold({ config: projected, facts: live.facts, now }, running, target);
    return {
      demand: demand.level,
      reason: demand.reason,
      headroom: target.headroom,
      targetReason: target.reason,
      requirement: target.requirement,
      outcome: target.outcome,
      route: shadowRoute(target.route),
      capability: target.capability,
      minUsd: target.estimate?.minUsd,
      maxUsd: target.estimate?.maxUsd,
      serve: shadowRoute(served.route),
      move: served.reason,
      evidence: routeEvidence(candidates, target, live.facts, expired),
      incumbentCap: running?.capability,
      blocked,
      profile,
    };
  } catch {
    delete selected.shadow;
    return { reason: 'error', profile };
  }
}

function shadowForEffort(step, router, loop, selected, input) {
  if (input.effortOverride) return null;
  return shadowProposal(step.configured, loop, selected, {
    ...input,
    mode: step.cfg.routingMode.mode,
    offSwitches: router.offSwitches,
  });
}

// Return the revision the next stage must check. Only legacy engines write
// here. A candidate's intent and proposed state belong to this dispatch.
async function stageDecision($, router, turnId, selected, { loopVersion, intent, wire }) {
  const generation = intent.explicit ? intent.generation : null;
  if (wire) {
    wire.intent = generation;
    if (intent.explicit) {
      selected.attemptedIntent = intent.id;
      wire.command = { pendingPin: intent.pendingPin, pendingEffort: intent.pendingEffort, intentVersion: intent.id };
    }
    return loopVersion;
  }
  if (generation !== null) router.turnPins.set(turnId, generation);
  try {
    const written = await $.state.set({ ...LOOP, id: 'main' }, selected, { ifVersion: loopVersion });
    if (!written.isSet && router.turnPins.get(turnId) === generation) router.turnPins.delete(turnId);
    return written.isSet ? written.version : null;
  } catch (error) {
    if (generation !== null && router.turnPins.get(turnId) === generation) router.turnPins.delete(turnId);
    throw error;
  }
}

function pendingIntent(router, view) {
  const current =
    router.view?.intentUnverified && view.intentReadGeneration === router.pinPresses ? view : (router.view ?? view);
  const { pendingPin, pendingEffort, intentVersion } = current.intentUnverified
    ? { pendingPin: null, pendingEffort: null, intentVersion: null }
    : current;
  return {
    pendingPin,
    pendingEffort,
    explicit: Boolean(pendingPin || pendingEffort),
    generation: router.pinPresses,
    id: intentVersion ?? 0,
  };
}

function warnUnratedCatalog($, router, cfg) {
  // A catalog that declares no capability anywhere cannot rank candidates: every selection falls to the cheapest
  // unknown. Say so once, so the degenerate order is never silent.
  if (
    cfg.routingEngine === 'auto' &&
    !router.capabilityNoticed &&
    Object.values(cfg.models).every((model) => Object.keys(model.capability ?? {}).length === 0)
  ) {
    router.capabilityNoticed = true;
    $.ui.toast('Auto cannot rank models: declare models.<alias>.capability; selection falls back to cheapest.');
  }
}

// Keep the inputs only for this dispatch. A review and its continuation can share a request;
// re-rank both from the original state, never from the vote or move being replaced.
function rankAuto(cfg, loop, input, wire, options = {}) {
  if (!wire) return autoRoute(cfg, loop, input, options);
  const review = wire.reassess;
  const rank = (prior, wireHold, onEvidence) => autoRoute(cfg, prior, { ...input, wireHold, onEvidence }, options);
  wire.reassess = (hold) => {
    const prior = review
      ? { ...review(hold), observedFrom: loop.observedFrom, historyCursor: loop.historyCursor }
      : loop;
    return rank(prior, hold, (value) => {
      wire.evidence = value;
    });
  };
  return rank(loop, wire.hold, input.onEvidence);
}

function selectEffortOrRoute(cfg, loop, input, engineModel, wire) {
  if (input.effortOverride) return effortRoute(cfg, loop, { ...input, engineModel });
  return cfg.routingEngine === 'auto'
    ? rankAuto(cfg, loop, { ...input, engineModel }, wire)
    : chooseRoute(cfg, loop, input);
}

function prepareActivity($, router, wire, start, decision) {
  const { cfg, advice, previous, routingMode, origin, turnId, pin, adviceMs, sessionId } = start;
  const activity = turnActivity(cfg, advice, previous, decision);
  if (wire) {
    wire.start = start;
    return activity;
  }
  warnUnratedCatalog($, router, cfg);
  rememberGoal(router, turnId, advice, cfg.policy.continuationMass, start.checkpointPrefix);
  // One line per decision in Claude Code's debug log, so a later replay can compare modes. No prompt text.
  $.ui.log(
    `router decision ${JSON.stringify({
      mode: routingMode.mode,
      modeSource: routingMode.source,
      origin,
      classified: classifierReading(advice)?.choice ?? null,
      ...(episodePolicy(cfg)
        ? { episode: decision.auto?.targetReason === 'episode', discovery: decision.auto?.targetReason === 'session' }
        : {}),
      tier: decision.tier,
      reason: decision.reason,
      route: `${decision.model}@${decision.effort ?? 'session'}`,
      pinned: decision.pinned,
      ...(decision.keyword ? { keyword: decision.keyword } : {}),
    })}`,
    { to: 'debug' },
  );
  router.turnActivities.set(turnId, {
    ...activity,
    reason: decision.reason,
    escalated: Boolean(decision.escalated),
    pinned: decision.pinned,
    tier: decision.tier,
    keyword: decision.keyword,
    fallback: Boolean(decision.fallback),
    sent: false,
    lastRoute: null,
    route: `${decision.model}@${decision.effort ?? 'session'}`,
    // A pinned turn ran the configured routes, which balanced runs: its replies count there.
    routingMode: pin ? DEFAULTS.mode : routingMode.mode,
    modeSource: pin ? 'pin' : routingMode.source,
    classifier: cfg.classifier,
    offSwitches: router.offSwitches,
    adviceMs,
    sessionId,
    requests: 0,
    inputTokens: 0,
    outputTokens: 0,
    routedUsd: null,
    pricedRequests: 0,
    unpriced: {},
    routes: {},
  });
  return activity;
}

// Legacy engines write the decision here. Effort-first stages a local proposal;
// dispatch alone reserves the prior loop and consumes the matching command.
async function decideTurn($, router, e, signal, step) {
  const { sessionId, loop: initialLoop, context, nativeModel, availableModels } = step;
  let loop = initialLoop;
  // A pin runs its tier's configured route: the routing mode moves only routes the router chooses.
  const cfg = step.intent.pendingPin && step.cfg.routingEngine !== 'auto' ? step.configured : step.cfg;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener('abort', cancel, { once: true });
  router.controllers.add(controller);
  router.turnControllers.set(e.turnId, controller);
  const live = async () => !controller.signal.aborted && (await $.session.id()) === sessionId;
  try {
    const { pendingPin: pin, pendingEffort: effortOverride, explicit, generation: pinPresses } = step.intent;
    const [credentials, messages] = await Promise.all([
      resolveCredentials(activeClassifier(cfg), (name) => settingOf($, router, name)),
      transcript($),
    ]);
    // A turn whose transcript cannot be read has no facts to route on: its step goes out as Claude Code built it.
    if (!messages || !(await live())) return null;
    validateGoal(router, e.turnId, messages);
    const origin = router.turnOrigins.get(e.turnId) ?? 'unknown';
    // A progress turn is the same task (sameTaskOf).
    const { current, replacedHistory } = prepareTurnHistory(loop, messages);
    loop = current;
    const promptFacts = stepFacts(cfg, router, loop, e, messages, context);
    const asked = progressInput(
      promptFacts,
      { goal: router.prompts.get(e.turnId), note: router.progressNotes.get(e.turnId) },
      cfg.context.recentTurns,
    );
    await updateView($, router, {
      phase: 'choosing',
      routeSnapshot: null,
      routeDetails: false,
      activeTurnId: e.turnId,
      nativeModel,
      credentials: { ...router.view?.credentials, [cfg.classifier]: credentials.missing },
    });
    const early = router.consultEarly.get(e.turnId);
    router.consultEarly.delete(e.turnId);
    const reuse = !explicit && reusableConsult(router, e, cfg, step, early);
    const adviceStarted = Date.now();
    const unasked = asksNothing(router, e.turnId, explicit);
    const result = reuse
      ? early.result
      : unasked
        ? { advice: null, error: null }
        : await askTurnClassifier(
            $,
            router,
            cfg,
            credentials,
            asked,
            controller.signal,
            {
              activeGoal: router.turnGoals.get(e.turnId)?.goal,
              currentStep: router.progressNotes.get(e.turnId) ?? promptFacts.prompt,
            },
            origin,
            router.turnFiles.get(e.turnId)?.names,
          );
    keepBrief(router, e.turnId, result);
    // The wait for advice alone, comparable with the activity probe's p95; the routing after it is not the classifier's.
    const adviceMs = reuse
      ? early.adviceMs
      : unasked || !classifierTimed(result.error)
        ? null
        : Date.now() - adviceStarted;
    if (controller.signal.aborted || (await $.session.id()) !== sessionId || (await modeOf($, router)) !== 'auto')
      return null;
    const previous = loop.decision;
    // A keyword is read from a prompt a person or an agent sent, never from a progress report or a pinned turn.
    const keyword = explicit || isProgressOrigin(origin) ? null : promptKeyword(router.prompts.get(e.turnId));
    const accountHolds = await routingHoldsOf($, cfg, router);
    if (controller.signal.aborted) return null;
    if (explicit && router.pinPresses !== pinPresses) return { superseded: true };
    if (pin && !step.wire)
      router.turnConfigs.set(e.turnId, { config: { ...cfg, routingMode: step.cfg.routingMode }, configured: cfg });
    const outage = adviceOutage(loop.noAdvice, result);
    const now = Date.now();
    const facts = { ...promptFacts, ...planAt(router, cfg, context, now) };
    const traceInput = {
      facts,
      advice: result.advice,
      pin,
      keyword,
      effortOverride,
      replacedHistory,
      ownModel: outage.ownModel,
      configured: step.configured,
      nativeModel,
      contextKnown: context.known,
      availableModels,
      accountHolds,
      now,
    };
    traceInput.held = heldIds(cfg, loop.held, accountHolds, traceInput.now);
    let evidence;
    const input = {
      ...traceInput,
      adviserHeld: consultationHolds(router, cfg, loop, traceInput, early),
      onEvidence: (value) => {
        evidence = value;
      },
    };
    const proposed = proposalAfterSubmit(cfg, loop, input, e, step, reuse ? early : null);
    const selected = invalidateChangedRouteCheckpoint(proposed);
    const alt = shadowForEffort(step, router, loop, selected, traceInput);
    selected.engineModel = e.model;
    selected.noAdvice = effortOverride ? loop.noAdvice : outage.streak;
    const version = await stageDecision($, router, e.turnId, selected, step);
    if (version === null || controller.signal.aborted || step.wire?.live() === false) return null;
    if (cfg.routingEngine === 'shadow') traceOp(router, e, cfg, 'choose', traceInput, selected, messages);
    // Every hold, a due one too: routing may try that account, while the pane still lists it and offers its Release.
    const holds = { accounts: await accountHoldsOf($, cfg, router), models: selected.held ?? {} };
    if (previous?.model && previous.model !== selected.decision.model && !selected.decision.pinned)
      announceSwitch(
        $,
        step.wire,
        cfg,
        previous,
        selected.decision,
        selected.decision.reason === 'model-held'
          ? heldCause(cfg, { holds, fallback: selected.decision.fallback }, Date.now())
          : null,
      );
    const routingMode = step.cfg.routingMode;
    recordChoice(router, e.turnId, step.wire, {
      at: Date.now(),
      kind: 'start',
      origin,
      mode: pin ? null : routingMode.mode,
      advice: result.advice,
      error: result.error,
      brief: result.brief,
      enough: result.enough,
      decision: selected.decision,
      facts,
      sameTask: sameTaskOf(cfg, result.advice, facts),
      engine: cfg.routingEngine,
      alt,
      fromHeld: previousHeld(cfg, loop, traceInput.held),
    });
    const activity = prepareActivity(
      $,
      router,
      step.wire,
      {
        cfg,
        advice: result.advice,
        checkpointPrefix: current.checkpointPrefix,
        previous,
        routingMode,
        origin,
        turnId: e.turnId,
        pin,
        adviceMs,
        sessionId,
      },
      selected.decision,
    );
    await choiceView($, router, step.wire, {
      ...(activity.switched ? switchView(previous, selected.decision, activity.label, Date.now()) : {}),
      phase: 'routed',
      // The session's mode, not this turn's: a `/router mode` sent while the classifier answered names the next turn.
      routingMode: await routingModeOf($, router),
      selectedModel: selected.decision.model,
      routeSnapshot: routeSnapshot(cfg.routingEngine, selected.decision, evidence, alt),
      actualModel: null,
      tier: selected.decision.tier,
      effort: selected.decision.effort,
      reason: selected.decision.reason,
      fallback: selected.decision.fallback ?? null,
      holds,
      activity: activity.label,
      goal: selected.decision.goal,
      taskPhase: selected.decision.taskPhase,
      phaseChoice: result.advice?.phase?.choice ?? null,
      phaseProbabilities: result.advice?.phase?.probabilities ?? null,
      contextTokens: context.tokens,
      contextKnown: context.known,
      comparison: selected.decision.comparison,
      // A turn that started before a classifier switch routes on its own classifier's answer, but the
      // pane now labels the new one: its readings stay off the view.
      ...(cfg.classifier === router.config.classifier
        ? {
            error: result.error,
            health: healthOf(clientOf(router, cfg.classifier), cfg.classifier),
            adviceMs,
            adviceChoice: classifierReading(result.advice)?.choice ?? null,
            probabilities: classifierReading(result.advice)?.probabilities ?? null,
            estimate: selected.decision.estimate ?? null,
            activityChoice: activity.predicted,
            activityProbabilities: result.advice?.activity?.probabilities ?? null,
          }
        : {}),
    });
    return { loop: selected, version };
  } finally {
    signal.removeEventListener('abort', cancel);
    router.controllers.delete(controller);
    if (router.turnControllers.get(e.turnId) === controller) router.turnControllers.delete(e.turnId);
  }
}
function stepFacts(cfg, router, loop, e, messages, context, includeConsultedFailure = false) {
  return nativeFacts(cfg, loop, {
    messages,
    prompt: router.prompts.get(e.turnId),
    effort: e.effort,
    turnId: e.turnId,
    contextTokens: context.tokens,
    learned: router.learned,
    progress: isProgressOrigin(router.turnOrigins.get(e.turnId)),
    includeConsultedFailure,
  });
}

// The transcript, or null when it cannot be read: a continuation then keeps its route.
async function transcript($) {
  try {
    return await $.session.messages({ as: 'api' });
  } catch {
    return null;
  }
}

// The activity a route runs for, as the view labels it: only activity routing `on` applies one.
const activityLabel = (cfg, decision) => (cfg.activityRouting === 'on' ? (decision.activity ?? null) : null);

// Effort-first ranks feasible pairs. Native pass-throughs are observed separately at dispatch.
function holdStepEffort(router, cfg, e, loop) {
  if (effortFirst(cfg) && !loop.decision?.effortOverride) return loop;
  return holdWireEffort(loop, wireHoldFor(router, cfg, e));
}

// The same hold as the trace records it, so replay holds the effort the live step did.
const wireHoldFor = (router, cfg, e) =>
  wireHoldOf(cfg, {
    index: e.index,
    turnId: e.turnId,
    first: router.firstEffort,
    queued: carriesInput(router, e),
  });

const carriesInput = (router, e) => router.queued.step?.turnId === e.turnId && router.queued.step.index === e.index;

// The row of a queued prompt as it enters a running turn, before the step that carries it. A task notification or
// another session's message is delivered the same way and keeps the hold: only a person's text counts.
function noteDelivery(router, e) {
  if (e.agentId || e.message.name !== 'queued_command') return;
  const kind = originKind(e.origin);
  const carries = (text) => e.message.content.some((block) => block.text?.includes(text));
  if (kind === 'composer' || kind === 'bridge' || (kind === 'unclassified' && takeQueuedText(router, carries)))
    router.queued.delivered = true;
}

// Takes the first text an SDK host queued that matches. Each one is delivered once, so a later row cannot match it.
function takeQueuedText(router, matches) {
  const at = router.queued.sdk.findIndex(matches);
  if (at >= 0) router.queued.sdk.splice(at, 1);
  return at >= 0;
}

// A tool continuation whose turn shows stronger work than its route was chosen for moves up once (observedMove). Only
// tool calls after the last applied review count (`loop.observedFrom`): the review judged the ones before. The
// transcript is read only when some activity's route at this tier is stronger than the running one.
async function moveOnObserved($, router, cfg, loop, e, context, nativeModel) {
  if (cfg.routingEngine === 'auto' || !canMoveUp(cfg, loop.decision, e.effort)) return loop;
  const messages = await transcript($);
  if (!messages) return loop;
  const currentLoop = withHistoryCursor(loop, messages.length);
  const facts = stepFacts(cfg, router, currentLoop, e, messages, context);
  const observed = routingBucket(
    observedActivity(
      messages,
      observedActivityBoundary(promptIndex(messages), currentLoop.observedFrom) ?? messages.length,
    ),
  );
  const observedHolds = await routingHoldsOf($, cfg, router);
  const now = Date.now();
  const traceInput = {
    observed,
    nativeModel,
    facts,
    contextKnown: context.known,
    accountHolds: observedHolds,
    // The holds in force for this move, recorded so replay reaches the same conclusion the live turn did.
    held: heldAsSeen(heldIds(cfg, currentLoop.held, observedHolds, now), currentLoop.resolutions),
    now,
  };
  const moved = holdStepEffort(router, cfg, e, observedMove(cfg, currentLoop, traceInput));
  if (cfg.routingEngine === 'shadow') traceOp(router, e, cfg, 'observed', traceInput, moved, messages);
  if (moved === currentLoop || sameConsultDemand(cfg, currentLoop, moved, facts)) return currentLoop;
  // A move that only raised the effort did not reach the wire (holdStepEffort): nothing changed to announce or price.
  if (moved.decision.model === currentLoop.decision.model && moved.decision.effort === currentLoop.decision.effort)
    return currentLoop;
  moved.checkpointPrefix = { count: messages.length, signature: historySignature(messages) };
  addDecision(
    router,
    e.turnId,
    decisionRow({
      at: Date.now(),
      kind: 'observed',
      engine: cfg.routingEngine,
      origin: router.turnOrigins.get(e.turnId) ?? 'unknown',
      mode: cfg.routingMode?.mode ?? null,
      decision: moved.decision,
      facts,
    }),
  );
  announceSwitch($, null, cfg, currentLoop.decision, moved.decision);
  // Replies from here on are labelled with the moved activity; the classifier's answer stays as recorded.
  const turn = router.turnActivities.get(e.turnId);
  if (turn) router.turnActivities.set(e.turnId, { ...turn, label: moved.decision.activity });
  await updateView($, router, {
    estimate: moved.decision.estimate ?? null,
    comparison: null,
    ...switchView(currentLoop.decision, moved.decision, activityLabel(cfg, moved.decision), Date.now()),
  });
  return moved;
}

function reviewCandidate(router, cfg, e, loop, input, wire) {
  const prior = wire?.reassess;
  const proposed = cfg.routingEngine === 'auto' ? rankAuto(cfg, loop, input, wire) : chooseRoute(cfg, loop, input);
  const selected = holdStepEffort(router, cfg, e, proposed);
  if (sameConsultDemand(cfg, loop, selected, input.facts)) {
    if (wire) wire.reassess = prior;
    return null;
  }
  if (wire?.reassess && loop.consultHold?.turnId === e.turnId) {
    const reassess = wire.reassess;
    wire.reassess = (hold) => {
      const checked = reassess(hold);
      return sameConsultDemand(cfg, loop, checked, input.facts) ? loop : checked;
    };
  }
  return selected;
}

// Inside a turn the classifier is asked again every `policy.reviewEveryRequests` requests, in the background: a step
// never waits for it. The answer applies at the first step after it arrives, as a decision on the same task
// (sameTaskOf), so the tier and the activity can move either way: up on the usual votes, down only past the dwell and a
// checkpoint (completedSince). Pinned turns and a native fallback are left alone; a failed read or ask changes nothing.
async function reviewMidTurn($, router, cfg, loop, e, { context, nativeModel, availableModels }, assessment) {
  const review = router.reviews.get(e.turnId);
  if (review?.answer) {
    router.reviews.delete(e.turnId);
    // An answer about a history that compaction or a rewind replaced is dropped.
    if (!review.answer.advice || servesOneTurn(loop.decision) || review.generation !== loop.generation) return loop;
    // Only the advice is from the review; the checkpoint, context and cache facts are read now.
    const messages = await transcript($);
    if (!messages || historySignature(messages, review.observedUpTo) !== review.prefix) return loop;
    // Appends preserve the task evidence, but a command-only phase cannot authorize work after its snapshot.
    const advice =
      messages.length === review.observedUpTo ? review.answer.advice : { ...review.answer.advice, phase: null };
    const reviewHolds = await routingHoldsOf($, cfg, router);
    const now = Date.now();
    const currentLoop = withHistoryCursor(loop, messages.length);
    const facts = {
      ...stepFacts(cfg, router, currentLoop, e, messages, context),
      midTurn: true,
      ...planAt(router, cfg, context, now),
    };
    const traceInput = {
      facts,
      advice,
      pin: null,
      nativeModel,
      contextKnown: context.known,
      availableModels,
      accountHolds: reviewHolds,
      now,
    };
    traceInput.held = heldIds(cfg, currentLoop.held, reviewHolds, traceInput.now);
    const selected = reviewCandidate(router, cfg, e, currentLoop, traceInput, assessment.wire);
    if (!selected) return { ...currentLoop, reviewedAt: currentLoop.requests };
    if (cfg.routingEngine === 'shadow') traceOp(router, e, cfg, 'choose', traceInput, selected, messages);
    const previous = loop.decision;
    if (previous && (previous.model !== selected.decision.model || previous.effort !== selected.decision.effort))
      selected.checkpointPrefix = { count: messages.length, signature: historySignature(messages) };
    const configured = router.turnConfigs.get(e.turnId)?.configured ?? router.config;
    const alt = shadowProposal(configured, currentLoop, selected, {
      facts,
      advice,
      pin: null,
      // A keyword turn is never reviewed (servesOneTurn).
      keyword: null,
      nativeModel,
      contextKnown: context.known,
      availableModels,
      accountHolds: traceInput.accountHolds,
      now,
      mode: cfg.routingMode?.mode ?? DEFAULTS.mode,
      offSwitches: router.offSwitches,
    });
    assessment.alt = alt;
    recordChoice(router, e.turnId, assessment.wire, {
      at: Date.now(),
      kind: 'review',
      origin: router.turnOrigins.get(e.turnId) ?? 'unknown',
      mode: cfg.routingMode?.mode ?? null,
      advice,
      decision: selected.decision,
      facts,
      sameTask: sameTaskOf(cfg, advice, facts),
      engine: configured.routingEngine,
      alt,
    });
    if (previous && (previous.model !== selected.decision.model || previous.effort !== selected.decision.effort)) {
      announceSwitch($, assessment.wire, cfg, previous, selected.decision);
      if (!assessment.wire) applyReviewLabel(router, e.turnId, selected.decision);
      await choiceView(
        $,
        router,
        assessment.wire,
        switchView(previous, selected.decision, activityLabel(cfg, selected.decision), Date.now()),
      );
    }
    // The pane shows the readings behind the route; a review by a classifier the pane no longer labels keeps them off.
    if (cfg.classifier === router.config.classifier)
      await choiceView($, router, assessment.wire, {
        comparison: selected.decision.comparison,
        adviceChoice: classifierReading(advice).choice ?? null,
        probabilities: classifierReading(advice).probabilities ?? null,
        estimate: selected.decision.estimate ?? null,
        activityChoice: advice.activity?.choice ?? null,
        activityProbabilities: advice.activity?.probabilities ?? null,
        goal: selected.decision.goal,
        taskPhase: selected.decision.taskPhase,
        phaseChoice: advice.phase?.choice ?? null,
        phaseProbabilities: advice.phase?.probabilities ?? null,
      });
    // Tool calls up to the review's snapshot were judged by it; later ones can still move the route up.
    return { ...selected, observedFrom: review.observedUpTo };
  }
  const every = cfg.policy.reviewEveryRequests;
  if (review || every === 0 || !loop.decision?.tier || servesOneTurn(loop.decision)) return loop;
  if ((loop.requests ?? 0) - (loop.reviewedAt ?? 0) < every) return loop;
  const job = {
    controller: new AbortController(),
    generation: loop.generation,
    observedUpTo: 0,
    prefix: null,
    answer: null,
  };
  router.reviews.set(e.turnId, job);
  try {
    const [credentials, messages] = await Promise.all([
      resolveCredentials(activeClassifier(cfg), (name) => settingOf($, router, name)),
      $.session.messages({ as: 'api' }),
    ]);
    Object.assign(job, { observedUpTo: messages.length, prefix: historySignature(messages) });
    const facts = stepFacts(cfg, router, loop, e, messages, context);
    reviewClientOf(router, cfg.classifier)
      .ask({
        request: (url, init) => $.http.fetch(url, init),
        sleep: (ms, args) => $.clock.sleep(ms, args),
        config: cfg,
        apiKey: credentials.apiKey,
        endpoint: credentials.endpoint,
        prompt: facts.prompt,
        turns: facts.turns,
        activeGoal: router.turnGoals.get(e.turnId)?.goal,
        currentStep: currentStepText(messages, facts.prompt, cfg.context),
        fileExcerpt: router.turnFiles.get(e.turnId)?.brief?.text,
        fileDigest: router.turnFiles.get(e.turnId)?.brief?.digest,
        unreadBrief: unreadBriefOf(
          router.turnOrigins.get(e.turnId),
          router.turnFiles.get(e.turnId)?.names ?? [],
          router.turnFiles.get(e.turnId)?.brief,
        ),
        signal: job.controller.signal,
      })
      .then((answer) => {
        if (router.reviews.get(e.turnId) === job) job.answer = answer;
      })
      .catch(() => {
        if (router.reviews.get(e.turnId) === job) router.reviews.delete(e.turnId);
      });
  } catch {
    router.reviews.delete(e.turnId);
    return loop;
  }
  return { ...loop, reviewedAt: loop.requests ?? 0 };
}

// A routed reply's metrics in the view, with the tier that served it, and added to the turn's activity record with its list price (`routedUsd`, null when unpriced) and, when its tier served it, its route.
async function publishReply(
  $,
  router,
  turnId,
  request,
  response,
  tier,
  route,
  routedUsd,
  cause = /** @type {string | null} */ (null),
) {
  const turn = router.turnActivities.get(turnId);
  const metrics = responseMetrics(router.view, response, tier, Date.now());
  await updateView($, router, {
    ...metrics,
    delegatedModel: request.model,
    delegatedEffort: request.effort ?? null,
  });
  if (turn)
    router.turnActivities.set(turnId, {
      ...turn,
      requests: turn.requests + 1,
      inputTokens: turn.inputTokens + (metrics.inputTokens ?? 0),
      outputTokens: turn.outputTokens + (metrics.outputTokens ?? 0),
      routedUsd: Number.isFinite(routedUsd) ? (turn.routedUsd ?? 0) + routedUsd : turn.routedUsd,
      pricedRequests: turn.pricedRequests + (Number.isFinite(routedUsd) ? 1 : 0),
      unpriced: cause ? { ...turn.unpriced, [cause]: (turn.unpriced?.[cause] ?? 0) + 1 } : turn.unpriced,
      routes: tier ? { ...turn.routes, [route]: (turn.routes[route] ?? 0) + 1 } : turn.routes,
    });
}

// Substitutions identify the responding model, but not the effort it used.
function replyEffort(request, response) {
  return isSameModel(request.model, response.usage?.model) ? (request.effort ?? null) : null;
}

// Keep timings in session memory only, and out of selection and replay traces.
function observeSessionSpeed(router, next, { cfg, loop, request, response, at, turnId }) {
  if (
    sessionPolicy(cfg) &&
    next.current() &&
    next.timing?.elapsedMs > 0 &&
    !loop.decision.pinned &&
    !loop.decision.keyword &&
    ['end_turn', 'tool_use'].includes(response.stopReason) &&
    isSameModel(request.model, response.usage?.model)
  ) {
    const usage = response.usage;
    const observation = {
      provider: cfg.provider,
      activity: loop.decision.activity,
      model: usage.model,
      effort: request.effort ?? null,
      at,
      elapsedMs: next.timing.elapsedMs,
      inputTokens: usage.input_tokens + usage.cache_creation_input_tokens + usage.cache_read_input_tokens,
      outputTokens: usage.output_tokens,
      cacheReadTokens: usage.cache_read_input_tokens,
    };
    router.speed = { samples: recordSpeed(router.speed?.samples, observation), observation, turnId };
  }
}

// Only decorate the render copy: the view shared with the engine survives a reload.
function paneSnapshot(router, view) {
  const { speed, config } = router;
  const snapshot = view.routeSnapshot;
  if (
    !speed ||
    !view.routeDetails ||
    !sessionPolicy(config) ||
    speed.turnId !== view.activeTurnId ||
    snapshot?.engine !== 'auto' ||
    !Array.isArray(snapshot.candidates)
  )
    return snapshot;
  return {
    ...snapshot,
    candidates: speedRows(speed.samples, { ...speed.observation, at: Date.now() }, snapshot.candidates, config),
  };
}

// Publish usage only after the reply wins its versioned write. On a conflict,
// saveReply can still show a current Auto reply without touching the winning loop.
async function observeRouted($, router, next, step) {
  const { turnId, cfg, loop, loopVersion, request, sentAt, learned, response, nativeModel } = step;
  // When the reply arrived: the awaits below can cross midnight or the hour it is kept under.
  const at = Date.now();
  const ttl = await cacheTtlOf($);
  keepWarm($, router, ttl);
  let observed = observeAndLearn(router, cfg, loop, {
    episodeStep:
      episodePolicy(cfg) && !loop.decision.pinned && !loop.decision.keyword && !loop.decision.effortOverride
        ? {
            reason: loop.decision.reason,
            demand: loop.decision.auto?.demand,
            first: request.index === 0,
            choice: loop.auto?.advice?.choice,
          }
        : null,
    usage: response.usage,
    requestedModel: request.model,
    effort: request.effort ?? null,
    stopReason: response.stopReason,
    now: at,
    ttl,
  });
  if (sessionPolicy(cfg)) {
    if (
      loop.requests === 0 &&
      loop.decision.auto?.targetReason === 'session' &&
      ['end_turn', 'tool_use'].includes(response.stopReason) &&
      isSameModel(request.model, response.usage?.model)
    )
      observed.discovery = true;
    else if (
      observed.discovery &&
      (loop.decision.effortOverride || !response.stopReason || !isSameModel(request.model, response.usage?.model))
    )
      observed.discovery = false;
  }
  if (response.stopReason === null) observed.suspended = true;
  if (cfg.routingEngine === 'auto' && response.usage?.model && !isSameModel(request.model, response.usage.model))
    observed = observeAutoFallback(cfg, observed, {
      requestedModel: request.model,
      effort: request.effort,
      usage: response.usage,
    });
  if (cfg.routingEngine === 'auto' && loop.auto?.savedPin) {
    observed.switchedAt = loop.auto.savedPin.switchedAt;
    observed.servedRoute = loop.auto.savedPin.servedRoute;
  }
  const effort = replyEffort(request, response);
  const compared = await compareYours($, router, loop, response, effort, nativeModel, ttl, cfg);
  if (compared) observed.yoursBy = compared.states;
  // A model replied while this request was in flight (clearAgentHeld): its streak ends in the same write, so the
  // pending clear never loses this reply's usage to a version conflict.
  const pending = mergeAgentClears(router, observed);
  observed = pending.loop;
  const written = await saveReply($, router, next, observed, loopVersion, request, response);
  if (!written) {
    if (cfg.routingEngine === 'shadow') router.trace?.reasons.add('gap');
    return;
  }
  // Recorded as soon as the loop took it: a failure below must not leave the request to read as unanswered.
  if (cfg.routingEngine === 'shadow') recordTraceResponse(router, request, request, response, compared?.ttl, at);
  if (pending.applied) {
    router.agentClears.clear();
    await updateView($, router, { holds: await holdsAfter($, router, observed.held) }).catch(() => {});
  }
  const reply = { turnId, request, usage: response.usage, ttl: compared?.ttl, at: sentAt, learned };
  weighCompaction(router, cfg, loop, reply);
  // A substituted reply is not the tier's: the strip and trend must not count it as one.
  const tier = isSameModel(request.model, response.usage?.model) ? loop.decision.tier : null;
  observeSessionSpeed(router, next, { cfg, loop, request, response, at, turnId });
  const route = `${request.model}@${request.effort ?? 'session'}`;
  // Why the usage record leaves this reply out, when it does (UNPRICED_CAUSES).
  const observedUsd = compared?.reply?.routedUsd ?? observedReplyUsd(cfg, response.usage, compared?.ttl, at);
  const cause = !compared
    ? response.usage?.model
      ? 'error'
      : 'usage'
    : compared.reply
      ? null
      : observedUsd !== null
        ? 'comparison'
        : (unpricedCause(cfg, {
            usage: response.usage,
            served: { model: response.usage.model, effort },
            yours: { model: nativeModel },
            ttl: compared.ttl,
          }) ?? 'error');
  await publishReply($, router, turnId, request, response, tier, route, observedUsd, cause);
  // Kept by model id, under the model that served it: a substitute's cost is not the requested model's, and a models
  // key can name another model later.
  const idOf = (model) => modelSpec(cfg, model)?.id ?? model;
  if (compared || observedUsd !== null)
    await addUsageEntry($, router, {
      turnId,
      compared: compared ?? { reply: null },
      observedUsd,
      tier,
      route: `${idOf(response.usage?.model ?? request.model)}@${effort ?? 'session'}`,
      yours: idOf(nativeModel),
      byId: Object.fromEntries(Object.entries(compared?.replies ?? {}).map(([alias, r]) => [cfg.models[alias].id, r])),
      usage: response.usage,
      at,
      // Judged by the loop as it was before this reply (`loop`), which still holds the model's last cache state.
      cacheLoss: compared?.ttl
        ? cacheLossOf(cfg, loop, {
            usage: response.usage,
            effort,
            ttl: compared.ttl,
            now: at,
            requested: request.model,
          })
        : null,
    });
}

// Compaction shadow (compact-shadow.mjs): when this reply is the first after Router moved the main thread to another
// model, the turn's row of that switch records what compacting first would have cost and what the switch wrote. It
// only records: nothing compacts and no route changes. `loop` is as it was before the reply.
function weighCompaction(router, cfg, loop, { turnId, request, usage, ttl, at, learned }) {
  const last = loop.lastRequest;
  if (!last || !usage || isSameModel(request.model, last.model) || !isSameModel(request.model, usage.model)) return;
  const written = [usage.input_tokens, usage.cache_creation_input_tokens, usage.cache_read_input_tokens];
  if (!written.every((n) => Number.isSafeInteger(n) && n >= 0)) return;
  const [input, creation, read] = written;
  // A shorter prompt is a history compacted or rewound since the last reply: there was no full context to carry over.
  if (input + creation + read < last.tokens * HISTORY_SHRINK) return;
  const rows = router.turnDecisions.get(turnId) ?? [];
  const onModel = (row) =>
    typeof row.route === 'string' && isSameModel(request.model, row.route.slice(0, row.route.lastIndexOf('@')));
  const choices = rows.filter((row) => ['start', 'review', 'observed'].includes(row.kind));
  // The switch is the first of the latest rows that name the new model.
  const chosen = choices[choices.findLastIndex((row) => !onModel(row)) + 1];
  // A pin is the user's move, not Router's.
  if (!chosen || chosen.pinned) return;
  const proposal = compactProposal({
    config: cfg,
    from: { id: last.model, effort: last.effort },
    to: { id: usage.model, effort: request.effort ?? null },
    tokens: last.tokens + last.outputTokens,
    states: loop.models,
    requests: loop.requests,
    learned,
    at,
    ttl,
    horizon: cfg.policy.downgradeHorizonTurns,
    turnStart: request.index === 0,
    // A held model cannot write a summary of its own conversation.
    failing: chosen.stuck === true || chosen.fromHeld === true,
  });
  // An automatic cache reports no write: the input it missed is what it now holds.
  const automatic = cachePolicy(cfg, usage.model).mode === 'automatic';
  const compact = { ...proposal, wrote: automatic ? input + creation : creation };
  router.turnDecisions.set(
    turnId,
    rows.map((row) => (row === chosen ? { ...row, compact } : row)),
  );
}

// observeResponse, and the reply added to what the router has learned about its model's cache. Synchronous, so no reply is lost between
// the awaits of a turn; the store is written when the turn completes.
function observeAndLearn(router, cfg, loop, reply) {
  const observed = observeResponse(cfg, loop, reply);
  const next = learnFromReply(cfg, router.learned, loop, observed, reply);
  if (next !== router.learned) {
    router.learned = next;
    router.learnedDirty = true;
  }
  return observed;
}

const LEARNED_KEY = 'cache:learned:v1';

// The record read at the start, from a timer: a model's counts from other sessions count from the first turn.
async function loadLearned($, router) {
  const stored = readLearned(await $.store.get(LEARNED_KEY));
  router.learned = mergeLearned(stored, router.learned);
}

// Written when a turn that learned something completes, not per reply: one read and one write for the turn. Another
// session's newer counts for a model win, so a model two sessions share keeps the newer reading.
async function flushLearned($, router) {
  if (!router.learnedDirty) return;
  router.learnedDirty = false;
  try {
    const stored = readLearned(await $.store.get(LEARNED_KEY));
    router.learned = mergeLearned(router.learned, stored);
    await $.store.set(LEARNED_KEY, storedLearned(router.learned));
  } catch {
    // The counts stay in memory; the next turn that learns something writes them again.
  }
}

// The main conversation's prompt-cache lifetime (sessionCacheTtl), or null when a reading fails. $.env.get takes literal
// names only. A plan subscriber is one whose replies report plan rate limits; a usage without them is not one.
async function cacheTtlOf($) {
  try {
    const settings = await $.settings.read();
    const usage = await $.session.usage();
    return sessionCacheTtl({
      reported: usage?.promptCache?.ttl,
      force5m: await $.env.get('FORCE_PROMPT_CACHING_5M'),
      envTtl: await $.env.get('CLAUDE_CODE_PROMPT_CACHE_TTL'),
      settingTtl: settings.promptCacheTtl,
      enable1h: await $.env.get('ENABLE_PROMPT_CACHING_1H'),
      subscriber: (usage?.rateLimits ?? []).some((limit) => limit.kind === 'five_hour' || limit.kind === 'seven_day'),
    });
  } catch {
    return null;
  }
}

// A main reply against every configured model (compareModels): the loop's next states, the reply's prices by models
// key, and `reply`, its prices against your model now, or null. The readout never breaks a turn. A reply whose cache
// lifetime cannot be read still moves the models' caches and is not counted; any other failure leaves the loop's
// states as they were and counts nothing.
async function compareYours($, router, loop, response, servedEffort, nativeModel, ttl, cfg) {
  try {
    if (!response.usage?.model) return null;
    const view = router.view ?? (await readView($, router));
    const compared = compareModels(cfg, loop.yoursBy ?? {}, {
      usage: response.usage,
      served: { model: response.usage.model, effort: servedEffort },
      effort: view.nativeEffort ?? null,
      ttl,
      now: Date.now(),
      yours: nativeModel,
    });
    return { ...compared, ttl };
  } catch {
    return null;
  }
}

// A routed reply, priced against your model now, added to the turn's running replies, which the view counts at once
// and turn.complete adds to the usage record. `route` is the served model's `id@effort`, `yours` your model's id,
// `byId` the reply priced against each model as yours, keyed by model id; `at` when the reply arrived (ms).
async function addUsageEntry(
  $,
  router,
  { turnId, compared, observedUsd, tier, route, yours, byId, usage, at, cacheLoss },
) {
  try {
    const view = router.view ?? (await readView($, router));
    if (compared.reply || Number.isFinite(observedUsd)) {
      const turn = router.turnActivities.get(turnId);
      const entry = replyEntry({
        at,
        mode: turn?.routingMode ?? view.routingMode?.mode ?? DEFAULTS.mode,
        activity: tier ? (turn?.label ?? null) : null,
        tier,
        route,
        yours,
        reply: compared.reply,
        observedUsd,
        replies: byId,
        usage,
        cacheLoss,
      });
      router.turnUsage.set(turnId, [...(router.turnUsage.get(turnId) ?? []), entry]);
      await updateView($, router, ledgerView(router, ['usage']));
    }
  } catch {}
}

// A finished turn's replies, and the switch that started it, added to this session's usage record. The turn leaves
// the running replies in the tick it enters the held record, so a view written at any point counts it once. A failed
// store write keeps it in the held record, which the next turn writes; a failed read or a Reset before that drops it
// from both.
async function flushUsage($, router, turnId, switched) {
  try {
    await addToLedger($, router, 'usage', (record, now) => {
      // Read here, not before the awaits: a reply can still join the turn while the record is read.
      const entries = router.turnUsage.get(turnId) ?? [];
      router.turnUsage.delete(turnId);
      return recordUsage(record, entries, { switched, now });
    });
  } catch {
  } finally {
    router.turnUsage.delete(turnId);
    await updateView($, router, ledgerView(router, ['usage'])).catch(() => {});
  }
}

// A turn's prompt, its origin and the classifier's request text. A progress turn asks about the goal it serves, with
// its report as dialogue (progressInput); without a goal from this session it reads as before. A goal origin's prompt
// becomes the goal.
async function startTurn($, router, e) {
  // Each turn reads the account holds again, another session's included (accountHoldsOf).
  router.accountHolds = null;
  const { sessionEpoch } = router;
  const epoch = ++router.goalEpoch;
  router.goalTurnId = e.turnId;
  router.mainTurnId = e.turnId;
  router.queued = { sdk: [], delivered: false, step: null };
  if (!(await ensureInitialized($, router)) || router.sessionEpoch !== sessionEpoch) return;
  await fixTurnConfig($, router, e.turnId, sessionEpoch);
  if (router.sessionEpoch !== sessionEpoch) return;
  const typed = userText(e.text);
  const text = maskedClip(typed, router.config.context);
  const origin = originOfTurn(router, e);
  router.turnOrigins.set(e.turnId, origin);
  const sessionId = await $.session.id();
  // A turn started meanwhile owns the goal; this turn still asks the classifier about its own prompt.
  router.prompts.set(e.turnId, text);
  // Before the prompt is clipped: a cut path can name another file.
  // A `!` command that Claude answers starts a turn with its output alone.
  router.turnFiles.set(e.turnId, { names: namedFiles(typed), untyped: Boolean(e.text) && !typed });
  if (consultEnabled(router.config, 'failure', router.view?.mode)) router.consultPrompts.set(e.turnId, typed);
  if (router.goalEpoch !== epoch || router.goalTurnId !== e.turnId) return;
  const previous = router.goal?.sessionId === sessionId ? router.goal.text : null;
  const candidate = isGoalOrigin(origin) ? text : null;
  router.turnGoals.set(e.turnId, {
    sessionId,
    previous,
    previousRecord: previous ? router.goal : null,
    candidate,
    goal: previous,
  });
  if (isProgressOrigin(origin) && previous) {
    router.prompts.set(e.turnId, router.goal.text);
    router.progressNotes.set(e.turnId, text);
  }
}

// A rewind into a different branch need not reduce the engine count. Retain no transcript text,
// and check only at turn boundaries, using the normalized snapshot already read for the decision.
function prepareTurnHistory(loop, messages) {
  const prior = loop.checkpointPrefix;
  const replacedHistory = Boolean(prior && historySignature(messages, prior.count) !== prior.signature);
  const current = withHistoryCursor(replacedHistory ? resetHistory(loop) : loop, messages.length);
  const prompt = promptIndex(messages);
  current.observedFrom = prompt >= 0 ? prompt + 1 : null;
  current.checkpointPrefix = { count: messages.length, signature: historySignature(messages) };
  return { current, replacedHistory };
}

function validGoalRecord(record, messages) {
  return Boolean(record && historySignature(messages, record.prefixCount) === record.prefix);
}

function consultationHolds(router, cfg, loop, input, early) {
  return early?.job?.advice
    ? heldIds(cfg, loop.held, router.accountHolds?.value ?? input.accountHolds, input.now)
    : input.held;
}

function reusableConsult(router, e, cfg, step, early) {
  return (
    early?.configured === step.configured &&
    early?.mode === cfg.routingMode?.mode &&
    early?.goalRecord === (router.turnGoals.get(e.turnId)?.previousRecord ?? null)
  );
}

function validateGoal(router, turnId, messages) {
  const pending = router.turnGoals.get(turnId);
  const record = pending?.previousRecord;
  if (!record || validGoalRecord(record, messages)) return;
  if (router.goal === record) router.goal = null;
  const note = router.progressNotes.get(turnId);
  if (note) {
    router.prompts.set(turnId, note);
    router.progressNotes.delete(turnId);
  }
  router.turnGoals.set(turnId, { ...pending, previous: null, previousRecord: null, goal: null });
}

function rememberGoal(router, turnId, advice, threshold, prefix) {
  const pending = router.turnGoals.get(turnId);
  if (!pending?.candidate || router.goalTurnId !== turnId) return;
  const text = continuedGoal(pending.previous, pending.candidate, advice?.continuation, threshold);
  const retained = text && text === pending.previous && advice?.continuation > 0.5;
  router.goal = text
    ? retained
      ? pending.previousRecord
      : {
          sessionId: pending.sessionId,
          text,
          prefixCount: prefix.count,
          prefix: prefix.signature,
        }
    : null;
  router.turnGoals.set(turnId, { ...pending, goal: text });
}

function clearGoal(router) {
  router.goal = null;
  router.goalTurnId = null;
  router.goalEpoch += 1;
  router.turnGoals.clear();
  // A notification must not keep a goal that a rewind/compaction invalidated.
  for (const [turnId, note] of router.progressNotes) router.prompts.set(turnId, note);
  router.progressNotes.clear();
}

// A turn with nothing to judge: a pin, or a prompt that holds nothing a person typed. It keeps the route, and is no
// outage.
const asksNothing = (router, turnId, explicit) => explicit || router.turnFiles.get(turnId)?.untyped === true;

async function askTurnClassifier($, router, cfg, credentials, asked, signal, goal, origin, names = []) {
  const started = Date.now();
  const entry = activeClassifier(cfg);
  const typed = origin === 'composer' && !COMMAND_PROMPT.test(asked.prompt);
  const brief = credentials.missing || !typed ? null : await namedBrief($, cfg, router, names, entry.timeoutMs);
  // The file read spends the classifier's own deadline, so the turn waits no longer for it.
  const timeoutMs = brief ? Math.max(1, entry.timeoutMs - (Date.now() - started)) : entry.timeoutMs;
  const result = await clientOf(router, cfg.classifier).ask({
    request: (url, init) => $.http.fetch(url, init),
    sleep: (ms, args) => $.clock.sleep(ms, args),
    config: { ...cfg, classifiers: { ...cfg.classifiers, [cfg.classifier]: { ...entry, timeoutMs } } },
    apiKey: credentials.apiKey,
    endpoint: credentials.endpoint,
    ...asked,
    ...goal,
    fileExcerpt: brief?.text,
    fileDigest: brief?.digest,
    unreadBrief: unreadBriefOf(origin, names, brief),
    signal,
  });
  if (!brief) return result;
  return { ...result, brief: sentBrief(brief, result) };
}

// A refused or blocked request sent nothing.
const sentBrief = (brief, result) => (classifierSent(result.error) ? brief : { reason: 'not-asked' });

const unreadBriefOf = (origin, names, brief) => TYPED_ORIGINS.includes(origin) && unreadDocument(names, brief?.path);

// A review of the turn reads the same excerpt and digest, so it judges with no less than the choice did.
function keepBrief(router, turnId, result) {
  const files = router.turnFiles.get(turnId);
  if (files && result.brief?.text) files.brief = result.brief;
}

function currentConsultRoute(cfg, loop, e) {
  const heldStandIn = cfg.routingEngine === 'table' && loop.decision?.reason === 'model-held';
  if (heldStandIn || servesOneTurn(loop.decision) || loop.decision?.effortOverride) {
    const persisted =
      cfg.routingEngine === 'auto'
        ? restoreSavedPin(loop).auto?.incumbent
        : (loop.route ?? resolveRoute(cfg, loop.lastRoute ?? cfg.baselineTier, loop.lastActivity));
    if (persisted && Object.hasOwn(cfg.models, persisted.model)) return persisted;
  }
  const id = loop.lastRequest?.model ?? loop.decision?.model ?? e.model;
  return {
    model: modelAlias(cfg, id) ?? modelAlias(economicConfig(cfg, loop), id),
    effort: loop.decision && isSameModel(loop.decision.model, id) ? loop.decision.effort : (e.effort ?? null),
  };
}

function pairAt(cfg, loop, selected, input, e) {
  const current = currentConsultRoute(cfg, loop, e);
  const held = input.adviserHeld ?? input.held;
  const candidates =
    cfg.routingEngine === 'auto' && current.model
      ? consultationCandidates(cfg, loop, selected, input, current, held)
      : null;
  const pair = consultPair(cfg, {
    current,
    decision: selected.decision,
    nativeModel: input.nativeModel,
    allowed: input.availableModels,
    held,
    resolutions: loop.resolutions,
  });
  if (!pair || held.some((id) => samePhysicalModel(cfg, id, pair.fromModel, loop.resolutions))) return null;
  return canRetainConsult(cfg, loop, pair, pair.mainEffort, input, candidates) ? pair : null;
}

function canRetainConsult(cfg, loop, pair, effort, input, candidates) {
  const route = { model: pair.fromAlias, effort };
  if (candidates)
    return candidates.some(
      (candidate) =>
        candidate.eligible && candidate.route.model === route.model && candidate.route.effort === route.effort,
    );
  const incumbent = { ...loop, decision: { ...loop.decision, route, model: pair.fromModel } };
  if (
    !canTakeOver(cfg, incumbent, pair.fromModel, {
      ...input,
      contextTokens: nextContextTokens(input.facts),
      hasImages: input.facts.hasImages,
    })
  )
    return false;
  return !cashGate(economicConfig(cfg, loop), route, input.facts, input.now).blocked;
}

function consultationCandidates(cfg, loop, selected, input, incumbent, held) {
  const config = economicConfig(cfg, loop);
  return assessCandidates({
    ...input,
    config,
    facts: liveEvidence(config, loop, input).facts,
    held: heldAsSeen(held, loop.resolutions),
    incumbent,
    activity: selected.decision.activity,
    state: selected.auto?.state ?? loop.auto?.state ?? null,
  });
}

// Classification can be reused after the adviser wait, but the priced route cannot.
function proposalAfterSubmit(cfg, loop, input, e, step, early) {
  const chosen = selectEffortOrRoute(cfg, loop, input, e.model, step.wire);
  return keepEarlyAdvice(cfg, loop, chosen, input, e, step.wire, early?.job);
}

function keepEarlyAdvice(cfg, loop, proposed, input, e, wire, job) {
  if (!job?.advice) return proposed;
  const keep = (candidate) => {
    const pair = pairAt(cfg, loop, candidate, input, e);
    return pair &&
      !pair.unavailable &&
      pair.toModel === job.row.model &&
      samePhysicalModel(cfg, pair.fromModel, job.row.fromModel, loop.resolutions)
      ? keepConsultModel(cfg, loop, candidate, pair, input.facts)
      : candidate;
  };
  if (wire?.reassess) {
    const reassess = wire.reassess;
    wire.reassess = (hold) => keep(reassess(hold));
  }
  return keep(proposed);
}

function consultDemand(decision) {
  return decision?.auto?.demand ?? TIERS.indexOf(decision?.tier);
}

function sameConsultDemand(cfg, loop, selected, facts) {
  const held = loop.consultHold;
  if (!held || held.turnId !== loop.turnId || facts.failure || consultDemand(selected.decision) > held.demand)
    return false;
  const { decision } = selected;
  if (!decision?.route || decision.fallback || ['forced', 'reentry', 'context-fit'].includes(decision.reason))
    return false;
  const from = modelSpec(cfg, held.model)?.strength;
  const to = modelSpec(cfg, decision.model)?.strength;
  return Number.isFinite(from) && Number.isFinite(to) && to > from;
}

// Retain the incumbent's physical route and move history, not the route that won the preview. The classifier's
// demand still belongs to this turn. Auto's next decision has the same incumbent as the actual request.
function keepConsultModel(cfg, prior, selected, pair, facts) {
  const cell = cellForModel(cfg, pair.fromModel);
  const route = { model: pair.fromAlias, effort: pair.mainEffort };
  const decision = {
    ...selected.decision,
    tier: cell?.tier ?? prior.lastRoute ?? selected.decision.tier,
    route,
    model: pair.fromModel,
    effort: pair.mainEffort,
    reason: 'consulted',
    fallback: null,
    estimate: null,
    comparison: null,
    escalated: false,
  };
  return {
    ...selected,
    decision,
    route,
    lastRoute: decision.tier,
    consultHold: { turnId: selected.turnId, model: pair.fromModel, demand: consultDemand(selected.decision) },
    ...(selected.auto
      ? {
          auto: {
            ...selected.auto,
            incumbent: route,
            incumbentId: pair.fromModel,
            state: {
              ...selected.auto.state,
              ...acceptedConsultDemand(cfg, prior, selected, pair, facts),
              escalatedSignature: prior.auto?.state?.escalatedSignature ?? null,
              escalatedIndex: prior.auto?.state?.escalatedIndex ?? null,
            },
          },
        }
      : { state: { ...selected.state, escalatedSignature: prior.state.escalatedSignature } }),
  };
}

function acceptedConsultDemand(cfg, prior, selected, pair, facts) {
  const saved = restoreSavedPin(prior).auto;
  if (
    saved?.version === autoStateVersion(cfg) &&
    saved.generation === prior.generation &&
    samePhysicalModel(cfg, saved.incumbentId, pair.fromModel, prior.resolutions)
  )
    return { routedDemand: saved.state.routedDemand, routeCause: saved.state.routeCause };
  const { routedDemand, routeCause } = initialIncumbentState({
    config: economicConfig(cfg, prior),
    incumbent: { model: pair.fromAlias, effort: pair.fromEffort },
    facts,
    activity: selected.decision.activity,
  });
  return { routedDemand, routeCause };
}

function consultRows(router, sessionId) {
  const held = router.decisionRecord;
  return held?.sessionId === sessionId
    ? decisionsAfterReset(held.record, router.resetAt).rows.filter((row) => row.kind === 'consult')
    : [];
}

async function writeConsultDecision($, router, sessionId, row) {
  const held = router.decisionRecord;
  if (!held || held.sessionId !== sessionId || (await $.session.id()) !== sessionId || router.decisionRecord !== held)
    return false;
  if (Number.isFinite(router.resetAt) && row.at < router.resetAt) return false;
  const record = decisionsAfterReset(held.record, router.resetAt);
  const exists = record.rows.some((one) => one.id === row.id);
  held.record = exists
    ? { ...record, rows: record.rows.map((one) => (one.id === row.id ? row : one)) }
    : appendDecisions(record, [row], row.at);
  await $.store.set(`${DECISIONS_PREFIX}${sessionId}`, held.record);
  return true;
}

function rememberConsultAdvice(router, row, text) {
  if (!text) return;
  router.consultAdvice.set(row.id, { ...row, text });
  // The pane can only open the recent decision rows. Keep at most as much advice in memory as there are rows.
  if (router.consultAdvice.size > MAX_ROWS) {
    const oldest = router.consultAdvice.keys().next().value;
    router.consultOpen.delete(oldest);
    router.consultAdvice.delete(oldest);
  }
}

function clearConsults(router) {
  router.consultRunning?.ticker?.cancel();
  router.consultRunning?.controller.abort();
  router.consultRunning = null;
  router.consultContinuation = null;
  router.consultBatch = null;
  router.consultEarly.clear();
  router.consultAdvice.clear();
  router.consultOpen.clear();
  router.consultPrompts.clear();
  router.consultAttempts.clear();
}

function consultView(router, view, allowed, loop) {
  const configured = router.config;
  const cfg =
    configured.routingEngine === 'auto'
      ? { ...configured, routingMode: view.routingMode }
      : !view.routingMode
        ? configured
        : applyMode(configured, view.routingMode);
  const { enabled, when, model, effort, switchWhen } = cfg.consultant;
  const from = view.actualModel ?? view.selectedModel ?? view.nativeModel;
  const resolutions = loop?.resolutions ?? {};
  const current = {
    model: modelAlias(cfg, from) ?? modelAlias(economicConfig(cfg, { resolutions }), from),
    effort: view.effort ?? view.nativeEffort,
  };
  const tier = 'high';
  const activity = cfg.activityRouting === 'on' ? view.activity : null;
  const route = resolveRoute(cfg, tier, activity);
  const candidate = consultPair(cfg, {
    current,
    decision: { route, tier, activity },
    nativeModel: view.nativeModel,
    allowed,
    resolutions,
    held: heldIds(cfg, view.holds?.models ?? {}, view.holds?.accounts ?? {}, Date.now()),
  });
  const pair =
    candidate && !candidate.unavailable
      ? {
          fromModel: resolutions[candidate.fromModel] ?? candidate.fromModel,
          toModel: resolutions[candidate.toModel] ?? candidate.toModel,
          effort: candidate.effort,
          tier,
        }
      : null;
  const advice = Object.fromEntries(router.consultAdvice);
  return {
    consultant: { enabled, when, model, effort, switchWhen, pair },
    consulting: router.consultRunning?.display ?? null,
    advice,
    adviceOpen: [...router.consultOpen],
  };
}

function userSubmit(e, kind) {
  return !e.turnId && userPrompt(e, kind);
}

function userPrompt(e, kind) {
  return (
    !e.isMeta &&
    !e.command &&
    ['composer', 'bridge', 'sdk'].includes(kind) &&
    typeof e.text === 'string' &&
    Boolean(e.text.trim())
  );
}

function consultTimeGuard(next) {
  const start = next.budget?.remainingMs;
  return () => {
    const left = next.budget?.remainingMs;
    return Number.isFinite(start) && Number.isFinite(left) && left < start - left;
  };
}

async function earlyConsult($, router, e, next, kind) {
  const spentBudget = consultTimeGuard(next);
  const serial = router.consultSerial;
  // After a resume in this process the first prompt comes before turn.start reads the session's setup. Any other
  // prompt does not wait here: it must still see the consultation it cancelled.
  if (!router.setupUse && router.config?.consultant.enabled) await syncSetup($, router).catch(() => {});
  const config = router.config;
  const view = router.view;
  if (
    !view ||
    view.phase === 'unavailable' ||
    !consultEnabled(config, 'hard', view.mode) ||
    !userSubmit(e, kind) ||
    promptKeyword(userText(e.text)) ||
    router.prompts.has(router.mainTurnId) ||
    router.consultRunning
  )
    return null;
  const { sessionEpoch, mainSerial, goalEpoch, offSwitches, pinPresses } = router;
  const live = () =>
    !next.signal.aborted &&
    router.consultSerial === serial &&
    router.sessionEpoch === sessionEpoch &&
    router.mainSerial === mainSerial &&
    router.goalEpoch === goalEpoch &&
    router.offSwitches === offSwitches &&
    router.pinPresses === pinPresses &&
    router.config === config &&
    router.view?.mode === 'auto';
  const [{ config: cfg, configured }, nativeModel, sessionId, settings, loaded, verifiedView] = await Promise.all([
    turnConfigOf($, router),
    $.session.model(),
    $.session.id(),
    $.settings.read(),
    $.state.get({ ...LOOP, id: 'main' }),
    readView($, router),
  ]);
  const intent = pendingIntent(router, verifiedView);
  if (!live() || intent.explicit || verifiedView.intentUnverified || !settings || (await modeOf($, router)) !== 'auto')
    return null;
  const [messages, credentials] = await Promise.all([
    transcript($),
    resolveCredentials(activeClassifier(cfg), (name) => settingOf($, router, name)),
  ]);
  if (!messages || !live()) return null;
  const preview = { model: nativeModel, effort: view.nativeEffort, turnId: 'consult-preview' };
  const prior = resetEngine(
    router,
    cfg,
    configured,
    preview,
    prepareLoop(loaded.value ?? emptyLoop(configured, nativeModel), loaded.value?.lastMessageCount ?? messages.length),
    true,
  );
  const synthetic = [...messages, { role: 'user', content: e.text }];
  const { current: loop } = prepareTurnHistory(prior, synthetic);
  const context = await contextOf($, loop);
  const facts = nativeFacts(cfg, loop, {
    messages: synthetic,
    prompt: e.text,
    turnId: preview.turnId,
    effort: preview.effort,
    contextTokens: context.tokens,
    learned: router.learned,
  });
  const images = Boolean(e.attachments?.length);
  if (images) facts.hasImages = true;
  const anchor = router.goal;
  const goalRecord = anchor?.sessionId === sessionId && validGoalRecord(anchor, messages) ? anchor : null;
  const started = Date.now();
  const result = await askTurnClassifier(
    $,
    router,
    cfg,
    credentials,
    { prompt: facts.prompt, turns: facts.turns },
    next.signal,
    {
      activeGoal: goalRecord?.text ?? null,
      currentStep: facts.prompt,
    },
    kind,
    namedFiles(userText(e.text)),
  );
  if (!live()) return null;
  const adviceMs = classifierTimed(result.error) ? Date.now() - started : null;
  const pair = await hardConsultPair($, router, cfg, configured, loop, preview, settings, context, facts, result);
  const common = {
    configured,
    mode: cfg.routingMode?.mode,
    result,
    goalRecord,
    adviceMs,
    live,
  };
  // A native-only constraint cannot be worked around with advice on the rejected current model.
  if (!pair || (facts.hasImages && pair.from?.imageInput === false) || !live())
    return { ...common, job: null, attach: false };
  const job = await askConsultant($, router, cfg, {
    pair,
    trigger: 'hard',
    sessionId,
    messages,
    prompt: userText(e.text),
    images,
    live,
    signal: next.signal,
    fromModel: loop.resolutions[pair.fromModel] ?? pair.fromModel,
    contextTokens: consultContextTokens(context, loop),
    lastMoveAt: loop.modelChangedAt,
    spentBudget,
  }).catch(() => null);
  if (!job?.advice || !live()) return { ...common, job, attach: false };
  const [freshSettings, freshContext] = await Promise.all([$.settings.read().catch(() => null), contextOf($, loop)]);
  const refreshed = freshSettings
    ? await hardConsultPair($, router, cfg, configured, loop, preview, freshSettings, freshContext, facts, result)
    : null;
  const attach = Boolean(
    live() &&
      refreshed &&
      !refreshed.unavailable &&
      refreshed.toModel === pair.toModel &&
      samePhysicalModel(cfg, refreshed.fromModel, pair.fromModel, loop.resolutions),
  );
  return { ...common, job, attach };
}

async function hardConsultPair($, router, cfg, configured, loop, preview, settings, context, facts, result) {
  const allHolds = await accountHoldsOf($, cfg);
  const now = Date.now();
  const accountHolds = withoutDueAccountHolds(allHolds, now);
  const input = {
    facts: { ...facts, contextTokens: context.tokens, ...planAt(router, cfg, context, now) },
    advice: result.advice,
    nativeModel: preview.model,
    configured,
    pin: null,
    keyword: null,
    contextKnown: context.known,
    availableModels: settings.availableModels,
    accountHolds,
    now,
    ownModel: adviceOutage(loop.noAdvice, result).ownModel,
    held: heldIds(cfg, loop.held, accountHolds, now),
    adviserHeld: heldIds(cfg, loop.held, allHolds, now),
  };
  const selected = selectEffortOrRoute(cfg, loop, input, preview.model, null);
  return selected.decision.escalated ? null : pairAt(cfg, loop, selected, input, preview);
}

function projectConsultPath(root, path) {
  // As in projectPath, only a Windows root uses backslashes as separators. Never rewrite a POSIX filename.
  const normalize = (name) => (root.startsWith('/') ? name : name.replaceAll('\\', '/'));
  const base = normalize(root).replace(/\/$/, '');
  const absolute = normalize(path);
  const relative = absolute.startsWith(`${base}/`) ? absolute.slice(base.length + 1) : absolute;
  return consultFilePath(relative) ? relative : null;
}

// A name's path within `root` that the consultant's path rules allow, else null. A name under the session's own
// spelling of the root counts too.
async function projectPathsOf($, root) {
  const rawRoot = await $.session.root().catch(() => null);
  const alias =
    rawRoot && rawRoot !== root && (await canonicalDirectory($, rawRoot).catch(() => null)) === root ? rawRoot : null;
  return (name) => projectConsultPath(root, name) ?? (alias && projectConsultPath(alias, name));
}

// The text of a regular file of `root`, at most `limit` bytes and reached through no link, or why not.
async function readProjectText($, root, path, limit) {
  const absolute = projectPath(root, root.startsWith('/') ? path : path.replaceAll('/', '\\'));
  const before = await $.fs.stat(absolute, { resolve: true });
  if (before.isLink || before.realPath !== absolute) return { reason: 'link' };
  if (before.kind !== 'file' || !Number.isFinite(before.size)) return { reason: 'not-file' };
  if (before.size > limit) return { reason: 'too-large' };
  const text = await $.fs.read(absolute, { length: before.size });
  const after = await $.fs.stat(absolute, { resolve: true });
  if (after.isLink || after.realPath !== absolute || after.size !== before.size || after.mtimeMs !== before.mtimeMs)
    return { reason: 'changed' };
  return { text };
}

// Whether no file is there. A failed look is not absence: only a listing shows that (projectEntry, which throws else).
async function projectFileMissing($, root, path) {
  let dir = root;
  for (const name of path.split('/')) {
    if (!(await projectEntry($, dir, name))) return true;
    dir = projectPath(dir, name);
  }
  return false;
}

// The first named file that exists, checked as the consultant checks its files. A refused one is not passed over for
// the next: then no excerpt goes out.
async function readNamedFile($, router, names) {
  const root = router.project?.scope?.root;
  if (!root) return { reason: 'no-project' };
  const pathOf = await projectPathsOf($, root);
  for (const name of names) {
    const path = pathOf(name);
    if (!path) return { reason: 'path' };
    if (await projectFileMissing($, root, path)) continue;
    const file = await readProjectText($, root, path, NAMED_FILE_MAX_BYTES);
    if (file.text === undefined) return file;
    if (!file.text) return { reason: 'empty' };
    if (!consultFileText(file.text)) return { reason: 'content' };
    const whole = file.text.length > EXCERPT_CHARS ? fileDigest(file.text, path) : undefined;
    return { text: file.text.slice(0, EXCERPT_CHARS), path, digest: whole };
  }
  return { reason: 'not-found' };
}

// What the classifier gets of the file a typed prompt or a subagent's task names: `{ text, path, digest }`, `{ reason }`
// why nothing, or null when the setting is off or no file is named. The read never outlives its budget.
async function namedBrief($, cfg, router, named, deadlineMs) {
  if (!cfg.context.sendNamedFile) return null;
  const names = named.slice(0, NAMED_FILES_TRIED);
  if (!names.length) return null;
  const timer = new AbortController();
  const budget = Math.min(BRIEF_READ_MS, deadlineMs / 2);
  try {
    return await Promise.race([
      readNamedFile($, router, names).catch(() => ({ reason: 'unreadable' })),
      $.clock.sleep(budget, { signal: timer.signal }).then(() => ({ reason: 'timeout' })),
    ]);
  } finally {
    timer.abort();
  }
}

async function consultPacketOf($, router, cfg, plan, room) {
  const { recent, paths: names } = consultHistory(plan.messages, cfg.context);
  const root = router.project?.scope?.root;
  const pathOf = root && names.length ? await projectPathsOf($, root) : () => null;
  const paths = [...new Set(names.map(pathOf).filter(Boolean))];
  const failure = plan.failure && {
    command: plan.failure.command,
    output: plan.failure.output,
    edits: plan.failure.edits.flatMap((block) => {
      const path =
        root && typeof (block.input?.file_path ?? block.input?.notebook_path) === 'string'
          ? pathOf(block.input.file_path ?? block.input.notebook_path)
          : null;
      if (!path) return [];
      const change = block.input?.new_string ?? block.input?.content ?? block.input?.new_source;
      if (typeof change !== 'string') return [`${block.name} ${path}`];
      return consultFileText(change) ? [`${block.name} ${path}: ${clip(change, cfg.context.maxTextChars)}`] : [];
    }),
  };
  const packet = consultPacket({ ...plan, recent, paths, failure }, room);
  if (!packet) return null;
  if (!root) return packet.finish();
  for (const path of paths) {
    if (!plan.live() || plan.spentBudget() || packet.remaining <= 0) break;
    try {
      const { text } = await readProjectText($, root, path, packet.remaining);
      if (text !== undefined) packet.addFile(path, text);
    } catch {}
  }
  return packet.finish();
}

function consultContextTokens(context, loop) {
  if (context.known && Number.isFinite(context.tokens)) return context.tokens;
  return loop.lastRequest?.tokens ?? null;
}

async function askConsultant($, router, cfg, plan) {
  const { pair, trigger, sessionId, live, signal } = plan;
  const profile = profileTag(cfg);
  const resets = router.statsResets;
  const at = Date.now();
  const id = hex(crypto.getRandomValues(new Uint8Array(16)));
  const row = {
    at,
    id,
    kind: 'consult',
    outcome: 'failed:error',
    trigger,
    model: pair.toModel,
    effort: pair.effort,
    followup: /** @type {string|null} */ (null),
    ms: 0,
    usd: /** @type {number|null} */ (null),
    estimate: /** @type {number|null} */ (null),
    asked: false,
    inputTokens: 0,
    outputTokens: 0,
    fromModel: plan.fromModel ?? pair.fromModel,
    fromStrength: Number.isFinite(pair.from.strength) ? pair.from.strength : null,
    dispatched: false,
    credits: pair.adviser?.billing === 'credits',
    profile,
    ...(plan.turnId ? { turnId: plan.turnId } : {}),
    ...(plan.problem ? { problem: plan.problem } : {}),
  };
  const { oldest, keepRecentUntil } = consultRetentionWindow(cfg, at);
  /** @param {ReturnType<typeof consultResult>|null} [result] @param {{asked: boolean, estimate: number, ms: number, packetBytes: number}|null} [call] */
  const finish = (outcome, result = null, call = null) => ({
    sessionId,
    resets,
    oldest,
    keepRecentUntil,
    contextTokens: plan.contextTokens,
    row: {
      ...row,
      ...call,
      outcome,
      ...(result ? { usd: result.usd, inputTokens: result.inputTokens, outputTokens: result.outputTokens } : {}),
      ...(outcome === 'advice' ? { followup: 'pending' } : {}),
    },
    advice: outcome === 'advice' && result ? result.advice : null,
    text: result?.text ?? null,
  });
  await loadDecisionRecord($, router);
  if (!live()) return null;
  if (pair.unavailable || plan.contextTokens === null || router.consultRunning || !(await canShowConsult($, router)))
    return finish('skipped:unavailable');
  const [ttl, { own }] = await Promise.all([cacheTtlOf($), ownRecord($, router, 'consults')]);
  const history = [own.record, router.ledgers.consults.others];
  const replyTokens = consultReplyMedian(profile, ...history);
  const density = consultPacketDensity(profile, ...history);
  const budget = consultBudget(cfg, pair, { contextTokens: plan.contextTokens, now: at, ttl, replyTokens, density });
  if (!live()) return null;
  if ('skip' in budget) return finish(`skipped:${budget.skip}`);
  const packet = await consultPacketOf($, router, cfg, plan, budget.room);
  const price = packet && consultPrice(packet, budget);
  if (!live()) return null;
  if (!price || plan.spentBudget()) return finish('skipped:budget');
  const rule = cfg.consultant.switchWhen;
  const window = { now: at, ttl, model: pair.fromModel, lastMoveAt: plan.lastMoveAt };

  if (
    consultFrequent(cfg, rule, own.record.recent, {
      ...window,
      switchUsd: budget.switchUsd,
      consultUsd: price.consultUsd,
    })
  )
    return finish('skipped:frequent');
  const controller = new AbortController();
  const display = { id, trigger, model: row.model, effort: row.effort, startedAt: Date.now() };
  const running = { display, controller, skipped: false, ticker: /** @type {{cancel: () => void}|null} */ (null) };
  if (!live() || router.consultRunning) return null;
  // biome-ignore lint/nursery/useAtomicUpdates: the live owner and running slot were checked after the last await.
  router.consultRunning = running;
  router.controllers.add(controller);
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  let response;
  let failure = 'failed:error';
  try {
    await updateView($, router, { consulting: display });
    if (consultStopOutcome(running, live, signal)) return null;
    if (plan.spentBudget()) return finish('skipped:budget');
    // AbovePrompt redraws when its view atom changes, even though the model call is still pending.
    running.ticker = $.clock.every(1000, () => {
      if (router.consultRunning !== running || controller.signal.aborted || !router.audience?.isInteractive) return;
      return updateView($, router, { consulting: { ...display, elapsedMs: Date.now() - display.startedAt } }).catch(
        () => {},
      );
    });
    const completion = $.model.complete(
      {
        system: CONSULT_SYSTEM,
        prompt: packet,
        model: pair.toModel,
        ...(pair.effort ? { effort: pair.effort } : {}),
        maxTokens: price.maxTokens,
        timeoutMs: cfg.consultant.timeoutSeconds * 1000,
      },
      { signal: controller.signal },
    );
    const [answered] = await Promise.allSettled([
      completion,
      plan.attempt ? appendConsultAttempt($, router, sessionId, plan.attempt, at) : null,
    ]);
    if (answered.status === 'rejected') throw answered.reason;
    const answer = answered.value;
    response = consultResult(cfg, pair, answer, at);
    failure = ['timeout', 'timed-out', 'deadline', 'aborted'].includes(answer?.reason)
      ? 'failed:timeout'
      : response.outcome;
  } catch {
  } finally {
    running.ticker?.cancel();
    signal.removeEventListener('abort', abort);
    router.controllers.delete(controller);
    if (router.consultRunning === running) {
      router.consultRunning = null;
      await updateView($, router, { consulting: null }).catch(() => {});
    }
  }
  const status = consultStopOutcome(running, live, signal) ?? failure;
  return finish(status, response, {
    asked: true,
    estimate: price.consultUsd,
    packetBytes: price.packetBytes,
    ms: Date.now() - display.startedAt,
  });
}

// For hard prompts the model's response is provisional until the engine says it actually received the context.
async function persistConsult($, router, job, accepted, log = true) {
  const { sessionId, resets, oldest, keepRecentUntil, contextTokens } = job;
  const readRow = () =>
    job.advice && !accepted ? { ...job.row, outcome: 'failed:unattached', followup: null } : job.row;
  let row = readRow();
  if (log) logConsult($, row, contextTokens);
  if (resets !== router.statsResets || (await $.session.id()) !== sessionId) return;
  if (
    await addToLedger(
      $,
      router,
      'consults',
      (store, now) => {
        row = readRow();
        return recordConsult(store, row, now, false, { oldest, keepRecentUntil });
      },
      sessionId,
    )
  )
    await updateView($, router, ledgerView(router, ['consults'])).catch(() => {});
  await writeConsultDecision($, router, sessionId, row);
}

function logConsult($, row, contextTokens) {
  const { trigger, model, effort, outcome, ms, usd } = row;
  $.ui.log(`router consult ${JSON.stringify({ trigger, model, effort, outcome, ms, usd, contextTokens })}`, {
    to: 'debug',
  });
}

async function rollbackConsult($, router, job, saved, version) {
  if (version !== undefined) await $.state.set({ ...LOOP, id: 'main' }, saved, { ifVersion: version }).catch(() => {});
  const { sessionId, row } = job;
  const unattached = { ...row, outcome: 'failed:unattached', followup: null };
  logConsult($, unattached, job.contextTokens);
  if (
    await addToLedger($, router, 'consults', (store) => forgetUnattachedConsult(store, row), sessionId).catch(
      () => false,
    )
  )
    await updateView($, router, ledgerView(router, ['consults'])).catch(() => {});
  await writeConsultDecision($, router, sessionId, unattached).catch(() => {});
}

async function appendConsultAttempt($, router, sessionId, { signature, toolId, recent }, at) {
  const resets = router.statsResets;
  const attempt = { at, toolId };
  for (const [key, prior] of router.consultAttempts)
    if (!recent.has(prior.toolId) || (Number.isFinite(router.resetAt) && prior.at < router.resetAt))
      router.consultAttempts.delete(key);
  router.consultAttempts.set(signature, attempt);
  const append = () =>
    addToLedger(
      $,
      router,
      'consults',
      (store, _now, resetAt) => recordConsultAttempt(store, signature, attempt, recent, resetAt),
      sessionId,
    );
  try {
    await append();
  } catch {
    // Recheck the reset/session in addToLedger on retry; setting the same receipt is idempotent.
    if (router.statsResets === resets) await append().catch(() => {});
  }
}

async function canShowConsult($, router) {
  const audience = router.audience;
  if (audience?.isInteractive === false) return true;
  return Boolean(audience?.surface && (await $.session.surfaces()).includes(audience.surface));
}

async function toggleConsultAdvice($, router, id) {
  if (router.consultOpen.has(id)) router.consultOpen.delete(id);
  else if (router.consultAdvice.has(id)) router.consultOpen.add(id);
  else return;
  await updateView($, router, { adviceOpen: [...router.consultOpen] });
}

function consultStopOutcome(running, live, signal) {
  if (running.skipped) return 'skipped:user';
  return !live() || signal.aborted || running.controller.signal.aborted ? 'failed:stopped' : null;
}

function skipConsult(router, id) {
  const running = router.consultRunning;
  if (!running || running.display.id !== id) return;
  running.skipped = true;
  running.controller.abort();
}

// PostToolBatch can also run for agents, including while the main loop is waiting on a tool. Claim only the
// exact batch whose streamed tool IDs we observed on a reply served by our main route.
async function postConsultBatch($, router, e, next) {
  const batch = router.consultBatch;
  if (
    !batch ||
    e.agent_id ||
    e.session_id !== batch.sessionId ||
    router.mainTurnId !== batch.turnId ||
    !e.tool_calls?.length ||
    !e.tool_calls.every((call) => batch.ids.has(call.tool_use_id))
  )
    return next(e);
  const failures = e.tool_calls.filter(
    (call) =>
      call.tool_name === 'Bash' &&
      typeof call.tool_response === 'string' &&
      call.tool_response.startsWith('Exit code '),
  );
  router.consultBatch = null;
  const promptSerial = router.consultSerial;
  const below = await next(e);
  if (!failures.length || below?.block || below?.preventContinuation || next.signal.aborted) return below;
  const advice = await consultOnFailure($, router, batch, failures, next, promptSerial).catch(() => null);
  return advice ? { ...below, additionalContext: [...(below?.additionalContext ?? []), advice] } : below;
}

async function consultOnFailure($, router, batch, failures, next, promptSerial) {
  const spentBudget = consultTimeGuard(next);
  const { cfg, sessionId, turnId, request, nativeModel, serial } = batch;
  if (!consultEnabled(cfg, 'failure', router.view?.mode) || isProgressOrigin(router.turnOrigins.get(turnId)))
    return null;
  const { sessionEpoch, offSwitches, pinPresses } = router;
  const ownsBatch = () =>
    router.sessionEpoch === sessionEpoch && router.mainTurnId === turnId && router.mainSerial === serial;
  const live = () =>
    !next.signal.aborted &&
    router.consultSerial === promptSerial &&
    ownsBatch() &&
    router.offSwitches === offSwitches &&
    router.pinPresses === pinPresses &&
    router.config.consultant.enabled &&
    router.view?.mode === 'auto';
  const [view, settings, loaded, messages] = await Promise.all([
    readView($, router),
    $.settings.read(),
    $.state.get({ ...LOOP, id: 'main' }),
    transcript($),
  ]);
  const saved = loaded.value;
  if (
    !live() ||
    pendingIntent(router, view).explicit ||
    view.intentUnverified ||
    !settings ||
    !messages ||
    saved?.turnId !== turnId ||
    saved.suspended ||
    !isSameModel(saved.decision?.model, request.model)
  )
    return null;
  const loop = withHistoryCursor(saved, messages.length);
  const context = await contextOf($, loop);
  const facts = {
    ...stepFacts(cfg, router, loop, request, messages, context, true),
    midTurn: true,
    ...planAt(router, cfg, context, Date.now()),
  };
  const failure = facts.failure;
  if (!failure || !failures.some((call) => call.tool_use_id === failure.toolId)) return null;
  const evidence = consultFailureEvidence(messages, failure, cfg.context.maxTextChars);
  if (!evidence || !live()) return null;
  const problem = failure.signature;
  const recent = recentFailedToolIds(messages);
  const { own, resetAt } = await ownRecord($, router, 'consults');
  const active = (attempt) =>
    attempt && recent.has(attempt.toolId) && (!Number.isFinite(resetAt) || attempt.at >= resetAt);
  if (active(router.consultAttempts.get(problem)) || active(own.record.attempts[problem])) return null;
  const now = Date.now();
  const accountHolds = await routingHoldsOf($, cfg, router);
  const input = {
    facts,
    nativeModel,
    engineModel: loop.engineModel,
    now,
    advice: null,
    pin: null,
    accountHolds,
    availableModels: settings.availableModels,
    contextKnown: context.known,
    held: heldIds(cfg, loop.held, accountHolds, now),
    adviserHeld: heldIds(cfg, loop.held, router.accountHolds?.value ?? accountHolds, now),
    wireHold: wireHoldFor(router, cfg, { ...request, index: request.index + 1 }),
  };
  const selected = cfg.routingEngine === 'auto' ? autoRoute(cfg, loop, input) : chooseRoute(cfg, loop, input);
  const d = selected.decision;
  if (!d.escalated || !['escalation', 'escalation-unknown'].includes(d.reason)) return null;
  const pair = pairAt(cfg, loop, selected, input, request);
  if (!pair || !live()) return null;
  const job = await askConsultant($, router, cfg, {
    pair,
    trigger: 'failure',
    sessionId,
    turnId,
    messages,
    // The consultant gets the current prompt whole or not at all: the classifier's copy is clipped.
    prompt: router.consultPrompts.get(turnId) ?? '',
    images: facts.hasImages,
    failure: evidence,
    problem,
    attempt: { signature: problem, toolId: failure.toolId, recent },
    live,
    signal: next.signal,
    fromModel: loop.resolutions[pair.fromModel] ?? pair.fromModel,
    contextTokens: consultContextTokens(context, loop),
    lastMoveAt: loop.modelChangedAt,
    spentBudget,
  });
  if (!job) return null;
  const mayAttach = Boolean(job.advice && live());
  await persistConsult($, router, job, mayAttach, !mayAttach).catch(() => {});
  if (!mayAttach) return null;
  const marked = live()
    ? await $.state
        .set(
          { ...LOOP, id: 'main' },
          {
            ...saved,
            advisedFailures: [
              ...(saved.advisedFailures ?? []).filter((id) => recent.has(id) && id !== failure.toolId),
              failure.toolId,
            ],
          },
          { ifVersion: loaded.version },
        )
        .catch(() => null)
    : null;
  if (!marked?.isSet || !live()) {
    await rollbackConsult($, router, job, saved, marked?.isSet ? marked.version : undefined);
    return null;
  }
  try {
    logConsult($, job.row, job.contextTokens);
  } catch {}
  // biome-ignore lint/nursery/useAtomicUpdates: live() tests current ownership after the await.
  router.consultContinuation = { turnId, generation: loop.generation, pair, toolId: failure.toolId };
  rememberConsultAdvice(router, job.row, job.text);
  return job.advice;
}

function consultBatchIds(router, cfg) {
  if (!consultEnabled(cfg, 'failure', router.view?.mode)) return null;
  router.consultBatch = null;
  return new Set();
}

function observeConsultBatch(router, cfg, sessionId, nativeModel, request, response, loop, ids, serial) {
  if (
    ids?.size &&
    response?.stopReason === 'tool_use' &&
    isSameModel(request.model, response.usage?.model) &&
    loop.decision.route &&
    !loop.suspended &&
    !servesOneTurn(loop.decision) &&
    !loop.decision.effortOverride &&
    !loop.decision.fallback &&
    router.mainTurnId === request.turnId &&
    router.mainSerial === serial
  )
    router.consultBatch = {
      cfg,
      sessionId,
      nativeModel,
      turnId: request.turnId,
      request,
      ids,
      serial,
    };
}

async function updateConsultFollowup($, router, sessionId, id) {
  let update;
  const written = await addToLedger(
    $,
    router,
    'consults',
    (store, now) => {
      const pending = store.pending.find((row) => row.id === id);
      if (!pending) return store;
      update = consultFollowup(pending);
      return recordConsult(store, update, now, true);
    },
    sessionId,
  );
  if (!written || !update) return;
  await updateView($, router, ledgerView(router, ['consults']));
  await writeConsultDecision($, router, sessionId, update);
  const existing = router.consultAdvice.get(id);
  if (existing) rememberConsultAdvice(router, update, existing.text);
  if (update.turnId) await updatePlacedConsult($, update).catch(() => {});
}

async function updatePlacedConsult($, row) {
  const ref = { ...LINES, id: lineId(row.turnId) };
  const { value: line, version } = await $.state.get(ref);
  if (line?.consult?.id === row.id) await $.state.set(ref, { ...line, consult: row }, { ifVersion: version });
}

async function settleConsultRows($, router, sessionId, turnId = /** @type {string|null} */ (null)) {
  const held = router.ledgers.consults.own;
  if (held?.sessionId !== sessionId || !held.record.pending.length) return;
  const pending = held.record.pending.filter((row) =>
    turnId === null
      ? !router.turnConfigs.has(row.turnId) && !router.origins.some((entry) => entry.early?.job?.row.id === row.id)
      : row.turnId === turnId,
  );
  if (!pending.length) return;
  await loadDecisionRecord($, router);
  for (const row of pending) await updateConsultFollowup($, router, sessionId, row.id);
}

async function settleConsults($, router, e) {
  router.consultEarly.delete(e.turnId);
  router.consultPrompts.delete(e.turnId);
  if (router.consultBatch?.turnId === e.turnId) router.consultBatch = null;
  if (router.consultContinuation?.turnId === e.turnId) router.consultContinuation = null;
  await settleConsultRows($, router, await $.session.id(), e.turnId);
}

function noteConsultRequest($, router, request, sessionId) {
  const own = router.ledgers.consults.own;
  const submitting = router.submitting;
  const job = submitting?.turnId === request.turnId ? submitting.early?.job : null;
  const record = own && own.sessionId === sessionId ? own.record : null;
  const inTurn = record?.pending.some((row) => row.turnId === request.turnId);
  if (!job?.advice && !inTurn) return;
  const cfg = router.turnConfigs.get(request.turnId)?.config ?? router.config;
  const physical = modelSpec(cfg, request.model);
  const alias = Object.hasOwn(cfg.models, request.model) ? cfg.models[request.model] : null;
  const model = physical ? request.model : (alias?.id ?? request.model);
  const strength = (physical ?? alias)?.strength;
  // A step can start inside next() before it acknowledges the advice. Keep that evidence on the draft row.
  if (job?.advice) job.row = noteConsultDispatch(job.row, model, strength);
  if (!inTurn || !record) return;
  let changed = false;
  const pending = record.pending.map((row) => {
    if (row.turnId !== request.turnId) return row;
    const observed = noteConsultDispatch(row, model, strength);
    changed ||= observed !== row;
    return observed;
  });
  if (!changed) return;
  // Keep the dispatch in memory immediately. Its durable write checks the shared reset from a timer,
  // not the turn.step dispatch. A concurrent settlement already writes the same evidence with the outcome.
  own.record = { ...record, pending };
  const resets = router.statsResets;
  $.clock.after(0, () => flushConsultDispatch($, router, sessionId, own, resets).catch(() => {}));
}

async function flushConsultDispatch($, router, sessionId, expected, resets) {
  if (router.statsResets !== resets || router.ledgers.consults.own !== expected) return;
  const { own } = await ownRecord($, router, 'consults');
  if (
    router.statsResets !== resets ||
    own !== expected ||
    own.sessionId !== sessionId ||
    !own.record.pending.some((row) => row.dispatched)
  )
    return;
  await $.store.set(`${LEDGERS.consults.prefix}${sessionId}`, own.record);
}

// The engine stamps each prompt with where it came from (PromptOrigin); turn.start does not carry it. An idle
// submission starts its turn inside next(e), so the turn takes `submitting`; one queued behind a running turn starts
// later, or is delivered into it, and waits in `origins` under the text that entered. An eligible idle prompt awaits
// a consultation and enters with its advice in context; other prompts pass through unchanged.
async function submitPrompt($, router, e, next) {
  const kind = originKind(e.origin);
  if (userPrompt(e, kind)) {
    router.consultSerial++;
    const waiting = router.consultRunning;
    if (waiting) skipConsult(router, waiting.display.id);
    if (kind === 'sdk' && e.turnId && e.text.trim()) router.queued.sdk.push(e.text.trim());
  }
  const early = await earlyConsult($, router, e, next, kind).catch(() => null);
  const ready = early?.live() ? early : null;
  const job = early?.job;
  const advice = ready?.attach ? ready.job?.advice : null;
  const routed = ready && !advice ? { ...ready, job: null } : ready;
  const entry = { kind, started: false, early: routed, turnId: /** @type {string|null} */ (null) };
  const outer = router.submitting;
  router.submitting = entry;
  let accepted = false;
  try {
    const result = await next(advice ? { ...e, context: [...(e.context ?? []), advice] } : e);
    accepted = Boolean(advice && result?.context?.includes(advice) && !result.drop);
    if (result?.drop) takeQueuedText(router, (text) => text === e.text.trim());
    // biome-ignore lint/suspicious/noUnnecessaryConditions: turn.start sets started via router.submitting during next(e).
    if (!entry.started && typeof result?.text === 'string' && !result.drop)
      router.origins = queueOrigin(router.origins, {
        kind: entry.kind,
        text: result.text,
        at: Date.now(),
        ...(accepted && ready ? { early: ready } : routed && { early: { ...routed, job: null } }),
      });
    return result;
  } finally {
    if (router.submitting === entry) router.submitting = outer;
    if (job) await finalizePromptConsult($, router, job, entry, accepted).catch(() => {});
  }
}

async function finalizePromptConsult($, router, job, entry, accepted) {
  if (entry.turnId) job.row = { ...job.row, turnId: entry.turnId };
  if (accepted && entry.turnId) rememberConsultAdvice(router, job.row, job.text);
  const recording = accepted ? job : { ...job };
  if (!accepted) job.advice = null;
  await persistConsult($, router, recording, accepted);
  if (accepted && entry.turnId && !router.turnConfigs.has(entry.turnId))
    await settleConsultRows($, router, job.sessionId, entry.turnId);
}

function applyReviewLabel(router, turnId, decision) {
  const turn = router.turnActivities.get(turnId);
  if (turn) router.turnActivities.set(turnId, { ...turn, label: decision.activity ?? null });
}

function announceSwitch($, wire, cfg, previous, decision, cause = /** @type {string | null} */ (null)) {
  if (wire) wire.switchFrom = previous;
  else if (!isSameModel(previous.model, decision.model) && !isSameModel(decision.model, previous.model))
    $.ui.toast(switchToast(cfg, previous, decision, decision.estimate, cause));
}

// Whether the model of the last reply is held as this turn is routed: it cannot then summarize the conversation. Read
// at decision time, for the compaction shadow to weigh after the reply.
function previousHeld(cfg, loop, held) {
  const model = loop.lastRequest?.model;
  return Boolean(model) && held.some((id) => samePhysicalModel(cfg, id, model, loop.resolutions));
}

// A candidate choice is provisional until the final write and wire check. Do not log a route
// discarded by a late change or a stale write as the one the router selected.
function recordChoice(router, turnId, wire, choice) {
  if (wire) wire.choices.push(choice);
  else addDecision(router, turnId, decisionRow(choice));
}

// One decision row added to the turn's, bounded per turn (addTurnRow).
function addDecision(router, turnId, row) {
  const entry = ['start', 'observed', 'review', 'ping'].includes(row.kind) ? { ...row, turnId } : row;
  router.turnDecisions.set(turnId, addTurnRow(router.turnDecisions.get(turnId) ?? [], entry));
}

// The origin of a turn starting with `text`: the submission whose next(e) is running, once, else the oldest queued one
// with that text, else 'unknown'.
function originOfTurn(router, e) {
  const taken = takeOrigin(router.origins, e.text, Date.now());
  if (taken.early?.job?.advice) {
    router.origins = taken.queue;
    bindConsultTurn(router, e.turnId, taken.early);
    return taken.kind;
  }
  const submitting = router.submitting;
  if (submitting && !submitting.started) {
    submitting.started = true;
    submitting.turnId = e.turnId;
    if (submitting.early) router.consultEarly.set(e.turnId, submitting.early);
    return submitting.kind;
  }
  router.origins = taken.queue;
  if (taken.early) bindConsultTurn(router, e.turnId, taken.early);
  return taken.kind;
}

// SDK submissions can acknowledge next() before turn.start. Bind the acknowledged job and its pending row to
// the actual turn using the same origin queue as queued input, not a speculative turn id.
function bindConsultTurn(router, turnId, early) {
  router.consultEarly.set(turnId, early);
  const job = early.job;
  if (!job?.advice) return;
  job.row = { ...job.row, turnId };
  rememberConsultAdvice(router, job.row, job.text);
  const own = router.ledgers.consults.own;
  if (own?.sessionId === job.sessionId) {
    const record = own.record;
    own.record = {
      ...record,
      pending: record.pending.map((row) => (row.id === job.row.id ? { ...row, turnId } : row)),
    };
  }
}

// A routed turn's route line: one record in `$.state`, one row placed at the transcript's end. Not for an interrupted
// turn, a subagent's, or a turn with routing off, which has no route of its own to say. Display only, so a failure
// here never breaks the turn, and a surface that cannot draw the row now is logged, not told.
async function placeRouteLine($, router, e, turn) {
  try {
    const view = router.view;
    const route = routeOf(view);
    const native = view?.activeTurnId === e.turnId && view.reason === 'native-fallback';
    if ((!turn && !native) || e.isAborted || !route || !view || view.phase === 'unavailable') return;
    if ((await modeOf($, router, view.mode)) === 'manual') return;
    const previous = router.lastRoute;
    router.lastRoute = route;
    const mode = lineModeOf(await $.store.get(ROUTE_LINE).catch(() => undefined));
    const sessionId = await $.session.id();
    const consult = consultRows(router, sessionId).findLast((row) => row.turnId === e.turnId);
    if (mode === 'off' || (!consult && !showsLine(mode, previous, route))) return;
    const id = lineId(e.turnId);
    await $.state.set(
      { ...LINES, id },
      { ...lineOf(router.config, view, route), ...(consult ? { consult, turnId: e.turnId } : {}) },
    );
    const placed = await $.ui.place({ id });
    if (!placed.isPlaced) $.ui.log(`router route line not drawn: ${placed.reason}`, { to: 'debug' });
  } catch {}
}

// A finished turn's decision rows and its end row, added to this session's record. Telemetry never breaks a turn: a
// failed read or write loses this turn's rows. A record from before the last reset reads as empty, and rows read
// before a Reset in this session are not written back.
async function flushDecisions($, router, turnId, turn) {
  const rows = router.turnDecisions.get(turnId) ?? [];
  router.turnDecisions.delete(turnId);
  router.turnOrigins.delete(turnId);
  router.progressNotes.delete(turnId);
  router.turnGoals.delete(turnId);
  if (!rows.length) return;
  try {
    const resets = router.statsResets;
    const sessionId = await $.session.id();
    if (turn && turn.sessionId !== sessionId) return;
    const key = `${DECISIONS_PREFIX}${sessionId}`;
    const resetAt = await $.store.get(SAVINGS_RESET_KEY);
    // biome-ignore lint/nursery/useAtomicUpdates: the newest read of the one marker wins; any order of reads is right
    router.resetAt = resetAt ?? null;
    if (router.decisionRecord?.sessionId !== sessionId) {
      const record = readDecisions(await $.store.get(key));
      // Another flush may have read it meanwhile and added its rows to it: that one stands.
      if (router.decisionRecord?.sessionId !== sessionId) router.decisionRecord = { sessionId, record };
    }
    const held = router.decisionRecord;
    const now = Date.now();
    const end = turn
      ? [
          {
            ...endRow({
              at: now,
              // With activity routing off recordActivity does not run, so the bucket is read here.
              observed: turn.observed ?? (await turnBucket($)),
              requests: turn.requests,
              priced: turn.pricedRequests,
              unpriced: turn.unpriced,
              after: turn.after,
            }),
            turnId,
          },
        ]
      : [];
    const record = appendDecisions(decisionsAfterReset(held.record, resetAt), [...rows, ...end], now);
    if (router.statsResets !== resets || router.decisionRecord !== held) return;
    held.record = record;
    await $.store.set(key, record);
  } catch {}
}

// The bucket of the turn the transcript ends with (observedActivity), or null when it cannot be read.
async function turnBucket($) {
  const messages = await transcript($);
  const start = messages ? promptIndex(messages) : -1;
  return start < 0 ? null : observedActivity(messages, start);
}

// Other sessions' decision records past their retention or the record bound (prunedDecisions), each read again just
// before its delete, so a session that wrote meanwhile keeps its record.
async function pruneDecisionRecords($) {
  try {
    const own = `${DECISIONS_PREFIX}${await $.session.id()}`;
    const keys = (await $.store.keys()).filter((key) => key.startsWith(DECISIONS_PREFIX) && key !== own);
    const values = await Promise.all(keys.map((key) => $.store.get(key)));
    const gone = prunedDecisions(
      keys.map((key, i) => [key, values[i]]),
      Date.now(),
    );
    await Promise.allSettled(
      [...gone].map(async (key) => {
        const current = await $.store.get(key);
        if (JSON.stringify(current) === JSON.stringify(values[keys.indexOf(key)])) await $.store.delete(key);
      }),
    );
  } catch {}
}

// This session's decision record, read from the store once per session, as a turn's flush reads it.
async function loadDecisionRecord($, router) {
  const sessionId = await $.session.id();
  if (router.decisionRecord?.sessionId === sessionId) return;
  const record = readDecisions(await $.store.get(`${DECISIONS_PREFIX}${sessionId}`));
  if (router.decisionRecord?.sessionId !== sessionId) router.decisionRecord = { sessionId, record };
}

// The pane's routing decisions, this session's newest, the running turn's included. Drawn from memory, never the
// store: a store read waits behind every other store call of the router, and the pane would stay blank meanwhile. The
// record is read as the session starts and as the pane opens (loadDecisionRecord).
async function paneDecisionRows($, router) {
  const table = router.config.routingEngine === 'table';
  const sessionId = await $.session.id();
  const record = router.decisionRecord?.sessionId === sessionId ? router.decisionRecord.record : readDecisions(null);
  const rows = [...decisionsAfterReset(record, router.resetAt).rows, ...[...router.turnDecisions.values()].flat()];
  if (!table) return rows;
  const consulted = new Set(rows.filter((row) => row.kind === 'consult' && row.turnId).map((row) => row.turnId));
  return rows.filter((row) => row.kind === 'consult' || consulted.has(row.turnId));
}

async function reportText($, router) {
  const unavailable = 'Session report could not be read.';
  try {
    const sessionId = await $.session.id();
    const [{ own: usage }, { own: metrics }] = await Promise.all([
      ownRecord($, router, 'usage'),
      ownRecord($, router, 'metrics'),
      loadDecisionRecord($, router),
    ]);
    const loaded = router.ledgers.consults.own;
    const readConsultant =
      router.config.consultant.enabled ||
      loaded?.sessionId !== sessionId ||
      loaded.stored ||
      consultRows(router, sessionId).length > 0;
    const consults = readConsultant ? await ownRecord($, router, 'consults').catch(() => null) : null;
    if (consults) await settleConsultRows($, router, sessionId).catch(() => {});
    const resetAt = await $.store.get(SAVINGS_RESET_KEY);
    if (
      (await $.session.id()) !== sessionId ||
      usage.sessionId !== sessionId ||
      metrics.sessionId !== sessionId ||
      router.decisionRecord?.sessionId !== sessionId
    )
      return unavailable;
    let pending = 0;
    for (const [id, entries] of router.turnUsage) {
      if (router.turnActivities.get(id)?.sessionId === sessionId)
        pending += entries.filter((entry) => !Number.isFinite(resetAt) || entry.at >= resetAt).length;
    }
    return sessionReport({
      usage: usage.record,
      metrics: metrics.record,
      decisions: router.decisionRecord.record,
      consults: consults?.own.record ?? null,
      resetAt,
      pending,
    });
  } catch {
    return unavailable;
  }
}

async function decisionsText($, router, value) {
  const asked = value === undefined ? 20 : /^\d+$/.test(value) ? Number(value) : 0;
  if (asked < 1) return `Choose decisions 1 to ${MAX_ROWS}, or none for 20.`;
  const n = Math.min(MAX_ROWS, asked);
  try {
    const sessionId = await $.session.id();
    const stored =
      router.decisionRecord?.sessionId === sessionId
        ? router.decisionRecord.record
        : readDecisions(await $.store.get(`${DECISIONS_PREFIX}${sessionId}`));
    const resetAt = await $.store.get(SAVINGS_RESET_KEY);
    const pending = [...router.turnDecisions.values()].flat();
    return decisionLines([...decisionsAfterReset(stored, resetAt).rows, ...pending], n).join('\n');
  } catch {
    return 'Routing decisions could not be read.';
  }
}

// Read the tools and update the activity counts. A failed transcript does not prevent recording a route outcome.
async function recordActivity($, router, turn) {
  try {
    if ((await $.session.id()) !== turn.sessionId) return null;
    const messages = await $.session.messages({ as: 'api' });
    const start = promptIndex(messages);
    if (start < 0) return null;
    const observed = observedActivity(messages, start);
    const view = router.view ?? (await readView($, router));
    // The session may have changed during the reads; this turn is not the new session's.
    if ((await $.session.id()) !== turn.sessionId) return null;
    // The turn's end row reads it (flushDecisions).
    turn.observed = observed;
    // Advanced before any further await, so a session change meanwhile cannot carry this run into the new session.
    const { run, ended } = advanceRun(router.run, turn.answer);
    router.run = run;
    await updateView($, router, {
      activityStats: recordTurn(view.activityStats ?? emptySession(), {
        activity: turn.label,
        answer: turn.answer,
        observed,
        requests: turn.requests,
        inputTokens: turn.inputTokens,
        outputTokens: turn.outputTokens,
        routedUsd: turn.routedUsd,
        pricedRequests: turn.pricedRequests,
        routes: turn.routes,
        tierSwitches: turn.switched === 'tier' ? 1 : 0,
        activitySwitches: turn.switched === 'activity' ? 1 : 0,
        lateral: turn.lateral,
      }),
    });
    return { predicted: turn.predicted, observed, runEnded: ended, lateral: turn.lateral };
  } catch {
    return null;
  }
}

// An outcome is independent of activity labels. With activity routing off, turns with no outcome event need no
// metrics ledger call at all; even a no-op reducer might otherwise have to read the store.
async function recordFinishedTurn($, router, turn, interrupted) {
  const resets = router.statsResets;
  if ((await $.session.id()) !== turn.sessionId || router.statsResets !== resets) return;
  const held = router.afterDown;
  const off = turn.offSwitches !== router.offSwitches;
  const before = held?.sessionId === turn.sessionId ? held.watch : null;
  const down = advanceDown(before, {
    ...turn,
    interrupted,
    off,
  });
  router.afterDown = down.after ? { sessionId: turn.sessionId, watch: down.after } : null;
  // A model switch during the turn has already settled its move (keepChosenModel).
  turn.after = down.event ?? turn.after;
  const stats = turn.mode === 'off' ? null : await recordActivity($, router, turn);
  if (router.statsResets !== resets) return;
  const metrics = stats
    ? { classifier: turn.classifier, adviceMs: turn.adviceMs, unpriced: turn.unpriced, ...down }
    : down.event
      ? down
      : null;
  const shown = await Promise.all([
    stats &&
      addToLedger($, router, 'activity', (record, now) => recordStore(record, stats, now), turn.sessionId).catch(
        () => false,
      ),
    metrics &&
      addToLedger(
        $,
        router,
        'metrics',
        (record, now) => recordMetrics(record, { ...metrics, now }),
        turn.sessionId,
      ).catch(() => false),
  ]);
  const kinds = ['activity', 'metrics'].filter((_, i) => shown[i]);
  if (kinds.length) await updateView($, router, ledgerView(router, kinds));
}

// The session's open run ends with it; without this flush it is never counted.
async function flushRun($, router, run) {
  try {
    const ended = { predicted: null, observed: null, runEnded: run, lateral: null };
    await addToLedger($, router, 'activity', (record, now) => recordStore(record, ended, now));
  } catch {}
}

// The frontmatter of the agent file a spawn starts (agentFrontmatter), or null when it cannot be found or read. Read
// once per provider and type in a session, and never for a built-in, whose definition is not on disk. A read that
// failed is not kept: the next spawn of the type reads again.
async function agentDefinition($, router, e) {
  const plugin = e.provider?.plugin;
  if (typeof plugin !== 'string' || plugin === 'engine' || typeof e.subagentType !== 'string') return null;
  const key = `${plugin} ${e.subagentType}`;
  if (!router.definitions.has(key)) {
    try {
      router.definitions.set(key, await findDefinition($, plugin, e.subagentType));
    } catch {
      return null;
    }
  }
  return router.definitions.get(key);
}

// A plugin agent (provider `plugin@marketplace`) is looked up under each install path installed_plugins.json gives
// that plugin, the files Claude Code itself loads; any other agent under the session's .claude/agents, then the
// profile's agents. Every match must agree on the model, or the definition is unknown. Limit: a plugin that keeps its
// agents outside `agents/` reads as unknown, so its agents pass through. Throws when a file cannot be read.
async function findDefinition($, plugin, type) {
  const profile = await profileDir($);
  const name = type.slice(type.indexOf(':') + 1);
  const fromPlugin = plugin.includes('@');
  if (!profile && fromPlugin) return null;
  const dirs = fromPlugin
    ? (JSON.parse(await $.fs.read(`${profile}/plugins/installed_plugins.json`)).plugins?.[plugin] ?? []).map(
        (entry) => `${entry.installPath}/agents`,
      )
    : [`${await $.session.cwd()}/.claude/agents`, ...(profile ? [`${profile}/agents`] : [])];
  const found = [];
  for (const dir of dirs) {
    if (!(await $.fs.exists(dir))) continue;
    for (const entry of await $.fs.list(dir)) {
      if (entry.kind === 'dir' || !entry.name.endsWith('.md')) continue;
      const definition = agentFrontmatter(await $.fs.read(`${dir}/${entry.name}`));
      if (definition && (definition.name ?? entry.name.slice(0, -3)) === name) found.push(definition);
    }
    // A project agent replaces a user agent of the same name.
    if (found.length && !fromPlugin) break;
  }
  const agree = found.every((d) => d.model === found[0].model && d.modelRouting === found[0].modelRouting);
  return found.length && agree ? found[0] : null;
}

// The spawn path's classifier client: a breaker of its own, so spawn failures never pause main-turn routing, and no
// in-flight slot, so a parent that spawns several agents at once gets an answer for each.
function spawnClientOf(router, id) {
  const key = `spawn:${id}`;
  if (!router.clients.has(key)) router.clients.set(key, new ClassifierClient({ now: Date.now, exclusive: false }));
  return router.clients.get(key);
}

// A listed spawn's model: the models key its type names, or the classifier's pick for a `classify` type from the task
// text, and the file it names when context.sendNamedFile is on. `choice: 'core'` keeps core's model: no advice (`failed`), or a model availableModels blocks.
async function decideSpawn($, router, cfg, e, definition, signal) {
  let alias = typeRoute(cfg, e, definition).route;
  let failed = false;
  let brief = /** @type {{ text?: string, digest?: string, reason?: string } | null} */ (null);
  if (alias === CLASSIFY) {
    const entry = activeClassifier(cfg);
    const credentials = await resolveCredentials(entry, (name) => settingOf($, router, name));
    // The wait delays the subagent's start, so it is the classifier's deadline capped at SPAWN_DEADLINE_MS.
    const deadlineMs = Math.min(entry.timeoutMs, SPAWN_DEADLINE_MS);
    const started = Date.now();
    const names = namedFiles(userText(`${e.description ?? ''}\n${e.prompt ?? ''}`));
    brief = credentials.missing ? null : await namedBrief($, cfg, router, names, deadlineMs);
    // The file read spends that deadline too.
    const timeoutMs = brief ? Math.max(1, deadlineMs - (Date.now() - started)) : deadlineMs;
    const result = await spawnClientOf(router, cfg.classifier).ask({
      request: (url, init) => $.http.fetch(url, init),
      sleep: (ms, args) => $.clock.sleep(ms, args),
      config: { ...cfg, classifiers: { ...cfg.classifiers, [cfg.classifier]: { ...entry, timeoutMs } } },
      apiKey: credentials.apiKey,
      endpoint: credentials.endpoint,
      prompt: spawnPrompt(cfg, e),
      turns: [],
      fileExcerpt: brief?.text,
      fileDigest: brief?.digest,
      signal,
    });
    alias = classifiedAlias(cfg, result.advice);
    failed = !result.advice;
    brief &&= sentBrief(brief, result);
  }
  // The full id, not an alias: a family alias would resolve to the parent's exact model when the families match.
  const model = alias ? cfg.models[alias].id : null;
  // Settings that cannot be read may hold an availableModels list, so the model is not sent.
  const settings = await $.settings.read().catch(() => null);
  if (!model || !settings || !isModelAllowed(model, settings.availableModels, e.parentModel))
    return { choice: 'core', model: null, failed, brief };
  // The router's own override is suppressed when its chosen model is held out right now: the spawn keeps Claude
  // Code's model, which may itself be the held one (main routing reaches the same conclusion for its own requests).
  const { value: loop } = await $.state.get({ ...LOOP, id: 'main' });
  const held = heldIds(cfg, loop?.held, await accountHoldsOf($, cfg, router), Date.now());
  if (held.some((id) => isSameModel(id, model))) return { choice: 'core', model: null, failed, brief };
  return { choice: alias, model, failed, brief };
}

// One model per subagent, chosen before its cache exists. `on` waits for the decision and sends its model, which
// Claude Code uses in place of the Agent call's `model` and the agent's frontmatter. Routing off or unavailable keeps
// every model Claude Code chooses, and records nothing.
async function spawnAgent($, router, e, next) {
  // A resumed agent keeps the model and the record of its first spawn: a hook can only refuse a resume. It runs again
  // from here, so the band's rows show it before its first reply.
  if (e.resume) {
    const result = await next(e);
    const agent = router.agents.get(e.resume.agentId);
    if (agent && !agent.running) {
      router.agents.set(e.resume.agentId, { ...agent, running: true });
      await showRunning($, router);
    }
    return result;
  }
  if (!(await ensureInitialized($, router))) return next(e);
  const cfg = router.config;
  if (cfg.subagentRouting === 'off') return next(e);
  const view = router.view ?? (await readView($, router));
  if (view.phase === 'unavailable' || (await modeOf($, router, view.mode)) === 'manual') return next(e);
  const definition = await agentDefinition($, router, e);
  const pass = passReason(cfg, e, definition) ?? (await selfRoutedPass($, cfg, e, definition));
  const decision = pass ? null : await decideSpawn($, router, cfg, e, definition, next.signal).catch(() => null);
  const routed = Boolean(decision?.model);
  const result = await next(decision?.model ? { ...e, model: decision.model } : e);
  if (result.agentId && (pass || decision))
    await noteSpawn($, router, { cfg, e, pass, decision, routed, result, definition }).catch(() => {});
  return result;
}

// Claude Code's own model for the spawn routes itself: the agent keeps it.
async function selfRoutedPass($, cfg, e, definition) {
  if (!cfg.selfRouted.length) return null;
  // Core's name as Claude Code reads it: before Router's own `models` aliases, and with a family alias resolved.
  const name = await coreModelFor($, { ...cfg, models: {} }, e, definition);
  return isSelfRouted(cfg.selfRouted, (await familyModel($, name)) ?? name) ? 'self-routed' : null;
}

// The model Claude Code runs for a family alias that the environment maps, or nothing.
async function familyModel($, name) {
  switch (canonicalModel(name)) {
    case 'opus':
      return $.env.get('ANTHROPIC_DEFAULT_OPUS_MODEL');
    case 'sonnet':
      return $.env.get('ANTHROPIC_DEFAULT_SONNET_MODEL');
    case 'haiku':
      return $.env.get('ANTHROPIC_DEFAULT_HAIKU_MODEL');
    case 'fable':
      return $.env.get('ANTHROPIC_DEFAULT_FABLE_MODEL');
  }
}

async function coreModelFor($, cfg, e, definition) {
  return coreModelOf(cfg, e, {
    envModel: await $.env.get('CLAUDE_CODE_SUBAGENT_MODEL'),
    force: isSet(await $.env.get('CLAUDE_CODE_SUBAGENT_MODEL_FORCE')),
    definition,
  });
}

// The spawn's record, kept until the session ends. When routed, core's model is an estimate (coreModelOf); otherwise it
// is the model the agent started on.
async function noteSpawn($, router, { cfg, e, pass, decision, routed, result, definition }) {
  const parentKey = `${e.parentAgentId ?? 'main'} ${e.subagentType}`;
  const finishedAt = router.finished.get(parentKey);
  const coreModel = routed ? await coreModelFor($, cfg, e, definition) : result.model;
  const routedModel = result.model ?? decision?.model;
  const record = spawnRecord({
    sessionId: await $.session.id(),
    spawn: e,
    pass,
    choice: decision?.choice ?? null,
    routedModel,
    coreModel,
    move: routed && isSameModel(decision?.model, routedModel) ? moveOf(cfg, decision?.model, coreModel) : null,
    failed: decision?.failed,
    brief: decision?.brief,
    respawn: Number.isFinite(finishedAt) && Date.now() - finishedAt < RESPAWN_WINDOW_MS,
  });
  router.agents.set(result.agentId, { ...record, parentKey, running: true });
  await showRunning($, router);
}

// Which of the agents with a record are between their start or a step and their turn's end, and how many, in the view
// when the set changes: the band draws a row for each. An agent spawned with routing off has no record and is not
// listed.
async function showRunning($, router) {
  const ids = [...router.agents].filter(([, agent]) => agent.running).map(([id]) => id);
  if ((router.view?.subagentIds ?? []).join(' ') !== ids.join(' '))
    await updateView($, router, { subagentsRunning: ids.length, subagentIds: ids });
}

// The band's rows: the agents with a record that Claude Code still lists as running, never a teammate, whose own
// session the person opens from the tasks list. The list names the type and the task; the record the model.
async function runningAgents($, router) {
  const listed = await $.agent.list().catch(() => []);
  return listed.flatMap((agent) => {
    const record = router.agents.get(agent.id);
    return record?.running && !agent.teammateId && ['running', 'waiting'].includes(agent.status)
      ? [{ id: agent.id, type: agent.type, description: agent.description, record }]
      : [];
  });
}

// A press on an agent's row, or on Back, shows that transcript in the main view. Claude Code allows it only while the
// call answers the person's own input, so a press is the one place to ask; a refusal is told.
async function showView($, view) {
  const shown = await $.ui.view(view).catch(() => ({ deny: 'Could not switch the view.' }));
  if (shown.deny) $.ui.toast(shown.deny);
}

// A subagent's prompt-cache lifetime, by Claude Code's rule for requests outside the main conversation.
async function subagentTtlOf($) {
  const settings = await $.settings.read();
  return subagentCacheTtl({
    force5m: await $.env.get('FORCE_PROMPT_CACHING_5M'),
    envTtl: await $.env.get('CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL'),
    settingTtl: settings.subagentPromptCacheTtl,
    enable1h: await $.env.get('ENABLE_PROMPT_CACHING_1H'),
  });
}

// A subagent's step runs exactly as Claude Code sent it: a model switch between its steps would rewrite its context
// cold. Its reply is added to its spawn record; the record never breaks the step.
async function* stepAgent($, router, e, next) {
  // What to hold if this agent's turn fails: StopFailure names no model and `lastRequested` is the main conversation's
  // request. After a request with no reply, Claude Code can send it again on a fallback model of its own: `model` stays
  // the first one to fail until a reply, and `last` is the one the reported error is about.
  const known = router.agentRequests.get(e.agentId);
  const request =
    known?.turnId === e.turnId && !known.answered ? known : { turnId: e.turnId, model: e.model, answered: false };
  request.last = e.model;
  if (typeof request.model === 'string') router.agentRequests.set(e.agentId, request);
  const sentAt = Date.now();
  const sentHolds = router.accountHolds?.value;
  const response = reportedResponse(router.config, yield* next(e));
  // A reply can carry no usage; only a request that got none has no stop reason either.
  if (response?.usage || response?.stopReason) {
    request.answered = true;
    request.model = e.model;
  }
  if (response?.usage) {
    await endAnsweredHold($, router, router.config, e.model, response.usage, { at: sentAt, holds: sentHolds });
  }
  if (router.agents.has(e.agentId) && response?.usage) {
    try {
      const ttl = await subagentTtlOf($);
      const agent = router.agents.get(e.agentId);
      if (agent)
        router.agents.set(e.agentId, {
          ...addAgentReply(router.config, agent, response.usage, ttl, Date.now()),
          running: true,
        });
      if (agent && !agent.running) await showRunning($, router);
    } catch {}
  }
  // A reply from the model itself clears its failure streak, as a main reply does (observeResponse): a hold written
  // from this agent's failure is over, and the next one starts at the base time again.
  if (response?.usage && typeof e.model === 'string' && isSameModel(e.model, response.usage.model))
    await clearAgentHeld($, router, e.model);
  return response;
}

// The model holds without `model`'s, as a main reply leaves them: the model answered, so its streak starts over. The
// view is refreshed after the write, so the pane and `/router release` stop naming a hold routing no longer keeps; a
// write that lost to another leaves both the loop and the view as they are. While a main request is in flight its
// reply owns the loop write, so the clear is queued and merged into that write (observeRouted).
async function clearAgentHeld($, router, model) {
  try {
    if (router.mainInFlight > 0) {
      // The moment of the answer travels with the clear: a hold set after it is a later failure and stays.
      router.agentClears.set(model, Date.now());
      return;
    }
    const ref = { ...LOOP, id: 'main' };
    const { value: loop, version } = await $.state.get(ref);
    if (!loop?.held) return;
    const held = clearedModel(loop.held, model);
    if (held === loop.held) return;
    const written = await $.state.set(ref, { ...loop, held }, { ifVersion: version });
    if (written.isSet) await updateView($, router, { holds: await holdsAfter($, router, held) });
  } catch {}
}

// The loop with the queued agent clears merged: an answer made after a hold was set ends it; a hold set after the
// answer is a later failure and stays. Entries remain queued until a successful main write applies whatever they
// cleared.
function mergeAgentClears(router, loop) {
  if (!router.agentClears.size) return { loop, applied: false };
  let held = loop.held;
  for (const [model, at] of router.agentClears) held = clearedSince(held, model, at);
  if (held === loop.held) return { loop, applied: false };
  return { loop: { ...loop, held }, applied: true };
}

// A subagent's turn ended: its counts since the last flush go to this session's record kept across sessions.
async function finishAgent($, router, agentId) {
  const agent = router.agents.get(agentId);
  if (!agent) return;
  router.finished.set(agent.parentKey, Date.now());
  router.agents.set(agentId, { ...flushedAgent(agent), running: false });
  await showRunning($, router).catch(() => {});
  await flushSubagents($, router, [agent]);
}

// This session's agents' counts added to its record kept across sessions. Stats never break a turn: a failed read or
// write loses these counts.
async function flushSubagents($, router, agents) {
  try {
    const sessionId = await $.session.id();
    const mine = agents.filter((agent) => agent.sessionId === sessionId);
    if (!mine.length) return;
    const add = (record, now) => mine.reduce((sum, agent) => recordAgent(sum, agent, now), record);
    if (await addToLedger($, router, 'subagents', add)) await updateView($, router, ledgerView(router, ['subagents']));
  } catch {}
}

function traceConfigAdopted(router, loaded) {
  try {
    if (router.config.routingEngine !== 'shadow' || loaded.routingEngine === 'shadow' || !router.trace) return;
    router.trace.reasons.add('mode-gap');
    router.trace.turns.clear();
    router.traceOperations.clear();
    router.trace.controls = null;
  } catch {
    traceFailed(router);
  }
}

// The session row under the band, on or off. The band's button and the pane's setting share it; `view` is the view the
// caller was drawn from, and `router.view` holds any press since.
// The band redraws first; the choice is then saved, as a store write can wait behind other store calls.
async function toggleBandDetail($, router, view) {
  const bandDetail = !(router.view ?? view).bandDetail;
  await updateView($, router, { bandDetail });
  await $.store.set(BAND_DETAIL, bandDetail).catch(() => {});
}

const EMPTY_PROJECT_PATCH = {};
const CONSULT_DRAFT_KEYS = ['when', 'model', 'effort', 'switchWhen'];
const EMPTY_ROUTING_DRAFT = {
  routeDraft: null,
  tuning: null,
  tuningBase: null,
  consultantDraft: null,
  consultantBase: null,
};

// Rebasing is safe only across a change made here from the held revision. Never rebase an edit across an
// unseen external write or a refresh: keep its original expected values for the next conflict check.
function rebaseProjectDraft(view, config) {
  const routeDraft = view?.routeDraft;
  const next = routeDraftOf(config, {});
  const base = tuningOf(config);
  const tuning = Object.fromEntries(
    Object.entries(view?.tuning ?? {}).filter(
      ([key, value]) => value !== view?.tuningBase?.[key] && value !== base[key],
    ),
  );
  const { base: original, ...desired } = routeDraft ?? {};
  const { base: current, ...draft } = next;
  const edits = original ? routingEdits(original, desired) : [];
  return {
    routeDraft: edits.length ? { ...applyRoutingEdits(draft, edits), base: current } : null,
    tuning: Object.keys(tuning).length ? tuning : null,
    tuningBase: Object.keys(tuning).length ? base : null,
    consultantDraft: view?.consultantDraft ?? null,
    consultantBase: view?.consultantBase ?? null,
  };
}

const CONSULT_STRENGTH_NOTICE = 'Consultant skips moves to or from ';

async function consultantStrengthNotice(
  $,
  router,
  nativeModel = router.view?.nativeModel,
  routingMode = router.view?.routingMode,
) {
  const config = router.config;
  if (!config.consultant.enabled || config.routingEngine === 'shadow') return null;
  const settings = await $.settings.read().catch(() => null);
  if (!settings) return null;
  const auto = config.routingEngine === 'auto';
  const mode = routingMode?.mode ?? config.mode;
  const aliases = auto
    ? Object.keys(config.models)
    : [
        ...Object.values(config.routes).map((route) => route.model),
        ...(config.activityRouting === 'on'
          ? Object.values(config.activities).flatMap((tiers) => Object.values(tiers).map((route) => route?.model))
          : []),
      ];
  const unrated = [...new Set(aliases)].filter((alias) => {
    const model = config.models[alias];
    if (!model || Number.isFinite(model.strength) || !isModelAllowed(model.id, settings.availableModels, nativeModel))
      return false;
    return (
      !auto ||
      (model.efforts.length ? model.efforts : [null]).some((effort) =>
        autoModelAllowed(config, model.id, mode, true, effort),
      )
    );
  });
  if (!unrated.length) return null;
  return {
    aliases: unrated,
    text: `${CONSULT_STRENGTH_NOTICE}${unrated.join(', ')}: no ${unrated.map((alias) => `models.${alias}.strength`).join(', ')}.`,
  };
}

async function noteConsultantStrength(
  $,
  router,
  nativeModel = router.view?.nativeModel,
  routingMode = router.view?.routingMode,
) {
  const { sessionEpoch, config } = router;
  const notice = await consultantStrengthNotice($, router, nativeModel, routingMode);
  if (!notice || router.config !== config || router.sessionEpoch !== sessionEpoch) return null;
  if (router.consultStrengthNoticed) return notice.text;
  Object.assign(router, { consultStrengthNoticed: true });
  try {
    $.ui.log(
      `router consult ${JSON.stringify({ outcome: 'skipped:unavailable', reason: 'missing-strength', aliases: notice.aliases })}`,
      { to: 'debug' },
    );
    if (router.audience?.isInteractive && router.audience.surface) $.ui.toast(notice.text);
  } catch {}
  return notice.text;
}

async function adoptProjectPreference($, router, project, preference, patch) {
  const composed = await composeRouting($, router, project, preference);
  const loaded = composed.config;
  const switched = loaded.classifier !== router.config.classifier;
  // Only overrides read or written anew answer a "Reload needed"; the held ones composed again do not.
  const projectReloadNeeded = preference === project.preference && router.view?.projectReloadNeeded;
  if (switched) clientOf(router, loaded.classifier).restore(null);
  traceConfigAdopted(router, loaded);
  Object.assign(project, { preference });
  Object.assign(router, { config: loaded, setup: composed.setup });
  const routingMode = await routingModeOf($, router);
  await noteConsultantStrength($, router, router.view?.nativeModel, routingMode);
  // A switch from the table engine can be the first time capability is read.
  noticeCopiedCapability($, router);
  return updateView($, router, {
    ...(switched
      ? {
          ...CLEARED_READINGS,
          error: router.view?.phase === 'unavailable' ? router.view.error : null,
          credentials: await credentialsOf($, router, loaded).catch(() => router.view?.credentials ?? null),
          health: healthOf(clientOf(router, loaded.classifier), loaded.classifier),
        }
      : {}),
    ...projectRoutingView(project),
    ...setupView(router, project),
    projectReloadNeeded: Boolean(projectReloadNeeded),
    routingMode,
    confirmProjectClear: false,
    ...patch,
    ...(switched && patch.notice
      ? {
          notice: `${patch.notice} Classifier prompts go to ${classifierDestination(activeClassifier(loaded).endpoint).text}.`,
        }
      : {}),
  });
}

// Null means the intent no longer applies to the store record the user acted on.
function intendedProjectPatch(intent, held, current, before) {
  if (intent.clearAll)
    return JSON.stringify(intent.clearAll.raw) === JSON.stringify(current.raw) ? EMPTY_PROJECT_PATCH : null;
  if (intent.undo) {
    // An intervening writer may have replaced a value and later set it back. Do not undo their edit.
    return current.record?.revision === intent.undo.revision ? intent.undo.patch : null;
  }
  if (intent.clearFields) {
    if (intent.clearFields.some((key) => JSON.stringify(held.record?.patch[key]) !== JSON.stringify(before[key])))
      return null;
    return Object.fromEntries(Object.entries(before).filter(([key]) => !intent.clearFields.includes(key)));
  }
  const { edits, base } = intent;
  if (
    routingConflict(edits, held.record?.patch ?? EMPTY_PROJECT_PATCH, before) ||
    routingConflict(edits, base, current.config)
  )
    return null;
  return applyRoutingEdits(before, edits);
}

// One store mutation path for pane and commands. No caller-side timeout: even a timed-out host request may commit.
// Each intent checks the record it reads; only acknowledged writes are adopted. With no store CAS, overlapping
// writes from other Mod instances are last-write-wins, even when their intents touch different fields.
async function changeProjectPreference($, router, intent) {
  // A pane left open over a resume writes under the setup of the session it is in.
  await syncSetup($, router);
  const project = router.project;
  const scope = project?.scope;
  const notice = (message, extra = {}) => updateView($, router, { notice: message, ...extra });
  if (router.view?.phase === 'unavailable')
    return notice('Not saved: routing is unavailable. Resolve the routing warning first.');
  if (!scope)
    return notice(
      'Not saved: no verified project routing scope. Launch Claude Code in a project and reload the plugin.',
    );
  if (router.projectWrite) return notice('A project routing change is already in progress.');
  // A write that the setup in use would cover changes nothing that runs, so it is refused.
  const hidden = (edits) => router.setup && setupHides(router.setup.patch, edits);
  const refuse = () => notice(`Not saved: ${router.setup.name} is in use and sets this. Choose profile to change it.`);
  const run = Promise.resolve().then(async () => {
    const current = await projectPreference($, scope, project.base, project.adaptive);
    if (intent.refresh) await rereadSetups($, project);
    if (intent.refresh)
      return adoptProjectPreference($, router, project, current, {
        notice: current.error ? `Ignored: ${current.error}.` : 'Project routing preferences refreshed.',
      });
    const conflict = () =>
      notice('Not saved: project routing overrides changed elsewhere. Use Reload, then review your changes.', {
        confirmProjectClear: false,
        projectReloadNeeded: true,
      });
    if (current.error && !(intent.clearAll && current.resettable)) return notice(`Not saved: ${current.error}.`);
    const before = current.record?.patch ?? EMPTY_PROJECT_PATCH;
    // Before the conflict check, which would read the setup's own value as a change made elsewhere.
    if (intent.edits && hidden(intent.edits)) return refuse();
    const patch = intendedProjectPatch(intent, project.preference, current, before);
    if (patch !== null && hidden(routingEdits(before, patch))) return refuse();
    if (patch === null) return conflict();
    let config;
    try {
      config = applyStoredRouting(project.base, patch, project.adaptive);
    } catch {
      return notice('Not saved: the overrides do not make a valid routing configuration. Review the pending changes.');
    }
    if (!current.error && JSON.stringify(before) === JSON.stringify(patch))
      return notice('No stored overrides changed.', { confirmProjectClear: false });
    // Keep an empty stamped record after a clear so a later Undo cannot resurrect a superseded edit.
    const record = {
      version: 1,
      identity: scope.identity,
      revision: hex(crypto.getRandomValues(new Uint8Array(16))),
      patch,
    };
    try {
      await $.store.set(scope.key, record);
    } catch {
      return notice('Save status unknown: the store did not confirm the change. Use Reload before retrying.', {
        projectReloadNeeded: true,
      });
    }
    const drafts = router.view;
    const ownRevision = project.preference.record?.revision === current.record?.revision;
    const rebased = ownRevision ? rebaseProjectDraft(drafts, config) : {};
    const committedDraft =
      intent.draft &&
      drafts?.routeDraft === intent.draft.routeDraft &&
      drafts?.tuning === intent.draft.tuning &&
      drafts?.consultantDraft === intent.draft.consultantDraft;
    router.projectUndo = intent.undo || current.error ? null : { revision: record.revision, patch: before };
    return adoptProjectPreference(
      $,
      router,
      project,
      { config, record, raw: record, error: null, resettable: true },
      {
        ...rebased,
        ...(committedDraft ? EMPTY_ROUTING_DRAFT : {}),
        lastWrite: router.projectUndo ? { label: intent.label } : null,
        notice: intent.undo
          ? `Undid: ${intent.label}. Applies from the next turn.`
          : `Saved: ${intent.label}. Applies from the next turn in this project.`,
      },
    );
  });
  router.projectWrite = run;
  try {
    return await run;
  } finally {
    if (router.projectWrite === run) router.projectWrite = null;
  }
}

// One change of routing at a time: a project write, a reload and a switch of setup never interleave.
async function withRoutingLock(router, change) {
  while (router.projectWrite) await router.projectWrite.catch(() => {});
  const run = Promise.resolve().then(change);
  router.projectWrite = run;
  try {
    return await run;
  } finally {
    if (router.projectWrite === run) router.projectWrite = null;
  }
}

// The commands that change this session's routing (`mode`, `use`, `save`, `forget`) apply in the order given, one at a
// time with every other change of routing, and only in the session they were given in. `prepare` runs first, outside the
// lock; its answer, when it has one, ends the command.
function inSession($, router, change, prepare = async () => /** @type {string | null} */ (null)) {
  const given = $.session.id();
  const run = router.sessionChanges.then(async () => {
    const refusal = await prepare();
    if (refusal) return refusal;
    return withRoutingLock(router, async () => {
      const sessionId = await $.session.id();
      if (sessionId !== (await given)) return 'Not applied: the session changed while this waited. Run it again.';
      return change(sessionId);
    });
  });
  router.sessionChanges = run.catch(() => {});
  return run;
}

// A session other than the one the config was composed for, as after /clear or a resume in this process.
async function syncSetup($, router) {
  const { project } = router;
  if (!router.initialized || !project) return;
  const { name } = await chosenSetup($, router);
  if (name !== (router.setup?.name ?? null))
    return withRoutingLock(router, async () => {
      // Another process can have saved it after this one read the setups.
      if (name) await rereadSetups($, router.project);
      await adoptProjectPreference($, router, router.project, router.project.preference, {});
    });
  // That session can have its own `/router mode` as well.
  const routingMode = await routingModeOf($, router);
  if (router.view && !sameMode(router.view.routingMode, routingMode)) await updateView($, router, { routingMode });
}

// Why no setup can be used or saved now, or null. Initialization first: a switch before it would be overwritten.
async function setupRefusal($, router) {
  await ensureInitialized($, router);
  const view = router.view ?? (await readView($, router));
  if (view.phase === 'unavailable' || !router.project) return unavailableText(view);
  await syncSetup($, router);
  return null;
}

const unknownSetup = (name, setups) =>
  `Unknown setup ${name}. Setups: ${[NO_SETUP, ...Object.keys(setups)].join(', ')}.`;

// `/router use <name>` and the header row: the session's setup from the next turn, over which its mode starts again.
function useSetup($, router, name) {
  const change = async (sessionId) => {
    const { project } = router;
    await rereadSetups($, project);
    const setups = setupsOf(project);
    const say = async (words) => {
      await updateView($, router, { notice: words });
      return words;
    };
    const chosen = name === NO_SETUP ? null : name;
    if (chosen && !Object.hasOwn(setups, chosen))
      return say(project.setups.error ? `Not switched: ${project.setups.error}.` : unknownSetup(name, setups));
    const result = withSetup(project, setups, chosen);
    if (result.problem)
      return say(
        maskProblem(`Not switched: setup ${name} ${result.problem}. ${router.setup?.name ?? NO_SETUP} stays in use.`),
      );
    let stored = true;
    try {
      const key = `${SETUP_USE_PREFIX}${sessionId}`;
      if (chosen) await $.store.set(key, chosen);
      else await $.store.delete(key);
      await $.store.delete(`${ROUTING_MODE_PREFIX}${sessionId}`);
    } catch {
      stored = false;
    }
    Object.assign(router, { setupUse: { sessionId, name: chosen } });
    router.routingModes.set(sessionId, null);
    const notice = [
      chosen
        ? `Setup ${chosen} for this session: ${describeSetup(result.setup?.patch ?? {}, result.config)}. Applies from the next turn. Back: /router use ${NO_SETUP}`
        : 'Back to the profile for this session. Applies from the next turn.',
      ...(stored ? [] : ['A resume will not keep it: the store could not be written.']),
    ].join(' ');
    await adoptProjectPreference($, router, project, project.preference, { notice });
    if (router.config.routingEngine === 'shadow') traceControl(router);
    return notice;
  };
  return inSession($, router, change, () => setupRefusal($, router));
}

// `/router use`: the profile and every setup, one line each, the one in use marked.
async function listSetups($, router) {
  const refusal = await setupRefusal($, router);
  if (refusal) return refusal;
  const { project } = router;
  await withRoutingLock(router, async () => {
    await rereadSetups($, project);
    // Another session may have saved the setup in use again, or removed it: what the list says is then what runs.
    const held = router.setup;
    const now = held && setupsOf(project)[held.name];
    if (held && JSON.stringify(now?.patch) !== JSON.stringify(held.patch))
      await adoptProjectPreference($, router, project, project.preference, { notice: null });
    else await updateView($, router, setupView(router, project));
  });
  const setups = setupsOf(project);
  const ignored = project.setups.error ? [`Ignored: ${project.setups.error}.`] : [];
  const names = Object.keys(setups);
  if (!names.length)
    return ['No setups yet. Add `setups` to router.json or run /router save <name>.', ...ignored].join('\n');
  const inUse = router.setup?.name ?? NO_SETUP;
  const width = Math.max(...[NO_SETUP, ...names].map((name) => name.length)) + 2;
  const row = (name, words) => `${name === inUse ? '●' : ' '} ${name.padEnd(width)}${words}`;
  return [
    'Setups (● in use):',
    row(NO_SETUP, 'as the file says'),
    ...names.map((name) => {
      const result = withSetup(project, setups, name);
      return row(
        name,
        result.problem ? maskProblem(result.problem) : describeSetup(result.setup?.patch ?? {}, result.config),
      );
    }),
    ...ignored,
    'Choose one: /router use <name>',
  ].join('\n');
}

// `/router save <name>`: what this session changed in routing, kept for every project of the profile.
async function saveSetup($, router, name) {
  if (!name) return 'Name the setup: /router save <name>.';
  if (!isSetupName(name)) return `Not saved: a setup name is ${SETUP_NAME_RULE}.`;
  const change = async () => {
    const { project } = router;
    if (Object.hasOwn(project.base.setups, name))
      return `Not saved: ${name} is defined in ${router.config.nativePath}. Choose another name.`;
    await rereadSetups($, project);
    const { scope, setups, error, replaceable } = project.setups;
    if (!scope || !replaceable) return `Not saved: ${error ?? 'the profile folder could not be verified'}.`;
    const view = router.view ?? (await readView($, router));
    const mode = await routingModeOf($, router);
    const under = project.preference.config;
    const { patch, leftOut } = sessionSetup({
      changed: draftPatch(project.preference.record?.patch ?? {}, view, under),
      setup: router.setup?.patch,
      mode: mode.source === 'session' ? mode.mode : null,
      config: router.config,
    });
    const left =
      leftOut || routingChanges(under, { ...view, setup: null }).consult.length
        ? ' Consultant and classifier picks were left out.'
        : '';
    const names = settingsOf(patch);
    if (!names.length) return `Nothing to save: this session changed no routing setting.${left}`;
    const next = { ...setups, [name]: patch };
    const checked = withSetup(project, allSetups(project.base.setups, next), name);
    if (checked.problem) return maskProblem(`Not saved: ${name} ${checked.problem}.`);
    try {
      await $.store.set(scope.key, setupRecord(scope.identity, next));
    } catch {
      return 'Save status unknown: the store did not confirm the change. Check /router use before retrying.';
    }
    project.setups = { scope, setups: next, error: null, replaceable: true };
    // Saved under the name in use, the session runs the new one from the next turn.
    if (router.setup?.name === name)
      await adoptProjectPreference($, router, project, project.preference, { notice: null });
    else await updateView($, router, setupView(router, project));
    const count = `${names.length} setting${names.length === 1 ? '' : 's'}`;
    const replaced = error ? ' The unreadable record of saved setups was replaced.' : '';
    return `Saved ${name}: ${count} (${names.join(', ')}). For every project of this profile. Use it: /router use ${name}${left}${replaced}`;
  };
  return inSession($, router, change, () => setupRefusal($, router));
}

// `/router forget <name>`: removes a saved setup; one in router.json is the person's to remove.
async function forgetSetup($, router, name) {
  if (!name) return 'Name the setup: /router forget <name>.';
  const change = async (sessionId) => {
    const { project } = router;
    if (Object.hasOwn(project.base.setups, name))
      return `Not removed: ${name} is defined in ${router.config.nativePath}. Remove it there.`;
    await rereadSetups($, project);
    const { scope, setups, error } = project.setups;
    if (error) return `Not removed: ${error}.`;
    if (!Object.hasOwn(setups, name)) return unknownSetup(name, setupsOf(project));
    const { [name]: _gone, ...next } = setups;
    try {
      if (Object.keys(next).length) await $.store.set(scope.key, setupRecord(scope.identity, next));
      else await $.store.delete(scope.key);
    } catch {
      return 'Removal status unknown: the store did not confirm the change. Check /router use before retrying.';
    }
    project.setups = { ...project.setups, setups: next };
    if (router.setup?.name !== name) {
      await updateView($, router, setupView(router, project));
      return `Removed ${name}.`;
    }
    Object.assign(router, { setupUse: { sessionId, name: null } });
    await $.store.delete(`${SETUP_USE_PREFIX}${sessionId}`).catch(() => {});
    await adoptProjectPreference($, router, project, project.preference, { notice: null });
    return `Removed ${name}. Back to the profile, from the next turn.`;
  };
  return inSession($, router, change, () => setupRefusal($, router));
}

// The pane's controls that edit this project's routes and policy, off while a setup is in use.
const SETUP_LOCKED = [
  'routeModel',
  'routeEffort',
  'baseline',
  'saveRouting',
  'activityMode',
  'activityModel',
  'activityEffort',
  'restoreActivity',
  'removeActivity',
  'routingMode',
  'consultantPower',
  'tune',
  'resetRoutes',
  'resetPolicy',
  'discardRouting',
  'confirmProjectClear',
  'clearProject',
];

// The pane's handlers. `view` is the view the pane was drawn from; a handler reads `router.view` first, which holds
// any press since.
function paneActions($, router, view) {
  // While a setup is in use, Routes and Policy show what it configures: an edit or a save would go under it, and the
  // unsaved draft made before stays as it is.
  const unlocked =
    (action) =>
    (...args) =>
      router.setup ? updateView($, router, { notice: `Not saved: ${setupLock(router.setup.name)}.` }) : action(...args);
  const editRoute = (tier, kind, value) =>
    updateView($, router, {
      routeDraft: editTier(routeDraftOf(router.config, router.view ?? view), router.config, tier, kind, value),
      notice: null,
    });
  const editCell = (activity, tier, kind, value) =>
    updateView($, router, {
      routeDraft: editActivity(
        routeDraftOf(router.config, router.view ?? view),
        router.config,
        activity,
        tier,
        kind,
        value,
      ),
      notice: null,
    });
  const save = (intent) => changeProjectPreference($, router, intent);
  const write = (label, desired) => {
    const { config } = router;
    return save({ label, base: config, edits: routingEdits(config, { ...config, ...desired }) });
  };
  // The Usage tab's period, kept across sessions; a failed save keeps it for this session.
  const showPeriod = async (period, patch = {}) => {
    if (!PERIODS.includes(period)) return;
    await updateView($, router, { usagePeriod: period, usageOpen: null, ...patch });
    await $.store.set(PERIOD_KEY, period).catch(() => {});
  };
  const actions = {
    setup: (name) => useSetup($, router, name),
    mode: (mode) => changeMode($, router, mode),
    tab: (tab) =>
      updateView($, router, { tab, nowFull: false, notice: null, confirmDelete: false, confirmProjectClear: false }),
    more: () => updateView($, router, { nowFull: true, notice: null }),
    help: () => updateView($, router, { help: !(router.view ?? view).help }),
    toggleDetail: () => toggleBandDetail($, router, view),
    pin: async (tier) => {
      await updateView($, router, { notice: await setPin($, router, tier) });
    },
    unpin: () => unpin($, router, view),
    effort: async (value) => {
      const result = await setEffort($, router, value, view);
      // A queued change already has a live indicator. A static success notice would outlast it.
      await updateView($, router, { notice: typeof result === 'string' ? result : null });
    },
    routeDetails: () => updateView($, router, { routeDetails: !(router.view ?? view).routeDetails }),
    consultantPower: (value = view.consultant?.enabled ? 'off' : 'on') => {
      const from = router.config.consultant.enabled ? 'on' : 'off';
      if (value === from || (value !== 'on' && value !== 'off')) return undefined;
      return write(`consultant ${from} → ${value}`, {
        consultant: { ...router.config.consultant, enabled: value === 'on' },
      });
    },
    consultantAdvice: (id) => toggleConsultAdvice($, router, id),
    ...keyActions($, router, view),
    copyPath: async (press) => {
      await $.ui.copy({ text: router.config.nativePath, surface: press?.surface });
      await updateView($, router, { notice: 'Path copied.' });
    },
    close: () => $.ui.close({ id: PANE }),
    routeModel: (tier, alias) => editRoute(tier, 'model', alias),
    routeEffort: (tier, effort) => editRoute(tier, 'effort', effort),
    baseline: async (tier) => {
      const draft = routeDraftOf(router.config, router.view ?? view);
      await updateView($, router, { routeDraft: { ...draft, baselineTier: tier }, notice: null });
    },
    saveRouting: () => {
      const current = router.view ?? view;
      const draft = routeDraftOf(router.config, current);
      const tuned = current.tuningBase ?? tuningOf(router.config);
      const policy = Object.fromEntries(
        POLICY_ROWS.map(([key, , , path]) => [path.slice('policy.'.length), tuned[key]]),
      );
      const after = { ...policy };
      for (const [key, , , path] of POLICY_ROWS) {
        if (Object.hasOwn(current.tuning ?? {}, key)) after[path.slice('policy.'.length)] = current.tuning[key];
      }
      const { base: initial, ...edited } = draft;
      const consultant = current.consultantBase ?? router.config.consultant;
      const base = { ...initial, policy, consultant };
      const edits = routingEdits(base, {
        ...edited,
        policy: after,
        consultant: { ...consultant, ...current.consultantDraft },
      });
      if (!edits.length) return updateView($, router, { notice: 'No routing changes to save.' });
      return save({ label: 'routing changes', base, edits, draft: current });
    },
    activityMode: (mode) =>
      updateView($, router, {
        routeDraft: { ...routeDraftOf(router.config, router.view ?? view), activityRouting: mode },
        notice: null,
      }),
    activityModel: (activity, tier, alias) => editCell(activity, tier, 'model', alias),
    activityEffort: (activity, tier, effort) => editCell(activity, tier, 'effort', effort),
    // Restore puts the built-in default back; Use tier model drops the cell, a built-in one saved as the tier's route.
    restoreActivity: (activity, tier) => editCell(activity, tier, 'add'),
    removeActivity: (activity, tier) => editCell(activity, tier, 'remove'),
    selectCell: (cell) => updateView($, router, { routeCell: cell, notice: null }),
    usageDetail: () => updateView($, router, { usageDetail: !(router.view ?? view).usageDetail }),
    period: (period) => showPeriod(period),
    // The Now tab's Usage links: the Usage tab on the period the line sums.
    usageFor: (period) => showPeriod(period, { tab: 'usage', notice: null, confirmDelete: false }),
    usageGroup: (group) => updateView($, router, { usageGroup: group, usageOpen: null }),
    usageCompare: () => updateView($, router, { usageCompare: !(router.view ?? view).usageCompare }),
    usageOpen: (row) => updateView($, router, { usageOpen: row }),
    // An insight's link: the Routes tab with the grid cell it names open.
    openRoute: (cell) => updateView($, router, { tab: 'routes', routeCell: cell, notice: null }),
    confirmDelete: (asked) => updateView($, router, { confirmDelete: asked }),
    routingMode: (mode) => {
      const from = router.config.mode;
      if (mode === from || !ROUTING_MODES.includes(mode)) return undefined;
      return write(`routing mode ${from} → ${mode}`, { mode });
    },
    activityRouting: (mode) => {
      const from = router.config.activityRouting;
      if (mode === from || !ACTIVITY_MODES.includes(mode)) return undefined;
      return write(`activity routing ${from} → ${mode}`, { activityRouting: mode });
    },
    engine: (engine) => {
      const from = router.config.routingEngine;
      const routingEngine = engineChange(router, engine);
      if (!routingEngine || !ROUTING_ENGINES.includes(engine)) return undefined;
      return write(from === engine ? 'updated Auto for this project' : `routing engine ${from} → ${engine}`, {
        routingEngine,
      });
    },
    refreshProject: () => save({ refresh: true }),
    confirmProjectClear: (asked) => {
      if (router.project) router.project.confirmedClear = asked ? { raw: router.project.preference.raw } : null;
      return updateView($, router, { confirmProjectClear: asked, notice: null });
    },
    clearProject: () => {
      if (!(router.view ?? view).confirmProjectClear || !router.project?.confirmedClear) return undefined;
      return save({
        label: 'cleared stored project routing overrides',
        clearAll: router.project.confirmedClear,
        draft: router.view ?? view,
      });
    },
    // Delete history: every record kept across sessions (usage, the undated savings, activity stats and metrics,
    // subagents) and this session's counts.
    resetStats: async () => {
      router.statsResets += 1;
      router.consultAttempts.clear();
      router.run = null;
      router.afterDown = null;
      router.turnUsage.clear();
      router.turnDecisions.clear();
      router.consultAdvice.clear();
      router.consultOpen.clear();
      router.speed = null;
      router.decisionRecord = null;
      for (const [id, agent] of router.agents) router.agents.set(id, flushedAgent(agent));
      // Every session's records. The marker is written first, so a session still holding its record from before the
      // reset drops it, unless that record's first count has the reset's millisecond or the clock moved back across
      // the reset.
      const clearRecords = async () => {
        const resetAt = Date.now();
        await $.store.set(SAVINGS_RESET_KEY, resetAt);
        router.resetAt = resetAt;
        const { now, later } = historyKeys(await $.store.keys(), await $.session.id());
        // This session's own records go now, as a delete without a read races none of its writes, with the shared
        // record from before 1.10.3, which the marker cannot hide. Every other session's go from a timer, so the press
        // does not wait on a whole-file rewrite per key; the marker already empties them for every reader. Each is read
        // again first: one its session started over after the reset holds counts the reset left, and stays.
        const deleted = await deleteUnless($, now);
        $.clock.after(0, () => deleteUnless($, later, (current) => startedSince(current, resetAt)));
        for (const kind of LEDGER_KINDS)
          router.ledgers[kind] = { own: null, others: LEDGERS[kind].empty(), othersResetAt: resetAt };
        // A record that stays may come back: the shared one from before 1.10.3 has no first count for the marker.
        return now.every((key) => deleted.has(key));
      };
      router.trace = null;
      router.traceFreshSession = null;
      router.traceClearSession = null;
      router.traceOperations.clear();
      const cleared = await clearRecords().catch(() => false);
      // The store kept the history: this session's records start over, and its next write replaces the stored one.
      if (!cleared)
        for (const kind of LEDGER_KINDS) {
          const held = router.ledgers[kind];
          if (held.own)
            held.own = { ...heldRecord(LEDGERS[kind], held.own.sessionId, undefined), stored: held.own.stored };
        }
      await updateView($, router, {
        activityStats: null,
        confirmDelete: false,
        usageOpen: null,
        ...ledgerView(router),
        notice: cleared
          ? 'History deleted: usage, activity and subagent records of every session.'
          : 'This session’s counts cleared. The saved history could not be deleted.',
      });
    },
    discardRouting: () => updateView($, router, { ...EMPTY_ROUTING_DRAFT, notice: null }),
    resetRoutes: () =>
      save({ label: 'cleared stored tier routes and start tier', clearFields: ['routes', 'baselineTier'] }),
    tune: (key, value) => {
      if (key.startsWith('consultant.')) {
        const field = key.slice('consultant.'.length);
        if (!CONSULT_DRAFT_KEYS.includes(field)) return undefined;
        return updateView($, router, {
          consultantDraft: { ...(router.view ?? view).consultantDraft, [field]: value },
          consultantBase: (router.view ?? view).consultantBase ?? router.config.consultant,
          notice: null,
        });
      }
      return updateView($, router, {
        tuning: { ...(router.view ?? view).tuning, [key]: value },
        tuningBase: (router.view ?? view).tuningBase ?? tuningOf(router.config),
        notice: null,
      });
    },
    resetPolicy: () =>
      save({ label: 'cleared stored policy overrides', clearFields: ['policy', 'modes', 'consultant'] }),
    classifier: (id) => {
      const { config } = router;
      if (!id || id === config.classifier || !Object.hasOwn(config.classifiers, id)) return undefined;
      return write(`classifier ${config.classifiers[config.classifier].label} → ${config.classifiers[id].label}`, {
        classifier: id,
      });
    },
    classifierTimeout: (timeoutMs) => {
      const { classifier, classifiers } = router.config;
      const active = classifiers[classifier];
      if (timeoutMs === active.timeoutMs) return undefined;
      return write(`${active.label} deadline ${active.timeoutMs} → ${timeoutMs} ms`, {
        classifiers: { ...classifiers, [classifier]: { ...active, timeoutMs } },
      });
    },
    release: (scope, key) => releaseKey($, router, scope, key),
    undo: async () => {
      const last = (router.view ?? view).lastWrite;
      if (!last) return undefined;
      if (last.restore) return undoRelease($, router, last);
      if (!router.projectUndo) return undefined;
      return save({ label: last.label, undo: router.projectUndo });
    },
  };
  for (const name of SETUP_LOCKED) actions[name] = unlocked(actions[name]);
  return actions;
}

// The next session has its own choice of setup, read at its start or first turn: it starts from the profile.
function dropSetup(router) {
  if (router.setup && router.project) router.config = router.project.preference.config;
  router.setup = null;
  router.setupUse = null;
  // Another process can change a session's mode before this one resumes it.
  router.routingModes.clear();
}

// The session's turns, open run and running agents end with it; the view starts the next session from the counts kept
// across sessions.
async function endSession($, router) {
  router.speed = null;
  router.intentWrites++;
  router.lastServedEffort = null;
  router.firstEffort = null;
  router.queued = { sdk: [], delivered: false, step: null };
  for (const controller of router.controllers) controller.abort();
  router.decisions.clear();
  clearGoal(router);
  router.prompts.clear();
  router.turnFiles.clear();
  router.turnOrigins.clear();
  router.progressNotes.clear();
  router.turnDecisions.clear();
  router.origins = [];
  router.submitting = null;
  clearConsults(router);
  router.goal = null;
  router.decisionRecord = null;
  router.turnConfigs.clear();
  router.turnPins.clear();
  router.turnActivities.clear();
  for (const review of router.reviews.values()) review.controller.abort();
  router.reviews.clear();
  router.turnUsage.clear();
  const run = router.run;
  router.run = null;
  router.afterDown = null;
  try {
    const receipt = await $.state.get(INTENT);
    await $.state.set(INTENT, false, { ifVersion: receipt.version });
  } catch {}
  if (run) await flushRun($, router, run);
  // Agents still running when the session ends: what they did so far is counted.
  const agents = [...router.agents.values()];
  router.agents.clear();
  router.finished.clear();
  await flushSubagents($, router, agents);
  router.view = {
    ...initialView(router.view?.nativeModel ?? ''),
    // The effort carries over /clear until the next turn reads it again, so "your model" keeps its effort.
    nativeEffort: router.view?.nativeEffort ?? null,
    mode: 'auto',
    // The next session's mode until its first turn: its project's and profile's, without this one's mode or setup.
    ...(router.project ? { routingMode: resolveRoutingMode(projectModes(router.project)) } : {}),
    credentials: router.view?.credentials ?? null,
    pluginVersion: router.view?.pluginVersion ?? null,
    newerVersion: router.view?.newerVersion ?? null,
    setup: null,
    setups: router.view?.setups,
    savedSetups: router.view?.savedSetups,
    setupsError: router.view?.setupsError,
    // Counts kept across sessions: the next session starts from them.
    activityStore: router.view?.activityStore ?? null,
    activityMetrics: router.view?.activityMetrics ?? null,
    savingsStore: router.view?.savingsStore ?? null,
    subagentStore: router.view?.subagentStore ?? null,
    usageStore: router.view?.usageStore ?? null,
    consultStore: router.view?.consultStore ?? null,
    usagePeriod: router.view?.usagePeriod ?? 'session',
    health: healthOf(clientOf(router, router.config.classifier), router.config.classifier),
    configPath: router.config.nativePath,
    phase: router.view?.phase === 'unavailable' ? 'unavailable' : 'ready',
    error: router.view?.phase === 'unavailable' ? router.view.error : null,
  };
}

async function imagesOf($, config, decision) {
  if (modelSpec(config, decision?.model)?.imageInput !== false) return false;
  const messages = await transcript($);
  return messages === null || hasImages(messages);
}

function startError(supported, gateway) {
  if (!supported) return `requires Claude Code ${MIN_CLAUDE_CODE} or newer`;
  if (gateway) return GATEWAY_SETTINGS;
  return null;
}

function configurationError(error) {
  return error instanceof ConfigError ? error.message : 'invalid router configuration';
}

// A request's stream with the engine's own items kept in `withheld` until the first item of an answer, which passes
// them on first. A failed request streams those items alone, and passing them on records its API error in the turn
// (and opens Claude Code's usage-limit menu): one sent again leaves them out.
/** @param {Set<string>|null} [ids] */
async function* untilAnswered(stream, withheld, ids = null) {
  let answering = false;
  let item;
  try {
    item = await stream.next();
    while (!item.done) {
      if (ids && item.value.kind === 'tool') ids.add(item.value.id);
      if (withheld && !answering && item.value.kind === 'engine') withheld.push(item.value);
      else {
        if (withheld && !answering) yield* withheld.splice(0);
        answering = true;
        yield item.value;
      }
      item = await stream.next();
    }
    return item.value;
  } finally {
    // Read by hand, so, unlike under `yield*`, a caller that stops early closes the stream only here.
    if (!item?.done) await stream.return?.(undefined);
  }
}

// The reply with its usage corrected for a provider that repeats a miss as a write (reportedUsage).
function reportedResponse(config, response) {
  const usage = reportedUsage(config, response?.usage);
  return usage === response?.usage ? response : { ...response, usage };
}

// A main request on its way to the API. A reply ends a hold on the account of its model; a request to an account whose
// probe is due is that probe, and one that gets no reply (a failed request resolves empty) waits longer for the next.
// With `withheld`, the failed request's engine items wait there for the caller (untilAnswered).
/** @param {unknown[] | null} [withheld] @param {Set<string>|null} [ids] */
async function* sendMain($, router, request, next, cfg, withheld = null, ids = null) {
  const sentAt = Date.now();
  // Taken now: opening the pane before the reply drops the turn's reading (readHolds).
  const sentHolds = router.accountHolds?.value;
  const probe = dueProbeOf(router, cfg, request.model, sentAt);
  forgetWarm(router);
  const response = reportedResponse(
    cfg,
    withheld || ids ? yield* untilAnswered(next(request), withheld, ids) : yield* next(request),
  );
  rememberWarm(router, cfg, request, response, sentAt);
  if (response?.usage)
    await endAnsweredHold($, router, cfg, request.model, response.usage, { at: sentAt, holds: sentHolds });
  else if (probe && response?.stopReason === null && !next.signal.aborted)
    await rescheduleProbe($, router, probe.account);
  return response;
}

/**
 * @typedef {object} Warm
 * @property {any} cfg
 * @property {any} usage the reply's, whose tokens are the cached prefix
 * @property {string} turnId
 * @property {number} at when the request or the ping that last renewed the cache was sent
 * @property {number} spentUsd what this wait's pings have cost
 * @property {{ read: number, usd: number } | null} ping what the last ping renewed and cost
 * @property {{ cancel: () => void } | null} timer
 * @property {boolean} busy a ping is being planned or sent
 * @property {boolean} stopped
 * @property {'5m' | '1h' | null} ttl the reply's cache lifetime, null until it is read
 */

const LONG_TOOLS = /^(Bash|PowerShell|Agent|Task|TaskOutput|Skill|mcp__.+)$/;

function disarmPing(router) {
  router.warm?.timer?.cancel();
  if (router.warm) router.warm.timer = null;
}

function forgetWarm(router) {
  disarmPing(router);
  router.warm = null;
}

function rememberWarm(router, cfg, request, response, at) {
  if (!response?.usage?.model) return;
  router.renewed = null;
  const { usage } = response;
  router.warm = {
    cfg,
    usage,
    turnId: request.turnId,
    at,
    spentUsd: 0,
    ping: null,
    timer: null,
    busy: false,
    stopped: false,
    ttl: null,
  };
}

// The last reply's cache lifetime is known: a wait keeps it. A tool that started while the reply streamed found none to
// keep warm, so it is armed here. Not awaited: the step ends first.
function keepWarm($, router, ttl) {
  if (router.warm) router.warm.ttl = ttl;
  armPing($, router).catch(() => {});
}

// What a ping of `warm` is worth now, or null when none may go out: turned off, routing off, an unknown lifetime or a
// cache already lapsed (a machine that slept), a price that says to stop, or two misses in a row this session.
async function pingPlanOf($, router, warm) {
  if (warm.cfg.keepWarm !== 'on' || router.warmMisses >= 2 || (await routingOff($, router))) return null;
  const { ttl } = warm;
  const plan = ttl && keepWarmPlan(warm.cfg, warm.usage, ttl, Date.now(), warm.ping);
  return plan && Date.now() < warm.at + plan.ttlMs && worthPing(plan, warm.spentUsd) ? { ...plan, ttl } : null;
}

// A long tool is running and no dialog waits for the person.
const toolsAtWork = (router) =>
  router.warmTools.size > 0 && router.permissionPauses.size === 0 && router.elicitations === 0;

// The subagent that asked for permission sends its next request, or ends.
function resumeThread($, router, agentId) {
  if (router.permissionPauses.delete(agentId)) armPing($, router).catch(() => {});
}

// A tool that was asked about starts, so its dialog was answered. A permission request names no call, only the tool.
function answerPause(router, agentId, tool) {
  const asked = router.permissionPauses.get(agentId);
  const index = asked?.indexOf(tool) ?? -1;
  if (index < 0) return;
  asked.splice(index, 1);
  if (!asked.length) router.permissionPauses.delete(agentId);
}

// One timer for the running tools: shortly before the cache's lifetime ends.
async function armPing($, router) {
  const { warm } = router;
  if (!warm || warm.stopped || warm.timer || warm.busy || !toolsAtWork(router)) return;
  warm.busy = true;
  try {
    const plan = await pingPlanOf($, router, warm);
    if (!plan || router.warm !== warm || !toolsAtWork(router)) return;
    const wait = Math.max(0, warm.at + plan.ttlMs - KEEP_WARM_LEAD_MS - Date.now());
    warm.timer = $.clock.after(wait, () => sendPing($, router, warm).catch(() => {}));
  } finally {
    // biome-ignore lint/nursery/useAtomicUpdates: `busy` admits one planner or sender at a time
    warm.busy = false;
  }
}

// One fork of the main thread's last request: it reads the cached prefix, which restarts the lifetime. It is no
// turn.step, so it is not routed or counted; its cost goes to the usage record and the session's decisions.
async function sendPing($, router, warm) {
  warm.timer = null;
  if (router.warm !== warm || warm.busy || !toolsAtWork(router)) return;
  warm.busy = true;
  try {
    const plan = await pingPlanOf($, router, warm);
    const sessionId = await $.session.id();
    if (!plan || router.warm !== warm || !toolsAtWork(router)) return;
    const at = Date.now();
    const resets = router.statsResets;
    const result = await $.model.fork({ prompt: KEEP_WARM_PROMPT }).catch(() => null);
    // A fork's writes are five-minute ones, whatever the main thread's are. Its counters sum its requests, each about
    // the size of the last prompt, which therefore picks the long-context rate.
    const usd = observedReplyUsd(warm.cfg, { ...result?.usage, model: warm.usage.model }, '5m', at, plan.prompt);
    // An answer without a price is not a free one.
    const failure = pingFailure(result) ?? (usd === null ? 'unknown price' : null);
    warm.spentUsd += usd ?? 0;
    warm.stopped = failure !== null;
    if ((await $.session.id()) !== sessionId) return;
    // biome-ignore lint/nursery/useAtomicUpdates: read and written with no await between
    router.warmMisses = failure ? router.warmMisses + 1 : 0;
    if (!failure) {
      // No more than the last request read counts.
      const read = Math.min(renewedRead(result.usage, plan.prompt), warm.usage.cache_read_input_tokens);
      warm.ping = { read, usd };
      warm.at = at;
      if (router.warm === warm) router.renewed = { at, tokens: read, model: warm.usage.model };
    }
    // Deleting the history while the fork was out deletes this ping with it.
    if (router.statsResets === resets) await recordPing($, router, warm, { at, usd, failure });
  } finally {
    // biome-ignore lint/nursery/useAtomicUpdates: `busy` admits one planner or sender at a time
    warm.busy = false;
  }
  await armPing($, router);
}

// A ping changes one thing routing knows: the lifetime of part of the cache the last request used has started again.
// The next main step applies it to the loop it loads, since a `$.state.get` beside the running tool may read an older
// moment. The state holds one prefix and one time, so only the renewed part counts as warm: while the rest still
// lives, Router counts less warm cache than there is, never more. `restAt` keeps when the rest's lifetime began, for
// the cash cap. Only the pinged model's state is renewed: a substituted reply leaves none for the model that served it,
// and another model's cache was not read.
function renewedLoop(router, cfg, loop) {
  const states = Object.entries(loop.models ?? {});
  const newest = Math.max(...states.map(([, state]) => state.lastAt));
  const { renewed } = router;
  if (!(renewed && newest < renewed.at)) return loop;
  // A key is the model's, with `@effort` where efforts do not share a cache.
  const id = cacheKey(cfg, renewed.model);
  const [pinged] = states.filter(([name]) => name.split('@')[0] === id).sort(([, a], [, b]) => b.lastAt - a.lastAt);
  if (!pinged) return loop;
  // A replay of the trace cannot see the ping.
  traceGap(router, cfg.routingEngine);
  const [key, warm] = pinged;
  const prefixTokens = Math.min(warm.prefixTokens, renewed.tokens);
  // What the ping did not read keeps the lifetime it had: the cash cap counts it once that is over (coldShare).
  const rest = prefixTokens < warm.prefixTokens ? { restAt: warm.restAt ?? warm.lastAt } : {};
  return { ...loop, models: { ...loop.models, [key]: { ...warm, ...rest, lastAt: renewed.at, prefixTokens } } };
}

async function recordPing($, router, warm, { at, usd, failure }) {
  addDecision(router, warm.turnId, { at, kind: 'ping', model: warm.usage.model, usd, err: failure });
  // A turn that already completed will not flush its rows again; one completing now flushes them with its end row.
  if (!router.turnConfigs.has(warm.turnId) && !router.completing.has(warm.turnId))
    await flushDecisions($, router, warm.turnId, undefined);
  if (!(usd > 0)) return;
  const ping = { at, usd, model: warm.usage.model };
  if (await addToLedger($, router, 'usage', (record) => addPing(record, ping)))
    await updateView($, router, ledgerView(router, ['usage']));
}

// What a main request to `model` tries again: its account, held with a probe due, or the model itself, whose
// availability hold ended with no answer since. Null for a model with no failure to try again.
function probationOf(router, cfg, loop, model, now) {
  const probe = dueProbeOf(router, cfg, model, now);
  const key = heldKey(loop.held, model);
  const hold = key === undefined ? undefined : loop.held[key];
  const ended = hold?.kind === 'availability' && !isActive(hold, now) ? { key, hold } : null;
  return probe || ended ? { probe, ended } : null;
}

// The route of the second request for a step whose try of a model on probation got no reply: the model or its account
// is held again and the step's route is computed around it. Null when no other model can serve, and the failure stands.
// Only a model on probation: a step does not see why a request failed, so any other failure ends the turn, where
// StopFailure names it, and a request the provider refused is not sent to another model.
async function standInStep($, router, e, { cfg, loop, failed, probation, nativeModel, context, availableModels }) {
  try {
    const { probe, ended } = probation;
    const now = Date.now();
    const held = ended
      ? holdModel(loop.held, ended.key, { kind: 'availability', scope: 'model', until: null }, ended.hold.error, now)
      : loop.held;
    const holds = await routingHoldsOf($, cfg, router);
    // The probed account stays held for this step even when its next probe could not be written.
    const accountHolds = probe ? { ...holds, [probe.account]: probe.hold } : holds;
    const messages = await transcript($);
    const input = {
      nativeModel,
      contextTokens: context.tokens,
      contextKnown: context.known,
      availableModels,
      effort: e.effort,
      // An unreadable transcript cannot establish that a stand-in without image input is safe.
      hasImages: messages === null || hasImages(messages),
      accountHolds,
      learned: router.learned,
      now,
    };
    const renewed = { ...loop, held };
    const moved = continueRoute(cfg, renewed, input);
    const { model } = moved.decision;
    if (isSameModel(model, failed) || !canTakeOver(cfg, renewed, model, input)) return null;
    return moved;
  } catch {
    return null;
  }
}

// The model holds a failed try renewed, written before the stand-in is sent: an aborted stand-in writes no reply, and
// the next turn would try the failed model at once. Returns the loop and the version its reply is written at, or null
// when the write did not succeed: the loop the stand-in was chosen from may be stale, and the stand-in held by now.
async function keepRenewedHold($, router, loop, held, loopVersion, turnId, { key, hold }) {
  const renewed = { ...loop, held };
  router.renewedHold = { turnId, key, was: hold, since: held[key].since };
  const written = await $.state.set({ ...LOOP, id: 'main' }, renewed, { ifVersion: loopVersion }).catch(() => null);
  if (!written?.isSet) return null;
  const shown = /** @type {import('../lib/holds.mjs').HoldSet | null | undefined} */ (router.view?.holds);
  if (shown) await updateView($, router, { holds: { ...shown, models: held } }).catch(() => {});
  return { loop: renewed, loopVersion: written.version };
}

// The row, toast and view of a step sent again as `decision` routes it. Everything but the view's save is done when it
// returns, so nothing waits between the caller's checks and its request.
function announceStandIn($, router, e, { cfg, decision, failed, probation, context }) {
  const { probe, ended } = probation;
  const { model, effort } = decision;
  addDecision(
    router,
    e.turnId,
    failureRow({
      at: Date.now(),
      failure: probe ? probe.hold.kind : 'availability',
      scope: probe ? 'account' : 'model',
      held: probe ? probe.account : ended.key,
      route: `${model}@${effort ?? 'session'}`,
      overCapUsd: decision.overCapUsd,
    }),
  );
  $.ui.toast(`${modelName(failed)} still limited → ${modelName(model)}`);
  return updateView($, router, continuationView(cfg, decision, context)).catch(() => {});
}

// Whether routing is off now: unavailable, or turned off, which can happen while a request is on its way.
async function routingOff($, router) {
  const view = router.view;
  return view?.phase === 'unavailable' || (await modeOf($, router, view?.mode)) === 'manual';
}

// The step's request as `decision` routes it.
function routedRequest(e, decision) {
  const request = { ...e, model: decision.model };
  if (decision.effort === null) delete request.effort;
  else request.effort = decision.effort;
  return request;
}

// A continuation can leave the route selected at turn start, even if it never returns a response.
function rememberDispatch(router, turnId, request) {
  const turn = router.turnActivities.get(turnId);
  if (!turn) return;
  turn.sent = true;
  turn.lastRoute = request ? `${request.model}@${request.effort ?? 'session'}` : null;
}

// A reload can resume a turn without a turn.start. Freeze its config here too, so completion,
// reload, a new main turn, compaction or an off/on interval fences a pending decision.
function stepWire(router, cfg, e, turn, loop, next) {
  if (!effortFirst(cfg)) return null;
  return {
    hold: wireHoldFor(router, cfg, e),
    before: loop,
    choices: [],
    live: () =>
      !next.signal.aborted && router.initialized && next.current() && router.turnConfigs.get(e.turnId) === turn,
  };
}

function wireChanged(decision, before, after) {
  return before?.effort !== after?.effort || (decision.route && holdWirePair(decision, after) !== decision);
}

// Drop only this dispatch's reservation. A stale job must not consume a newer command.
function releaseClaim(router, turnId, send) {
  const generation = send.wire?.claim;
  if (generation == null || router.sessionEpoch !== send.sessionEpoch || router.turnPins.get(turnId) !== generation)
    return false;
  router.turnPins.delete(turnId);
  return router.pinPresses === generation;
}

async function publishDispatch($, router, request, send) {
  const { wire } = send;
  const consume = releaseClaim(router, request.turnId, send);
  if (!wire.live()) return;
  const selected = wire.authorized?.loop.decision;
  if (!selected) {
    rememberDispatch(router, request.turnId, null);
    return updateView($, router, {
      phase: 'routed',
      activeTurnId: request.turnId,
      selectedModel: request.model,
      actualModel: null,
      effort: request.effort ?? null,
      routeSnapshot: null,
      lastSwitch: null,
      reason: 'native-fallback',
      tier: null,
      fallback: null,
      estimate: null,
    });
  }
  // Use the actual native pair for the request, not the unadjusted incoming
  // event. Keep the separate Auto target and exclusions from the assessment.
  const observed = (choice) =>
    selected.route || choice.route ? choice : { ...choice, model: request.model, effort: request.effort ?? null };
  const decision = observed(selected);
  // Start retiring a dispatched command before optional logging or toasts.
  const shown = consume
    ? clearIntent($, router, wire.command ?? router.view, wire.view, true)
    : updateView($, router, wire.view);
  try {
    if (wire.start) {
      prepareActivity($, router, null, wire.start, decision);
      rememberDispatch(router, request.turnId, decision.route ? request : null);
    }
    const from = wire.switchFrom;
    if (from && !wire.start) applyReviewLabel(router, request.turnId, decision);
    if (from && decision.route) announceSwitch($, null, send.autoConfig, from, decision);
    for (const choice of wire.choices)
      addDecision(router, request.turnId, decisionRow({ ...choice, decision: observed(choice.decision) }));
  } finally {
    await shown;
  }
}

// A lost write must not update the winning loop. Its still-current physical
// request and reply nevertheless own the band, pane and route line.
function showObservedReply($, router, request, response) {
  return updateView($, router, {
    ...responseMetrics(router.view, response, null, Date.now()),
    delegatedModel: request.model,
    delegatedEffort: request.effort ?? null,
  }).catch(() => {});
}

// Return only our revision. Neither a refused write nor an exception makes
// it safe to retry at a competing writer's version.
async function writeMain($, loop, ifVersion) {
  try {
    const result = await $.state.set({ ...LOOP, id: 'main' }, loop, { ifVersion });
    return result.isSet ? result.version : null;
  } catch {
    return null;
  }
}

async function saveReply($, router, next, observed, version, request, response) {
  const expected = next.wire?.authorized ? await next.wire.publication : version;
  const saved = expected != null && (await writeMain($, observed, expected)) != null;
  if (!saved && (next.wire ? next.wire.live() : next.autoConfig && !next.signal.aborted && next.current()))
    await showObservedReply($, router, request, response);
  return saved;
}

async function* forwardMain($, router, request, send, next) {
  noteConsultRequest($, router, request, send.sessionId);
  // This native request passed the exclusion guard, but neither its start nor
  // its reply may replace the unreadable evidence needed by the next dispatch.
  if (send.unverifiedFirst) {
    if (send.current()) router.lastServedEffort = null;
    return yield* next(request);
  }
  // The final exclusion check has passed. Start publication with the actual
  // send, with no state wait in between. A rejected publication blocks the reply write.
  const authorized = send.wire?.authorized;
  if (authorized) send.wire.publication = writeMain($, authorized.loop, authorized.version);
  const saved = rememberFirstEffort($, router, request, send).catch(() => {});
  const observedRequest = authorized?.loop.decision.route ? request : nativeObservation(router, send, request);
  const shown = send.wire ? publishDispatch($, router, observedRequest, send).catch(() => {}) : null;
  const measure = sessionPolicy(send.autoConfig) && router.mainInFlight === 1 && authorized?.loop.decision.route;
  const serial = router.mainSerial;
  const timing = measure ? { start: Date.now(), elapsedMs: 0 } : null;
  send.timing = timing;
  let response;
  try {
    response = yield* next(request);
    if (timing && router.mainSerial === serial) timing.elapsedMs = Date.now() - timing.start;
  } finally {
    await send.wire?.publication;
    await saved;
    await shown;
  }
  await suspendFirst($, router, send, request, response).catch(() => {});
  if (send.wire?.live() && !send.wire.authorized && !send.wire.nativePass) {
    rememberServedEffort(router, request.turnId, observedRequest, response);
    await showObservedReply($, router, observedRequest, response);
  }
  return response;
}

// Refit at most once from the original vote and advice, even for an empty pool.
// Returning the original loop means no refit has been used yet.
function fitDispatch(step, hold) {
  const { cfg, wire, loop, context } = step;
  if (!wire.reassess || loop.decision.reason === CLASSIFIER_OUTAGE || !wireChanged(loop.decision, wire.hold, hold))
    return loop;
  const changed = invalidateChangedRouteCheckpoint({
    ...wire.reassess(hold),
    engineModel: loop.engineModel,
    noAdvice: loop.noAdvice,
    checkpointPrefix: loop.checkpointPrefix,
  });
  const [first] = wire.choices;
  wire.choices = [
    { ...first, at: Date.now(), kind: first?.kind ?? 'observed', engine: 'auto', decision: changed.decision },
  ];
  wire.view = {
    ...wire.view,
    ...continuationView(cfg, changed.decision, context),
    routeSnapshot: routeSnapshot(cfg.routingEngine, changed.decision, wire.evidence, null),
    ...(wire.switchFrom
      ? switchView(wire.switchFrom, changed.decision, activityLabel(cfg, changed.decision), Date.now())
      : {}),
  };
  return changed;
}

function nativeConflict(cfg, router, wire, rejected, native) {
  const blocked = heldIds(cfg, wire.before.held, router.accountHolds?.value, Date.now());
  return [rejected, ...router.newHolds, ...blocked].some((model) => samePhysicalModel(cfg, model, native));
}

async function refuseChanged($, router, e, wire) {
  const answer = 'No eligible model: routing state changed before dispatch.';
  if (wire.live())
    await updateView($, router, { phase: 'ready', activeTurnId: null, routeSnapshot: null, notice: answer }).catch(
      () => {},
    );
  return { turnId: e.turnId, index: e.index, answer, toolUses: [], stopReason: 'end_turn', usage: null };
}

async function* dispatchStep($, router, e, next, step) {
  const { cfg, nativeModel, wire } = step;
  if (!next.current()) return yield* next(e);
  if (!wire) {
    const pinPresses = router.turnPins.get(e.turnId);
    if (pinPresses !== undefined) {
      router.turnPins.delete(e.turnId);
      if (pinPresses === router.pinPresses) await clearIntent($, router, router.view, {});
    }
    return yield* sendRouted($, router, e, next, step);
  }
  if (!wire.live()) return yield* next(e);
  const hold = wireHoldFor(router, cfg, e);
  const ranked = fitDispatch(step, hold);
  if (wire.intent != null) {
    if (e.index > 0 || wire.intent !== router.pinPresses || [...router.turnPins.values()].includes(wire.intent))
      return yield* next(e);
    router.turnPins.set(e.turnId, wire.intent);
    wire.claim = wire.intent;
  }

  // The only awaited reservation writes the prior state, never a proposal.
  // A compaction, hold or mode change can safely build on what it reads.
  const reserved = await writeMain($, wire.before, step.loopVersion);
  if (reserved == null || router.newHolds.size) {
    if (nativeConflict(cfg, router, wire, ranked.decision.model, e.model)) return refuseChanged($, router, e, wire);
    return yield* next(e);
  }
  if (!wire.live() || (wire.claim != null && e.index > 0)) return yield* next(e);

  // From here to the send there are no more asynchronous checks. Refit once
  // from the original evidence if this reservation crossed a hold change.
  wire.context = step.context;
  const current = wireHoldFor(router, cfg, e);
  const loop = ranked === step.loop ? fitDispatch(step, current) : ranked;
  if (wireChanged(loop.decision, ranked === step.loop ? current : hold, current)) {
    const fallback = { ...wire.before, turnId: e.turnId, decision: null, suspended: true };
    wire.nativePass = true;
    return yield* passMain($, e, next, fallback, reserved, nativeModel, 'no-route-native', router);
  }
  if (sessionRefuses(cfg, cfg.routingMode?.mode ?? cfg.mode, loop.decision)) {
    const answer = 'No eligible model: Cost cannot satisfy this override. Choose a lower tier or change mode.';
    if (releaseClaim(router, e.turnId, next))
      await clearIntent($, router, wire.command ?? router.view, { notice: answer }, true);
    return { turnId: e.turnId, index: e.index, answer, toolUses: [], stopReason: 'end_turn', usage: null };
  }
  wire.authorized = { loop, version: reserved };
  return yield* sendRouted($, router, e, next, { ...step, loop, loopVersion: reserved });
}

// Said once a session, when a move onto credits was made for a plan near its limit.
function noticePlanPressure($, router, cfg, decision) {
  // A shadow target or a move delayed by dwell is not a request on credits.
  if (router.pressureNoticed || !decision.auto?.planPressure || cfg.models[decision.route.model]?.billing !== 'credits')
    return;
  router.pressureNoticed = true;
  const near = decision.auto.planPressure;
  const others = Array.isArray(near) && near.some((account) => account !== PLAN_ACCOUNT);
  $.ui.toast(
    others
      ? `Balanced Auto is using credits to conserve plan quota on ${near.join(', ')} (at least 85% used).`
      : 'Balanced Auto is using credits to conserve the Claude plan (at least 85% used).',
  );
}

async function* sendRouted($, router, e, next, step) {
  const { cfg, sessionId, nativeModel, context, availableModels, turn } = step;
  let { loop, loopVersion } = step;
  // Effort-first has just reserved its revision. Classic already stored the
  // attempt with its decision; use that identity even if its reply write loses.
  if (cfg.routingEngine === 'auto' && e.index === 0) {
    if (step.wire) loop.firstAttempt = loopVersion;
    next.firstAttempt = loop.firstAttempt;
  }
  if (loop.decision.reason === 'effort-unavailable')
    return yield* passMain($, e, next, loop, loopVersion, nativeModel, 'effort-unavailable', router);
  // An outage turn, and an auto decision without a route, send the step as Claude Code built it.
  const outage = loop.decision.reason === CLASSIFIER_OUTAGE;
  if (outage || (cfg.routingEngine === 'auto' && !loop.decision.route)) {
    const reason = outage ? CLASSIFIER_OUTAGE : 'no-route-native';
    return yield* passMain($, e, next, loop, loopVersion, nativeModel, reason, router);
  }
  // Only a route approved by the candidate gate may use a recovery-only model.
  if (cfg.routingEngine === 'auto') {
    next.routedModel = loop.decision.model;
    noticePlanPressure($, router, cfg, loop.decision);
  }
  let request = routedRequest(e, loop.decision);
  // Read again, not `turn`: a pinned turn's decision (decideTurn) fixed its pin's configs during this step.
  const traced = cfg.routingEngine === 'shadow' && !next.signal.aborted && (await $.session.id()) === sessionId;
  // A model pick during Shadow's last read can take ownership away before the send.
  if (cfg.routingEngine === 'shadow' && !next.current()) {
    traceGap(router, cfg.routingEngine);
    return yield* next(e);
  }
  if (traced) traceRequest(router, e, router.turnConfigs.get(e.turnId) ?? turn, request, 'auto', loop);
  // biome-ignore lint/nursery/useAtomicUpdates: the request sent last names the model, whatever ran before it
  router.lastRequested = request.model;
  // `auto` keeps a failed step as it is: its turn ends, and the failure holds what it names.
  const probation =
    cfg.routingEngine === 'auto' || loop.decision.effortOverride
      ? null
      : probationOf(router, cfg, loop, request.model, Date.now());
  // Only a request on probation can be sent again, so only its failure's items are held back.
  const withheld = probation ? /** @type {unknown[]} */ ([]) : null;
  rememberDispatch(router, e.turnId, loop.decision.route ? request : null);
  const ids = consultBatchIds(router, cfg);
  // Kept for the compaction shadow: a cache is warm or cold when the request leaves, not when its reply arrives, and
  // the learned record must not yet hold this reply.
  let sentAt = Date.now();
  let { learned } = router;
  let response = yield* sendMain($, router, request, next, cfg, withheld, ids);
  const unanswered = response?.stopReason === null && response.usage === null;
  if (probation && unanswered && !next.signal.aborted && (await $.session.id()) === sessionId) {
    const failed = request.model;
    const retry = { cfg, loop, failed, probation, nativeModel, context, availableModels };
    let moved = await standInStep($, router, e, retry);
    if (moved && probation.ended) {
      const kept = await keepRenewedHold($, router, loop, moved.held, loopVersion, e.turnId, probation.ended);
      if (kept) ({ loop, loopVersion } = kept);
      else moved = null;
    }
    if (moved) {
      // Read last: routing turned off or a new session since the try sends the conversation nowhere else.
      const live = (await $.session.id()) === sessionId && !(await routingOff($, router));
      if (live && !next.signal.aborted) {
        withheld?.splice(0);
        loop = moved;
        request = routedRequest(e, loop.decision);
        // A trace holds one request per step, so a replay cannot follow this one.
        traceGap(router, cfg.routingEngine);
        router.lastRequested = request.model;
        rememberDispatch(router, e.turnId, request);
        const published = announceStandIn($, router, e, { ...retry, decision: loop.decision });
        ids?.clear();
        sentAt = Date.now();
        ({ learned } = router);
        response = yield* sendMain($, router, request, next, cfg, null, ids);
        await published;
      }
    }
  }
  // Not sent again: the failure stands as Claude Code reported it.
  if (withheld?.length) yield* withheld.splice(0);
  if (!next.signal.aborted && (await $.session.id()) === sessionId) {
    rememberServedEffort(router, e.turnId, request, response);
    const sent = { turnId: e.turnId, cfg, loop, loopVersion, request, sentAt, learned, response, nativeModel };
    await observeRouted($, router, next, sent);
    observeConsultBatch(router, cfg, sessionId, nativeModel, request, response, loop, ids, next.mainSerial);
  }
  // A traced request stopped before its reply is recorded as unanswered when the turn is written (settleTrace). One
  // stopped before it was traced, or answered under another session, leaves the trace short of what routing did.
  else if (cfg.routingEngine === 'shadow' && !(traced && next.signal.aborted)) router.trace?.reasons.add('aborted');
  return response;
}

function resetEngine(router, cfg, configured, { model, turnId }, previous, preview = false) {
  let loop = previous;
  // Engine state is incompatible, but physical cache/usage observations remain valid across engine changes.
  const changed =
    loop.activeEngine !== cfg.routingEngine || (effortFirst(cfg) ? cfg.autoPolicy : undefined) !== loop.autoPolicy;
  if ((cfg.routingEngine === 'auto' || loop.activeEngine === 'auto') && changed) {
    const fresh = emptyLoop(configured, model);
    // A policy swap does not start a new turn. Keep the engine's fallback and one-turn
    // controls. The old generation forces fresh demand even on a running pin.
    const sameTurn = loop.activeEngine === cfg.routingEngine && loop.turnId === turnId;
    const owner =
      loop.auto ??
      (loop.decision?.beforeEffortExternal && typeof loop.decision.beforeEffort?.model === 'string'
        ? externalIncumbent(cfg, { requestedModel: loop.decision.beforeEffort.model, effort: null, usage: null })
        : null);
    const keepAuto =
      loop.activeEngine === cfg.routingEngine &&
      owner &&
      (sameTurn || owner.fallback || owner.incumbentOrigin === 'external-fallback');
    loop = {
      ...loop,
      ...(loop.discovery ? { discovery: false } : {}),
      ...(loop.episode ? { episode: null } : {}),
      lastRoute: fresh.lastRoute,
      lastActivity: fresh.lastActivity,
      route: fresh.route,
      state: fresh.state,
      turnId: sameTurn ? loop.turnId : null,
      decision: sameTurn ? loop.decision : null,
      suspended: sameTurn && loop.suspended,
      reviewedAt: loop.requests,
      observedFrom: null,
      // Preserve the physical owner until Auto can re-enter. stateFor reinitializes votes
      // from the new generation; no advice or activity crosses the policy boundary.
      auto: keepAuto
        ? {
            version: autoStateVersion(cfg),
            generation: loop.generation,
            state: initialAutoState({ demand: TIERS.indexOf(cfg.baselineTier) }),
            incumbent: owner.incumbent,
            incumbentId: owner.incumbentId,
            incumbentOrigin: owner.incumbentOrigin,
            savedPin: owner.savedPin,
            fallback: owner.fallback,
          }
        : null,
      shadow: undefined,
      generation: loop.generation + 1,
      activeEngine: cfg.routingEngine,
    };
    if (effortFirst(cfg)) loop.autoPolicy = cfg.autoPolicy;
    else delete loop.autoPolicy;
    delete loop.firstEffort;
    if (!preview) {
      for (const review of router.reviews.values()) review.controller.abort();
      router.reviews.clear();
      router.decisions.clear();
    }
  }
  return loop;
}

async function continueAuto($, router, cfg, prior, e, context, { wire, ...traceInput }) {
  let loop = prior;
  const messages = await transcript($);
  if (messages) loop = withHistoryCursor(loop, messages.length);
  const now = Date.now();
  const facts = {
    ...stepFacts(cfg, router, loop, e, messages ?? [], context),
    midTurn: true,
    ...planAt(router, cfg, context, now),
  };
  // An unreadable transcript cannot establish that an image-ineligible request is safe.
  facts.hasImages = messages ? hasImages(messages) : true;
  const observed = messages
    ? routingBucket(
        observedActivity(
          messages,
          observedActivityBoundary(promptIndex(messages), loop.observedFrom) ?? messages.length,
        ),
      )
    : null;
  const previous = loop.decision;
  const priorReassess = wire?.reassess;
  const ranked = rankAuto(cfg, loop, { ...traceInput, facts, now }, wire, { continuation: true, observed });
  if (sameConsultDemand(cfg, loop, ranked, facts)) {
    if (wire) wire.reassess = priorReassess;
    return loop;
  }
  loop = ranked;
  if (messages && previous && (previous.model !== loop.decision.model || previous.effort !== loop.decision.effort))
    loop.checkpointPrefix = { count: messages.length, signature: historySignature(messages) };
  if (JSON.stringify(previous.auto) !== JSON.stringify(loop.decision.auto))
    recordChoice(router, e.turnId, wire, {
      at: Date.now(),
      kind: 'observed',
      engine: 'auto',
      mode: cfg.routingMode.mode,
      decision: loop.decision,
      facts,
    });

  return loop;
}

async function traceContinuation($, router, cfg, loop, e, traceInput, knownMessages = undefined) {
  if (cfg.routingEngine === 'shadow') {
    // Replay's incumbent may differ from the table's: retain unconditional modality and checkpoint evidence.
    // Failure stays unknown, never a false assertion that the hypothetical route can accept this history.
    let replayMessages;
    let actualHasImages = null;
    try {
      replayMessages = knownMessages === undefined ? await transcript($) : knownMessages;
      if (replayMessages) actualHasImages = hasImages(replayMessages);
    } catch {
      replayMessages = null;
    }
    traceOp(
      router,
      e,
      cfg,
      'continue',
      {
        ...traceInput,
        progress: isProgressOrigin(router.turnOrigins.get(e.turnId)),
        actualHasImages,
      },
      loop,
      replayMessages,
    );
  }
}

// A superseded explicit choice skipped classification. Resolve its replacement once; never cast a second vote.
async function decideCurrentIntent($, router, e, signal, step) {
  const first = await decideTurn($, router, e, signal, step);
  if (!first?.superseded) return first;
  if (signal.aborted || (await $.session.id()) !== step.sessionId) return null;
  const next = await decideTurn($, router, e, signal, { ...step, intent: pendingIntent(router, step.intent) });
  return next?.superseded ? null : next;
}

// A candidate reservation belongs to one dispatch, never to a retry. Without a
// committed decision, effort-first and queued controls wait for a new prompt;
// only legacy automatic routing may decide for the first time on a tool step.
function decisionOf($, router, e, signal, step) {
  if (step.wire) return decideCurrentIntent($, router, e, signal, step);
  const key = `${step.sessionId}:${e.turnId}:${step.loop.generation}`;
  const held = router.decisions.get(key);
  if (held) return held;
  const job = decideCurrentIntent($, router, e, signal, step);
  const forget = () => {
    if (router.decisions.get(key) === job) router.decisions.delete(key);
  };
  job.then((selected) => selected || forget(), forget);
  router.decisions.set(key, job);
  return job;
}

// A main step sent as Claude Code built it leaves no trace request, though the trace may already hold the turn.
function traceGap(router, engine) {
  if (engine === 'shadow') router.trace?.reasons.add('gap');
}

// The guard covers the whole main step, from before its loop read to its reply's write: an agent's hold clear queues
// for that window and is merged into that write (clearAgentHeld), so it cannot move the version this step's own
// decision and reply writes need.
async function* stepMain($, router, e, next) {
  // Capture ownership before even lazy profile loading. An old request must never
  // claim a replacement turn's intent after a read, reload or off/on interval.
  next.sessionEpoch = router.sessionEpoch;
  next.goalEpoch = router.goalEpoch;
  const { offSwitches } = router;
  next.current = () =>
    router.sessionEpoch === next.sessionEpoch &&
    router.goalEpoch === next.goalEpoch &&
    router.offSwitches === offSwitches;
  if (!e.agentId) next.sessionId = await $.session.id().catch(() => undefined);
  const initialized = await ensureInitialized($, router);
  if (!e.agentId && next.sessionId && next.current()) await restoreConsultTurn($, router, e, next.sessionId);
  if (!initialized) return yield* next(e);
  if (e.agentId) return yield* stepAgent($, router, e, next);
  if (!next.current()) return yield* next(e);
  next.mainSerial = ++router.mainSerial;
  router.mainInFlight += 1;
  try {
    return yield* mainStep($, router, e, next);
  } finally {
    releaseClaim(router, e.turnId, next);
    router.mainInFlight -= 1;
    if (!router.mainInFlight) router.newHolds.clear();
  }
}

// Only an unloaded ledger can need recovery (e.g. a Mod reload between tool steps). A matching pending
// row proves main-turn ownership for StopFailure, even when no new turn.start occurs.
async function restoreConsultTurn($, router, e, sessionId) {
  const epoch = router.sessionEpoch;
  if (
    router.ledgers.consults.own?.sessionId !== sessionId &&
    (router.config.consultant.enabled ||
      router.view?.consultSession?.since != null ||
      (e.index > 0 && router.mainTurnId === null))
  ) {
    await ownRecord($, router, 'consults').catch(() => {});
  }
  if (
    e.index > 0 &&
    router.sessionEpoch === epoch &&
    router.mainTurnId === null &&
    router.ledgers.consults.own?.sessionId === sessionId &&
    router.ledgers.consults.own.record.pending.some((row) => row.turnId === e.turnId)
  )
    Object.assign(router, { mainTurnId: e.turnId });
}

function activeAutoConfig(cfg, mode, view) {
  return mode === 'auto' && view?.phase !== 'unavailable' && cfg?.routingEngine === 'auto' ? cfg : null;
}

async function rememberStepMode($, router, e, { kept: saved, mode, forcedOff }, sessionId) {
  // A mode the store could not give is not written over the saved one it may hide; one already saved is not
  // written again, as each write rewrites the whole store before the request goes.
  const remembered = saved === undefined || router.storedModes.get(sessionId) === mode || (await rememberMode($, mode));
  if (remembered && saved !== undefined) router.storedModes.set(sessionId, mode);
  await updateView($, router, {
    mode,
    forcedOff,
    nativeEffort: e.effort ?? null,
    ...(!remembered ? { notice: 'Resume preference could not be saved. Current mode remains active.' } : {}),
  });
}

async function continueWithConsult($, router, cfg, loop, e, { context, nativeModel, availableModels, wire }, pair) {
  const messages = await transcript($);
  if (!messages) return null;
  const accountHolds = await routingHoldsOf($, cfg, router);
  const now = Date.now();
  const facts = stepFacts(cfg, router, loop, e, messages, context);
  const input = {
    facts,
    accountHolds,
    availableModels,
    nativeModel,
    now,
    contextTokens: context.tokens,
    contextKnown: context.known,
    effort: e.effort,
    hasImages: facts.hasImages,
    held: heldIds(cfg, loop.held, accountHolds, now),
    wireHold: wireHoldFor(router, cfg, e),
  };
  const kept = holdWireEffort(keepConsultModel(cfg, loop, loop, pair, facts), input.wireHold);
  const candidates =
    cfg.routingEngine === 'auto'
      ? consultationCandidates(cfg, loop, kept, input, loop.auto?.incumbent ?? kept.decision.route, input.held)
      : null;
  if (!canRetainConsult(cfg, loop, pair, kept.decision.effort, input, candidates)) return null;
  const routed = continueRoute(cfg, kept, { ...input, learned: router.learned });
  if (wire) wire.reassess = undefined;
  await choiceView($, router, wire, { phase: 'routed', ...continuationView(cfg, routed.decision, context) });
  return routed;
}

// Whether the table's next route has to read images. `input.hasImages` answers for the running model only, so a move to
// a model that reads none is checked against the transcript first.
async function moveMeetsImages($, router, cfg, loop, input) {
  if (cfg.routingEngine === 'auto' || loop.decision.effortOverride || input.hasImages) return input.hasImages;
  const { model } = continueRoute(cfg, loop, { ...input, learned: router.learned }).decision;
  return !isSameModel(model, loop.decision.model) && imagesOf($, cfg, { model });
}

// A stand-in taken between two steps adds a row only when its cache write is over the cap: the person set that limit.
// `auto` keeps its own cap, and an effort override keeps the decision of the turn's start.
function noteOverCap(router, cfg, turnId, decision, context) {
  if (cfg.routingEngine === 'auto' || decision.effortOverride || decision.overCapUsd === undefined) return;
  addDecision(
    router,
    turnId,
    decisionRow({
      at: Date.now(),
      kind: 'observed',
      engine: cfg.routingEngine,
      origin: router.turnOrigins.get(turnId) ?? 'unknown',
      mode: cfg.routingMode?.mode ?? null,
      decision,
      facts: { contextTokens: context.tokens },
    }),
  );
}

async function continueMain($, router, cfg, prior, e, context, nativeModel, availableModels, wire) {
  let loop = prior;
  const assessment = { alt: null, evidence: null, wire };
  const consult = router.consultContinuation;
  if (consult?.turnId === e.turnId && consult.generation === loop.generation) {
    router.consultContinuation = null;
    const retained = await continueWithConsult(
      $,
      router,
      cfg,
      loop,
      e,
      { context, nativeModel, availableModels, wire },
      consult.pair,
    );
    if (retained) return retained;
    // If advice cannot retain the pair, route normally on the original diagnostic too.
    if (loop.advisedFailures?.includes(consult.toolId))
      loop = { ...loop, advisedFailures: loop.advisedFailures.filter((id) => id !== consult.toolId) };
  }
  // A review answer applies first, so tool calls made after its snapshot can still move the route up.
  if (!loop.decision.effortOverride) {
    loop = await reviewMidTurn($, router, cfg, loop, e, { context, nativeModel, availableModels }, assessment);
    loop = await moveOnObserved($, router, cfg, loop, e, context, nativeModel);
  }
  const stepHolds = await routingHoldsOf($, cfg, router);
  const effortMessages =
    cfg.routingEngine === 'shadow' && loop.decision.effortOverride ? await transcript($) : undefined;
  if (effortMessages) loop = withHistoryCursor(loop, effortMessages.length);
  const images =
    (cfg.routingEngine === 'auto' && !loop.decision.effortOverride) || loop.decision.reason === 'effort-unavailable'
      ? false
      : effortMessages !== undefined && modelSpec(cfg, loop.decision.model)?.imageInput === false
        ? effortMessages === null || hasImages(effortMessages)
        : await imagesOf($, cfg, loop.decision);
  const now = Date.now();
  const plans = cfg.routingEngine === 'shadow' && planAt(router, cfg, context, now);
  const traceInput = {
    hasImages: images,
    planPressure: plans ? plans.planPressure : false,
    planFull: plans ? plans.planFull : false,
    nativeModel,
    contextTokens: context.tokens,
    contextKnown: context.known,
    availableModels,
    effort: e.effort,
    accountHolds: stepHolds,
    held: heldIds(cfg, loop.held, stepHolds, now),
    now,
  };
  traceInput.hasImages = await moveMeetsImages($, router, cfg, loop, traceInput);
  if (loop.decision.effortOverride) {
    const facts = {
      ...(cfg.routingEngine === 'shadow'
        ? stepFacts(cfg, router, loop, e, effortMessages ?? [], context)
        : {
            turnKey: e.turnId,
            effort: e.effort ?? null,
            contextTokens: context.tokens,
            historyMeasured: loop.historyMeasured !== false,
            models: loop.models,
            learned: router.learned,
            requests: loop.requests,
            lastRequest: loop.lastRequest,
          }),
      midTurn: true,
      hasImages: images,
    };
    traceInput.facts = facts;
    traceInput.effortOverride = loop.decision.effortOverride;
    traceInput.engineModel = e.model;
    loop = holdStepEffort(router, cfg, e, effortRoute(cfg, loop, traceInput));
  } else
    loop = holdStepEffort(
      router,
      cfg,
      e,
      cfg.routingEngine === 'auto'
        ? await continueAuto($, router, cfg, loop, e, context, {
            ...traceInput,
            wire,
            onEvidence: (value) => {
              assessment.evidence = value;
            },
          })
        : continueRoute(cfg, loop, { ...traceInput, learned: router.learned }),
    );
  noteOverCap(router, cfg, e.turnId, loop.decision, context);
  await traceContinuation($, router, cfg, loop, e, traceInput, effortMessages);
  await choiceView($, router, wire, {
    phase: 'routed',
    ...continuationView(cfg, loop.decision, context),
    routeSnapshot: routeSnapshot(cfg.routingEngine, loop.decision, assessment.evidence, assessment.alt),
  });
  return loop;
}

function clearUntrustedObserved(loop, loaded, turnId) {
  return loop.turnId !== turnId || (loaded && !Object.hasOwn(loaded, 'historyCursor'))
    ? { ...loop, observedFrom: null }
    : loop;
}

// Classic also needs a new first-attempt identity on an index-zero retry,
// even if the checkpoint did not move. Effort-first reserves at dispatch.
async function reserveContinuation($, router, next, step) {
  const { cfg, loop, loopVersion, sessionId, wire } = step;
  const invalidated = invalidateChangedRouteCheckpoint(loop);
  const retry = cfg.routingEngine === 'auto' && cfg.effortPerMessage && step.index === 0;
  if (wire || (invalidated === loop && !retry)) return { loop: invalidated, loopVersion };
  if (next.signal.aborted || (await $.session.id()) !== sessionId) return null;
  const written = await $.state.set({ ...LOOP, id: 'main' }, invalidated, { ifVersion: loopVersion });
  if (!written.isSet) {
    traceGap(router, cfg.routingEngine);
    return null;
  }
  return { loop: invalidated, loopVersion: written.version };
}

async function* passUndecided($, router, e, next, { cfg, loop, loopVersion, nativeModel }) {
  if (next.wire || router.sessionEpoch !== next.sessionEpoch) return yield* next(e);
  if (!next.signal.aborted && (await $.session.id()) === next.sessionId && router.view?.activeTurnId === e.turnId) {
    const reserved = await $.state.set({ ...LOOP, id: 'main' }, loop, { ifVersion: loopVersion });
    if (reserved.isSet) return yield* passMain($, e, next, loop, reserved.version, nativeModel, 'manual', router);
  }
  traceGap(router, cfg.routingEngine);
  return yield* next(e);
}

// A main step's routing mode. `kept` is what may be remembered: undefined, which writes nothing, while one of
// `models` routes itself, as that Manual is not the person's choice.
async function stepModeOf($, router, models, view) {
  const saved = await savedMode($, router);
  for (const model of models)
    if (await routesItself($, router, model)) return { kept: undefined, mode: 'manual', forcedOff: true };
  // The view's Manual that a self-routed model forced is no one's choice: the start rule answers once it is left.
  const kept = saved === null && view.forcedOff ? await startMode($, router, models[0]) : saved;
  return { kept, mode: kept ?? view.mode, forcedOff: false };
}

async function* mainStep($, router, e, next) {
  // A main request goes out as Claude Code built it unless sendRouted routes it, so its model is the one a failure
  // holds (holdFailedModel) until sendRouted names another.
  router.lastRequested = e.model;
  const turn = router.turnConfigs.get(e.turnId) ?? (await turnConfigOf($, router));
  if (!next.current()) return yield* next(e);
  const cfg = turn.config;
  next.autoConfig = activeAutoConfig(cfg, router.view?.mode, router.view);
  if (effortFirst(cfg) && !router.turnConfigs.has(e.turnId)) router.turnConfigs.set(e.turnId, turn);
  const sessionId = next.sessionId ?? (await $.session.id());
  // biome-ignore lint/nursery/useAtomicUpdates: the dispatch alone owns next throughout this read.
  next.sessionId = sessionId;
  const [nativeModel, view] = await Promise.all([$.session.model(), readView($, router)]);
  const stepMode = await stepModeOf($, router, [nativeModel, e.model], view);
  const { mode } = stepMode;
  if (!next.current()) return yield* next(e);
  next.autoConfig = activeAutoConfig(cfg, mode, view);
  const freshTrace =
    router.traceFreshSession === sessionId ||
    (router.traceClearSession !== null && router.traceClearSession !== sessionId);
  router.traceFreshSession = null;
  router.traceClearSession = null;
  if (e.index === 0) await rememberStepMode($, router, e, stepMode, sessionId);
  const ref = { ...LOOP, id: 'main' };
  const loaded = await $.state.get(ref);
  if (!next.current()) return yield* next(e);
  let loopVersion = loaded.version;
  // The session's model names its tier in the configured routes: a mode's table can run it at another tier.
  let loop = prepareLoop(loaded.value ?? emptyLoop(turn.configured, e.model), e.messageCount);
  loop = clearUntrustedObserved(loop, loaded.value, e.turnId);
  loop = renewedLoop(router, cfg, resetEngine(router, cfg, turn.configured, e, loop));
  if (loaded.value && loop.generation !== loaded.value.generation) {
    clearGoal(router);
    next.goalEpoch = router.goalEpoch; // This step reset its own history.
  }
  if (cfg.routingEngine === 'shadow' && router.config.routingEngine === 'shadow') {
    await ensureTrace($, router, e, turn, loop, Boolean(loaded.value), freshTrace);
    router.traceOperations.delete(e.turnId);
    if (loaded.value && loop.generation !== loaded.value.generation)
      addTrace(router, e, { type: 'reset', at: Date.now(), cause: 'history', loop, generation: loop.generation });
  } else if (router.trace) router.trace.reasons.add('mode-gap');
  if (view.phase === 'unavailable' || mode === 'manual') {
    return yield* passMain($, e, next, loop, loopVersion, nativeModel, 'manual', router);
  }
  const firstKnown = await knownFirstEffort($, router, cfg, e, next, loop);
  if (firstKnown === null) return yield* next(e);
  if (!firstKnown || (loop.turnId === e.turnId && isNativeFallback(loop, e.model))) {
    return yield* passMain($, e, next, loop, loopVersion, nativeModel, 'native-fallback', router);
  }
  const wire = stepWire(router, cfg, e, turn, loaded.value ?? loop, next);
  next.wire = wire;
  // Classic writes its decision before dispatch. Bind the attempt to the
  // revision it must win, not the revision returned after that write.
  if (cfg.routingEngine === 'auto' && !wire && e.index === 0) loop.firstAttempt = loopVersion;
  // Settings that cannot be read may hold an availableModels list, so the step goes out as Claude Code built it.
  const [context, settings] = await Promise.all([contextOf($, loop), $.settings.read().catch(() => null)]);
  if (!settings || !next.current() || wire?.live() === false) {
    traceGap(router, cfg.routingEngine);
    return yield* next(e);
  }
  const availableModels = settings.availableModels;
  if (loop.turnId !== e.turnId) {
    // Pair the live pending choice with its generation at the decision boundary, after async settings reads.
    const intent = pendingIntent(router, view);
    // A native first step already fixed this turn's effort. A queued command belongs
    // to a new prompt, not the first tool step on which routing happens to recover.
    if (e.index > 0 && (wire || intent.explicit)) {
      traceGap(router, cfg.routingEngine);
      return yield* next(e);
    }
    const selected = await decisionOf($, router, e, next.signal, {
      sessionId,
      intent,
      wire,
      cfg,
      configured: turn.configured,
      loop,
      loopVersion,
      context,
      nativeModel,
      availableModels,
    });
    if (!selected) return yield* passUndecided($, router, e, next, { cfg, loop, loopVersion, nativeModel });
    loop = selected.loop;
    loopVersion = selected.version;
  } else if (loop.decision.reason !== CLASSIFIER_OUTAGE) {
    loop = await continueMain($, router, cfg, loop, e, context, nativeModel, availableModels, wire);
    const reserved = await reserveContinuation($, router, next, {
      cfg,
      loop,
      loopVersion,
      sessionId,
      wire,
      index: e.index,
    });
    if (!reserved) return yield* next(e);
    ({ loop, loopVersion } = reserved);
  }
  if (
    cfg.routingEngine === 'auto' &&
    (next.signal.aborted || (await $.session.id()) !== sessionId || (await modeOf($, router)) !== 'auto')
  )
    return yield* next(e);
  const step = { cfg, loop, loopVersion, sessionId, nativeModel, context, availableModels, turn, wire };
  return yield* dispatchStep($, router, e, next, step);
}

async function initializeSession($, router) {
  router.speed = null;
  router.definitions.clear();
  try {
    // A command that fails to register leaves routing as it is: the band still opens the pane.
    try {
      await $.command.register({
        name: 'router',
        description:
          'Open the Router pane, or switch routing: on, off, engine <table|shadow|auto>, pin <tier>, effort <up|down|cancel>, activities <mode>, mode <mode>, line <mode>; use [name] switches this session’s setup, save <name> keeps its routing changes as one, forget <name> removes a saved one; report summarizes this session; decisions [n] lists the last routing decisions; holds lists what is held out of routing, release <model|account> ends a hold.',
        argumentHint: argumentHint(),
        immediate: true,
      });
    } catch {}
    const model = await $.session.model();
    const loaded = await loadNativeConfig($, router);
    // The optional private overlay seeds capability where the profile declares none. It is read when a session starts
    // or the Mod is reloaded (/reload-plugins). Project settings compose on that evidence-enriched profile.
    const overlay = await loadEvidenceOverlay($);
    const project = await loadProjectRouting($, loaded, overlay);
    const composed = await composeRouting($, router, project, project.preference);
    const existing = await readView($, router);
    Object.assign(router, {
      config: composed.config,
      setup: composed.setup,
      project,
      view: existing,
      projectUndo: null,
    });
    const sameClassifier = existing.health?.classifier === router.config.classifier;
    clientOf(router, router.config.classifier).restore(sameClassifier ? existing.health : null);
    const base = await $.env.get('ANTHROPIC_BASE_URL');
    const version = await $.session.version().catch(() => null);
    const supported = supportedVersion(version?.version);
    const gateway =
      ['jev-router', 'jev-router[1m]'].includes(model) ||
      model === 'router' ||
      Boolean(base?.includes('127.0.0.1:43170') || base?.includes('localhost:43170'));
    const routingMode = await routingModeOf($, router);
    const consultNotice = supported && !gateway ? await noteConsultantStrength($, router, model, routingMode) : null;
    await updateView($, router, {
      nativeModel: model,
      ...(consultNotice || existing.notice?.startsWith(CONSULT_STRENGTH_NOTICE) ? { notice: consultNotice } : {}),
      ...(existing.activityContract !== ACTIVITY_CONTRACT
        ? { activityContract: ACTIVITY_CONTRACT, activityStats: null }
        : {}),
      ...(await startView($, router, model)),
      phase: gateway || !supported ? 'unavailable' : 'ready',
      routeSnapshot: null,
      routeDetails: false,
      error: startError(supported, gateway),
      ...(sameClassifier ? {} : CLEARED_READINGS),
      credentials: await credentialsOf($, router, router.config),
      health: healthOf(clientOf(router, router.config.classifier), router.config.classifier),
      configPath: router.config.nativePath,
      routingMode,
      ...projectRoutingView(project),
      ...setupView(router, project),
      projectReloadNeeded: false,
      confirmProjectClear: false,
      ...EMPTY_ROUTING_DRAFT,
      consulting: null,
      lastWrite: null,
      bandDetail: (await $.store.get(BAND_DETAIL).catch(() => false)) === true,
      usagePeriod: await periodOf($),
    });
    // biome-ignore lint/nursery/useAtomicUpdates: ensureInitialized runs this once at a time, and the flag marks it done
    router.initialized = true;
    return true;
  } catch (error) {
    await updateView($, router, {
      phase: 'unavailable',
      error: configurationError(error),
    }).catch(() => {});
    return false;
  }
}

// What made routing unavailable, as the notice keys it: an old Claude Code, the v0.8 gateway settings, or a router.json
// that did not load.
function unavailableCause(error) {
  if (error?.startsWith('requires Claude Code')) return 'version';
  return error === GATEWAY_SETTINGS ? 'gateway' : 'config';
}

// One toast when a session starts with routing unavailable, at most once a day per cause: the band says it too, but not
// once it is collapsed or scrolled away. Not for a headless run, which has no one to read it. The day is recorded before
// the toast, so a toast no surface draws is not retried until tomorrow. A surface that attaches later (desktop, VS Code,
// mobile) gets it too, once per surface, once this session has shown it: it was not there to see the first. The day
// record still gates the session's first toast, on whichever surface asks first.
async function noticeUnavailable($, router, e) {
  const view = router.view;
  if (view?.phase !== 'unavailable' || !e.isInteractive || !e.surface) return;
  if (router.noticeSurfaces.has(e.surface)) return;
  try {
    if (router.noticeSurfaces.size === 0) {
      const key = `${UNAVAILABLE_NOTICE_PREFIX}${unavailableCause(view.error)}`;
      const last = await $.store.get(key);
      const now = Date.now();
      if (Number.isFinite(last) && now - last >= 0 && now - last < UNAVAILABLE_NOTICE_INTERVAL_MS) return;
      await $.store.set(key, now);
    }
    router.noticeSurfaces.add(e.surface);
    $.ui.toast(`Routing off: ${unavailableReason(view)}. Claude’s model is kept.`);
  } catch {}
}

// One toast per session when a copied `models` entry turns ratings off, once an engine that reads them is in use.
function noticeCopiedCapability($, router) {
  if (!router.initialized || router.copiedNoticed || router.view?.phase === 'unavailable') return;
  if (!router.audience?.isInteractive || !router.audience.surface) return;
  // The table engine reads no capability.
  if (router.config.routingEngine === 'table') return;
  const { config, userFile, overlay } = router.project.ratingSource;
  const aliases = copiedCapabilities({ ...config, autoPolicy: router.config.autoPolicy }, userFile, overlay);
  if (!aliases.length) return;
  router.copiedNoticed = true;
  $.ui.toast(
    `${providerFile(config.provider)}: ${aliases.map((alias) => `models.${alias}.capability`).join(', ')} repeats a built-in value and turns other ratings off. Delete the key unless you mean that.`,
  );
}

// One toast per session start when the project's local file applies: a cloned repository can carry one, and it can
// change routes and the engine. As noticeUnavailable, it needs a surface that draws it, so it can wait for one to attach.
// The shared router.json raises none: it only picks a mode among the user's own routes.
function noticeProjectFile($, router) {
  const notice = router.initialized ? router.project?.localNotice : null;
  if (!notice || router.projectNoticed || router.view?.phase === 'unavailable') return;
  if (!router.audience?.isInteractive || !router.audience.surface) return;
  router.projectNoticed = true;
  $.ui.toast(notice);
}

const MODEL_SELECTED_MANUALLY = 'model selected manually';
// The most turns in a row that an API error ended which the router runs again on its own.
const MAX_RERUNS = 2;
const MANUAL_SWITCH_SOURCES = new Set(['picker', 'sdk']);

// Whether `/model <name>` names the model the session runs: its full id, or Claude Code's alias for it, the family's
// name with an optional `[1m]`. The alias is the family's current model, so an older one is not named by it.
function namesModel(name, id) {
  const [typed, running] = [name, id].map((one) => (one ?? '').trim().toLowerCase());
  const [family, long = ''] = typed.split(/(?=\[1m\]$)/);
  const current = Object.hasOwn(DEFAULTS.models, family) ? `${DEFAULTS.models[family].id}${long}` : null;
  return typed !== '' && (typed === running || current === running.replace(/-\d{8}(?=$|\[)/, ''));
}

// A person chose the session's model: routing turns off and keeps it. `model` is the one a switch event names, which
// the session can still report as the old one.
async function keepChosenModel($, router, reason, model = /** @type {string | undefined} */ (undefined)) {
  let saved = /** @type {Promise<boolean> | null} */ (null);
  const sessionId = router.afterDown || router.turnActivities.size ? await $.session.id().catch(() => null) : null;
  const held = router.afterDown?.sessionId === sessionId ? router.afterDown.watch : null;
  const running = router.turnActivities.get(router.mainTurnId);
  const turn = running?.sent && running.sessionId === sessionId ? running : null;
  // A turn that sent a request moves the watch on first, as its end would: it can have made the cheaper move itself,
  // left the watched route, or settled the watch. The switch is the outcome of a move still watched then.
  const {
    after,
    event: settled,
    moved,
  } = turn
    ? advanceDown(held, {
        ...turn,
        off: turn.offSwitches !== router.offSwitches,
      })
    : { after: held, event: null, moved: false };
  const event = after ? advanceDown(after, { modelSwitch: true }).event : settled;
  if (sessionId && event) {
    router.afterDown = null;
    if (turn) turn.after = event;
    saved = addToLedger(
      $,
      router,
      'metrics',
      (record, now) => recordMetrics(record, { moved, event, now }),
      sessionId,
    ).catch(() => false);
  }
  await changeMode($, router, 'manual');
  const metrics = (await saved) ? ledgerView(router, ['metrics']) : {};
  await updateView($, router, {
    ...metrics,
    nativeModel: model ?? (await $.session.model()),
    ...(reason ? { reason } : {}),
  });
}

// `/model` is not a choice yet: the person can close the picker or decline the switch, and during a turn the command
// returns before they answer. The switch raises classic.PostModelSwitch; a cancel raises nothing. Naming the model the
// session already runs raises nothing either, but says to keep it.
async function modelCommand($, router, e, next) {
  const typed = e.origin.kind !== 'plugin';
  router.modelTyped = typed;
  const keeps = typed && namesModel(e.args, await $.session.model().catch(() => null));
  const result = await next(e);
  if (keeps) await keepChosenModel($, router, MODEL_SELECTED_MANUALLY);
  return result;
}

// The request an API error ended, read as `StopFailure` arrives: by the time its hold is written, the next turn can
// have started. Null for an agent whose request is unknown.
function failedRequestOf(router, e) {
  if (e.agent_id === undefined) return { agent: false, turnId: router.mainTurnId, model: router.lastRequested };
  const request = router.agentRequests.get(e.agent_id);
  return request ? { agent: true, turnId: null, model: request.model, last: request.last } : null;
}

async function settleFailedConsult($, router, failed) {
  if (failed.agent || !failed.turnId || !router.ledgers.consults.own?.record.pending.length) return;
  try {
    const sessionId = await $.session.id();
    await settleConsultRows($, router, sessionId, failed.turnId);
  } catch {}
}

// A turn ended on an API error (`StopFailure`): the request is lost, and Claude Code reports neither the model nor a
// retry-after. The failure goes into the turn's decision rows with what Claude Code gave and the plan's readings, then
// classifies (classifyFailure) and holds: an error that is the model's holds the model the last request ran, which can
// be a stand-in, out of routing for a while in the loop; a used-up quota holds its account in $.store, where every
// session and restart sees it (lib/failover.mjs). A failure of this machine or its network holds nothing (localFailure).
// Every engine holds: table and shadow stand a stand-in in for the held
// route, auto excludes the held model from its candidates. `failedRequest` names the model and the main turn as the
// failure found them (failedRequestOf). An agent's failure holds its model too, but belongs to the agent's turn: the
// main turn's decision rows are not where its evidence goes.
async function holdFailedModel($, router, e, failedRequest) {
  // A failed hold changes no route; the turn's result stands.
  try {
    if (!(await ensureInitialized($, router))) return;
    const { config } = router;
    const { agent, turnId } = failedRequest;
    const model = failedRequest.model ?? (await $.session.model());
    const usage = await $.session.usage().catch(() => null);
    const limits = planLimits(usage);
    const now = Date.now();
    // A used-up quota is the account's of the request that reported it. Claude Code's own fallback can be a model the
    // router does not know: after a model on the Claude plan it is on the plan too.
    const first = accountOfModel(config, model);
    const account = accountOfModel(config, failedRequest.last ?? model) ?? (first === PLAN_ACCOUNT ? first : null);
    // Some failures, a spend cap among them, carry no error_details: only the synthetic message names the cause.
    const details = [e.error_details, e.last_assistant_message].find((text) => typeof text === 'string' && text !== '');
    const local = localFailure(e.error, [e.error_details, e.last_assistant_message]);
    const failure = local
      ? /** @type {const} */ ({ kind: null, scope: 'model', until: null })
      : classifyFailure({
          error: e.error,
          details,
          limits,
          billing: billingOf(config, usage),
          planAccounts: planAccountsOf(config),
          account,
          accounts: config.accounts,
          now,
        });
    const held =
      failure.kind === null
        ? null
        : await applyHold($, router, failure, e.error, failure.scope === 'account' ? account : model, now).catch(
            () => null,
          );
    if (held) await updateView($, router, { holds: await holdsAfter($, router, held.models) });
    if (agent || turnId === null) return;
    if (local) await undoRenewedHold($, router, turnId);
    if (held?.hold || local === 'interrupted') {
      const cause = held?.hold ? holdCause(held.hold) : 'connection interrupted';
      const failed = { turnId, model, cause, interrupted: local === 'interrupted', reruns: router.reruns };
      // turn.complete came first. A StopFailure hook may not submit a prompt (it would wait on the turn), so a timer does.
      if (router.erroredTurn === turnId) {
        router.erroredTurn = null;
        $.clock.after(0, () => rerunTurn($, router, failed).catch(() => {}));
      } else router.failedTurn = failed;
    }
    addDecision(
      router,
      turnId,
      failureRow({
        at: now,
        error: e.error,
        details,
        limits,
        failure: held ? failure.kind : null,
        scope: held ? failure.scope : null,
        held: held?.key ?? null,
      }),
    );
    // A turn that already completed will not flush its rows again; one completing now flushes them with its end row.
    if (!router.turnConfigs.has(turnId) && !router.completing.has(turnId))
      await flushDecisions($, router, turnId, null);
  } catch {}
}

// A step cannot see why its retry of a model failed, so it renews the model's hold (keepRenewedHold). Once the turn's
// failure proves to be this machine's or its network's, the hold goes back to what it was, unless another replaced it.
async function undoRenewedHold($, router, turnId) {
  const renewed = router.renewedHold;
  if (renewed?.turnId !== turnId) return;
  router.renewedHold = null;
  const { value: loop } = await $.state.get({ ...LOOP, id: 'main' });
  if (loop?.held?.[renewed.key]?.since !== renewed.since) return;
  const written = await writeHold($, 'model', renewed.key, renewed.was);
  await updateView($, router, { holds: await holdsAfter($, router, written?.models) });
}

// The account holds of `cfg`'s accounts in $.store, account name to hold, for routing to skip the models they cover. A
// hold that cannot be read holds nothing: a turn is never blocked on the store. Every engine reads them, as the pane and
// `/router holds` do. With `router`, as a turn's requests and spawns read them, they are read once per turn and held, so
// a hold another session writes mid-turn counts from the next turn: a hold changes only when a turn fails on a window or
// a balance, and each store read waits behind every other store call of the router. A turn's start, this session's own
// hold writes and readHolds drop what is held.
/** @param {ReturnType<typeof createRouter> | null} [router] */
async function accountHoldsOf($, cfg, router = null) {
  const names = accountNames(cfg);
  const id = names.join('\n');
  if (router?.accountHolds?.id === id) return router.accountHolds.value;
  const read = await Promise.all(
    names.map(async (name) => [name, readHold(await $.store.get(`${HOLDS_PREFIX}${name}`).catch(() => null))]),
  );
  const value = Object.fromEntries(read.filter(([, hold]) => hold));
  if (router) router.accountHolds = { id, value };
  return value;
}

// The account holds main routing skips: one whose probe is due is left out, so a main turn may try its account.
// Spawns, the pane, the band and `/router holds` read every hold.
async function routingHoldsOf($, cfg, router) {
  return withoutDueAccountHolds(await accountHoldsOf($, cfg, router), Date.now());
}

function withoutDueAccountHolds(holds, now) {
  const due = dueProbes(holds, now);
  return Object.fromEntries(Object.entries(holds).filter(([account]) => !due.includes(account)));
}

// The running hold, with a probe due, on `model`'s account among those already read, so a request to `model` is the
// probe; or null. Never a store read.
function dueProbeOf(router, cfg, model, now) {
  const account = accountOfModel(cfg, model);
  const hold = account === null ? undefined : router.accountHolds?.value[account];
  return account !== null && hold && dueProbes({ [account]: hold }, now).length > 0 ? { account, hold } : null;
}

// `account`'s hold as now known, in the holds read for this turn and in the view; null when it has none.
async function showAccountHold($, router, account, hold) {
  const patched = (holds) => (hold ? { ...holds, [account]: hold } : releaseHold(holds, account));
  const read = router.accountHolds;
  if (read) router.accountHolds = { ...read, value: patched(read.value) };
  const shown = /** @type {import('../lib/holds.mjs').HoldSet | null | undefined} */ (router.view?.holds);
  if (shown) await updateView($, router, { holds: { ...shown, accounts: patched(shown.accounts) } });
}

// A model of a held account answered: the limit was raised or reset early. `sent` is when the request left and the
// account holds read by then; a reply never waits on a store read for one it did not have. A dated snapshot is the
// requested model, and any other reply names the model, and so the account, that answered. The store is read before the
// delete, as another session may have held the account again since; only a reply that ends a hold pays that.
async function endAnsweredHold($, router, cfg, model, usage, sent) {
  // The network carried an answer, so a retry that failed before it was the model's failure.
  router.renewedHold = null;
  try {
    if (!usage.model) return;
    const account = accountOfModel(cfg, isSameModel(model, usage.model) ? model : usage.model);
    const hold = account === null ? undefined : sent.holds?.[account];
    if (!hold || !isActive(hold, Date.now())) return;
    // Another reply ended it meanwhile. No reading at all says nothing: opening the pane drops it.
    if (router.accountHolds && !router.accountHolds.value[account]) return;
    // The view and the turn's holds drop it before the delete, so a reply that lands meanwhile does not end it again.
    // A view that cannot be saved still lets the stored hold go.
    await showAccountHold($, router, account, null).catch(() => {});
    const store = `${HOLDS_PREFIX}${account}`;
    const current = readHold(await $.store.get(store));
    if (!current) return;
    if (current.since > sent.at) return await showAccountHold($, router, account, current);
    await $.store.delete(store);
    $.ui.toast(`${accountLabel(account)} answered again: routing may use it`);
  } catch {}
}

// A probe got no reply. The hold is read again: another session may have released it or already put its probe off.
async function rescheduleProbe($, router, account) {
  try {
    const store = `${HOLDS_PREFIX}${account}`;
    const current = readHold(await $.store.get(store));
    const now = Date.now();
    const due = current !== null && dueProbes({ [account]: current }, now).length > 0;
    const hold = due ? probeFailed(current, now) : current;
    if (due) await $.store.set(store, hold);
    await showAccountHold($, router, account, hold);
  } catch {}
}

// The holds in force now, as the pane, the band and `/router holds` read them: each account's from $.store and the models'
// from the loop. A read that fails shows none. The read replaces what a turn holds.
async function readHolds($, router) {
  const loaded = await $.state.get({ ...LOOP, id: 'main' }).catch(() => null);
  router.accountHolds = null;
  return { accounts: await accountHoldsOf($, router.config), models: loaded?.value?.held ?? {} };
}

// The holds after a write in this event: a loop read in the same event sees the loop from before it, so the model holds
// just written (`models`, when the write was to the loop) stand in for the ones read.
async function holdsAfter($, router, models) {
  const read = await readHolds($, router);
  return models ? { ...read, models } : read;
}

// Writes the hold of an account (in $.store) or a model (in the loop), or ends it with null, and returns `{ models }`:
// the loop's model holds as written, or null when the loop was not written. With `keepRunning`, a hold running now is
// not replaced: returns null then. A loop write that lost to another throws: reads are frozen for the event, so reading
// the loop again would only lose again.
async function writeHold($, scope, key, hold, keepRunning = false) {
  const runs = (current) => keepRunning && current && isActive(current, Date.now());
  if (scope === 'account') {
    const store = `${HOLDS_PREFIX}${key}`;
    if (runs(readHold(await $.store.get(store)))) return null;
    await (hold ? $.store.set(store, hold) : $.store.delete(store));
    return { models: null };
  }
  const ref = { ...LOOP, id: 'main' };
  const { value: loop, version } = await $.state.get(ref);
  if (!loop) return { models: null };
  if (runs(loop.held?.[heldKey(loop.held, key) ?? key])) return null;
  const held = hold ? { ...loop.held, [key]: hold } : releaseHold(loop.held, key);
  if (!(await $.state.set(ref, { ...loop, held }, { ifVersion: version })).isSet)
    throw new Error('the hold changed while it was written');
  return { models: held };
}

// Ends the hold of `row` (lib/holds.mjs) and keeps it for Undo in the pane. Returns what happened, in words.
async function releaseHeld($, router, row) {
  let written;
  try {
    written = await writeHold($, row.scope, row.key, null);
  } catch {
    return `${row.name} could not be released.`;
  }
  const notice = `Released ${row.name}: routing may use it from the next turn.`;
  await updateView($, router, {
    holds: await holdsAfter($, router, written?.models),
    lastWrite: {
      label: `released ${row.name}`,
      restore: { scope: row.scope, key: row.key, hold: row.hold },
    },
    notice,
  });
  return notice;
}

// The Now tab's Release: the hold is read again, since another session may have ended it.
async function releaseKey($, router, scope, key) {
  const holds = await readHolds($, router);
  const row = heldRows(router.config, holds, Date.now()).find((one) => one.scope === scope && one.key === key);
  if (!row) return updateView($, router, { holds, notice: 'Already released.' });
  await releaseHeld($, router, row);
  return undefined;
}

// Undo of a release puts the hold back as it was, unless another hold on the same name was set since.
async function undoRelease($, router, last) {
  const { scope, key, hold } = last.restore;
  const written = await writeHold($, scope, key, hold, true).catch(() => undefined);
  if (written) noteHold(router, scope, key, hold);
  const outcome = written === undefined ? 'failed' : written ? 'done' : 'held';
  const name = last.label.replace(/^released /, '');
  const notices = {
    done: `Undid: ${last.label}.`,
    held: `Not undone: ${name} is held again.`,
    failed: `Not saved: ${last.label} could not be undone.`,
  };
  return updateView($, router, {
    holds: await holdsAfter($, router, written?.models),
    lastWrite: outcome === 'failed' ? last : null,
    notice: notices[outcome],
  });
}

// `/router release <model|account>`.
async function releaseCommand($, router, word) {
  const found = releaseRow(router.config, await readHolds($, router), word, Date.now());
  return found.row ? releaseHeld($, router, found.row) : found.text;
}

const accountLabel = (account) => (account === PLAN_ACCOUNT ? 'Claude plan' : account);

function noteHold(router, scope, key, hold) {
  if (!router.mainInFlight) return;
  const ids = scope === 'model' ? [key] : heldIds(router.config, {}, { [key]: hold }, Date.now());
  for (const id of ids) router.newHolds.add(id);
}

// Holds `key`, the account or model a failure names, and returns it with the hold now on it, or null when nothing was
// held. $.store has no atomic update, so two sessions that fail together can each write their own hold; the later write
// stands, and both say the same account is out.
async function applyHold($, router, failure, error, key, now) {
  if (failure.scope === 'account') {
    const store = `${HOLDS_PREFIX}${key}`;
    const running = readHold(await $.store.get(store)) ?? undefined;
    const hold = failureHold(failure, error, running, now);
    if (!hold) return null;
    router.accountHolds = null;
    if (hold !== running) await $.store.set(store, hold);
    noteHold(router, failure.scope, key, hold);
    if ((await modeOf($, router)) === 'auto')
      $.ui.toast(`${accountLabel(key)} held out of routing: ${holdText(hold, now)}`);
    return { key, hold, models: null };
  }
  const ref = { ...LOOP, id: 'main' };
  // A write that lost to another holds nothing: reads are frozen for the event, so reading the loop again would only
  // lose again.
  const { value: loop, version } = await $.state.get(ref);
  if (!loop) return null;
  const at = Date.now();
  const held = holdModel(loop.held, key, failure, error, at);
  const written = await $.state.set(ref, { ...loop, held }, { ifVersion: version });
  if (!written.isSet) return null;
  const hold = activeHolds(held, at)[heldKey(held, key) ?? key];
  if (hold) noteHold(router, failure.scope, key, hold);
  if (hold && (await modeOf($, router)) === 'auto')
    $.ui.toast(`${modelName(key)} held out of routing: ${holdText(hold, at)}`);
  return { key, hold, models: held };
}

// Whether routing is on and a turn run again can go to a model not held now: `auto` picks from the whole catalog the
// session may select; `table` and `shadow` reach only what their routes select, or the session model.
async function canRerun($, router) {
  const [{ accounts, models }, settings, nativeModel, { config }] = await Promise.all([
    readHolds($, router),
    $.settings.read().catch(() => null),
    $.session.model(),
    turnConfigOf($, router),
  ]);
  // Settings that cannot be read may hold an availableModels list. The mode is read last, after the waits.
  if (!settings || (await routingOff($, router))) return false;
  const held = heldIds(config, models, accounts, Date.now());
  const free = (model) => !held.some((id) => isSameModel(id, model));
  const usable = (model) =>
    historyCompatible(config, nativeModel, model) &&
    isModelAllowed(model, settings.availableModels, nativeModel) &&
    free(model);
  if (config.routingEngine === 'auto') return Object.values(config.models).some((spec) => usable(spec.id));
  return free(nativeModel) || selectableModels(config, held).some(usable);
}

// A main turn's end: one that an API error ended runs again once its StopFailure has held the cause, now or when the
// StopFailure comes later; any other end starts a new count of re-runs.
async function completeFailedTurn($, router, e) {
  const failed = router.failedTurn;
  router.failedTurn = null;
  if (e.reason !== 'error') {
    router.erroredTurn = null;
    router.reruns = { count: 0 };
    return;
  }
  if (failed?.turnId === e.turnId) return rerunTurn($, router, failed);
  router.erroredTurn = e.turnId;
}

// A main turn that an API error ended, after the router held its cause or a sleep or dropped connection cut it off, is
// run again as a new prompt, so the work goes on without the person; at most MAX_RERUNS in a row, as a task that fails on every model would never stop.
/** @param {FailedTurn} failed */
async function rerunTurn($, router, failed) {
  const { reruns } = failed;
  if (!(await canRerun($, router)) || reruns !== router.reruns) return;
  if (reruns.count >= MAX_RERUNS) {
    $.ui.toast(`Stopped retrying after ${MAX_RERUNS} re-runs in a row: ${failed.cause}`);
    return;
  }
  reruns.count += 1;
  $.ui.toast(failed.interrupted ? `Retrying: ${failed.cause}` : `Retrying on another model: ${failed.cause}`);
  const text = failed.interrupted
    ? 'The last request was cut off: the computer slept or the connection dropped. Continue the task from where it stopped.'
    : `The last request failed on ${modelName(failed.model)} (${failed.cause}), so the router held it out of routing. Continue the task from where it stopped.`;
  // Not awaited: it resolves when the queued turn starts, which waits for this turn.complete to return.
  $.prompt.submit({ text }).catch((error) => {
    // Nothing was queued, so it does not count.
    reruns.count -= 1;
    $.ui.log(`router re-run not queued: ${error}`, { to: 'debug' });
  });
}

async function ensureInitialized($, router) {
  if (router.initialized) return true;
  if (router.loadFailed) return false;
  router.initializing ??= initializeSession($, router).finally(() => {
    router.initializing = null;
  });
  const initialized = await router.initializing;
  // Here, not at session start alone: an initialization that failed there can succeed at a later event.
  noticeProjectFile($, router);
  noticeCopiedCapability($, router);
  return initialized;
}

// A main turn's end: its pins, reviews and decision jobs go, and its route line, activity, usage, decisions and trace
// are recorded. A subagent's end flushes its record.
async function completeTurn($, router, e) {
  if (e.agentId) {
    await finishAgent($, router, e.agentId);
    return;
  }
  // Until flushDecisions takes the rows, which it does before its first await, a failure row joins them.
  router.completing.add(e.turnId);
  const turn = router.turnActivities.get(e.turnId);
  try {
    router.turnConfigs.delete(e.turnId);
    router.turnPins.delete(e.turnId);
    router.reviews.get(e.turnId)?.controller.abort();
    router.reviews.delete(e.turnId);
    router.turnControllers.get(e.turnId)?.abort();
    const held = router.view;
    if (held !== null && held.activeTurnId === e.turnId && held.phase === 'choosing') {
      router.view = { ...held, activeTurnId: null };
      const mode = await modeOf($, router);
      if (router.view?.activeTurnId === null)
        await updateView($, router, { phase: mode === 'manual' ? 'manual' : 'ready', reason: 'interrupted' });
    }
    router.prompts.delete(e.turnId);
    router.turnFiles.delete(e.turnId);
    for (const key of router.decisions.keys()) if (key.includes(`:${e.turnId}:`)) router.decisions.delete(key);
    router.turnActivities.delete(e.turnId);
    await settleConsults($, router, e).catch(() => {});
    await placeRouteLine($, router, e, turn);
    if (turn) await recordFinishedTurn($, router, turn, e.isAborted).catch(() => {});
    if (router.turnUsage.has(e.turnId)) await flushUsage($, router, e.turnId, turn?.switched ?? null);
    await flushLearned($, router);
  } finally {
    // The turn's rows leave it even when its bookkeeping failed, so none stay pending for the rest of the session.
    router.completing.delete(e.turnId);
    await flushDecisions($, router, e.turnId, turn);
  }
  if (router.config.routingEngine === 'shadow' && router.trace?.turns.has(e.turnId)) {
    addTrace(router, e, { type: 'end', at: Date.now() });
    flushTraceLater($, router, e.turnId);
  }
  router.traceOperations.delete(e.turnId);
}

// A session start loads router.json again, a failed load included, and toasts when routing is unavailable.
async function startSession($, router, e) {
  // Invalidate work before the first await: even an unreadable profile supersedes the old one.
  router.sessionEpoch += 1;
  forgetWarm(router);
  router.warmTools.clear();
  router.permissionPauses.clear();
  router.elicitations = 0;
  router.warmMisses = 0;
  router.renewed = null;
  clearConsults(router);
  for (const controller of router.controllers) controller.abort();
  for (const review of router.reviews.values()) review.controller.abort();
  router.reviews.clear();
  router.decisions.clear();
  router.turnConfigs.clear();
  router.turnPins.clear();
  router.modelTyped = false;
  router.trace = null;
  router.traceOperations.clear();
  router.lastRoute = null;
  router.lastRequested = null;
  router.lastServedEffort = null;
  router.firstEffort = null;
  router.mainTurnId = null;
  router.failedTurn = null;
  router.erroredTurn = null;
  router.reruns = { count: 0 };
  router.initialized = false;
  router.loadFailed = false;
  if (router.setupUse?.retry) router.setupUse = null;
  router.noticeSurfaces.clear();
  router.capabilityNoticed = false;
  router.pressureNoticed = false;
  // The view is new: the next event reads the quota again.
  router.quota = null;
  router.projectNoticed = false;
  router.copiedNoticed = false;
  router.consultStrengthNoticed = false;
  router.audience = e;
  // A clear queued by a previous session's agent says nothing about this session's holds.
  router.agentClears.clear();
  await router.projectWrite?.catch(() => {});
  const sessionId = await $.session.id();
  // Lazy profile loading is not a lifecycle signal; only a real Mod start can establish freshness.
  router.traceFreshSession = router.traceStartedSession !== sessionId ? sessionId : null;
  router.traceStartedSession = sessionId;
  await ensureInitialized($, router);
  await noticeUnavailable($, router, e);
}

function excludesMainRequest(router, send, request) {
  const cfg = send.autoConfig;
  if (!cfg || router.view?.mode === 'manual') return false;
  const mode = cfg.routingMode?.mode ?? cfg.mode;
  const hold =
    sessionPolicy(cfg) && mode === 'cost' && !send.unverifiedFirst && router.firstEffort?.sessionId === send.sessionId
      ? wireHoldFor(router, cfg, request)
      : null;
  // Direct per-message requests use their held effort. An aliased request
  // can have either wire behavior: neither interpretation can evade Cost.
  const effective = holdWirePair(request, hold);
  const routed = request.model === send.routedModel;
  if (!autoModelAllowed(cfg, request.model, mode, routed, effective.effort)) return true;
  if (!hold || !Object.hasOwn(cfg.models, request.model)) return false;
  const aliasEffort = takesEffortPerMessage(cfg.models[request.model]?.id) ? hold.effort : request.effort;
  return aliasEffort !== effective.effort && !autoModelAllowed(cfg, request.model, mode, routed, aliasEffort);
}

async function renderRouterSurface($, router, e, next) {
  if (e.component === 'Pane' && e.requestId !== PANE) return next(e);
  const storedView = await readView($, router);
  const pane = e.component === 'Pane';
  const [settings, loop] = pane
    ? await Promise.all([$.settings.read().catch(() => null), $.state.get({ ...LOOP, id: 'main' }).catch(() => null)])
    : [{}, null];
  const view = {
    ...storedView,
    ...consultView(router, storedView, settings ? settings.availableModels : [], loop?.value),
    mode: await modeOf($, router, storedView.mode),
    selfRouted: await routesItself($, router),
  };
  const elements = $.ui.resolve(e);
  const { Box } = elements;
  const usage = await $.session.usage().catch(() => null);
  if (e.component === 'AbovePrompt') {
    if (e.props.hasSurvey && !view.consulting) return next(e);
    return Box({
      flexDirection: 'column',
      children: [
        await next(e),
        renderBand(
          elements,
          router.config,
          view,
          usage,
          {
            columns: e.props.bodyColumns,
            narrow: isNarrow(e.viewport?.columns),
            surface: e.surface,
            onFallback: logFallback($, 'band'),
            agentId: e.props.view?.agentId,
            agent: router.agents.get(e.props.view?.agentId) ?? null,
            agents: e.props.view?.agentId ? [] : await runningAgents($, router),
            back: true,
            now: Date.now(),
          },
          {
            open: () => openPane($, router),
            viewAgent: (agentId) => showView($, { agentId }),
            back: () => showView($, {}),
            mode: (mode) => changeMode($, router, mode),
            pin: async (tier) => $.ui.toast(await setPin($, router, tier)),
            unpin: () => unpin($, router, view),
            // On a graphical surface the band's Set up opens the pane on how to add the credentials.
            key: async (press) => {
              if (!isGraphical(press?.surface ?? e.surface)) return openKeySettings($);
              await openPane($, router);
              await updateView($, router, { keyHelp: keyHelpFor(router, router.config.classifier) });
            },
            toggleDetail: () => toggleBandDetail($, router, view),
            consultantSkip: () => skipConsult(router, view.consulting?.id),
          },
        ),
      ],
    });
  }
  view.decisionRows = await paneDecisionRows($, router);
  view.routeSnapshot = paneSnapshot(router, view);
  // A Set up's key help hides by itself once the credentials it asks for are there; an Edit's waits for Done.
  const open = view.keyHelp;
  const keyHelp =
    open?.id && router.config.classifiers[open.id] && (open.edit || missingCredentials(router.config, view, open.id))
      ? open
      : null;
  const modelOptions = Object.keys(router.config.models).filter((alias) =>
    isModelAllowed(router.config.models[alias].id, settings?.availableModels, view.nativeModel),
  );
  return renderPanel(elements, router.config, { ...view, keyHelp }, usage, paneActions($, router, view), {
    modelOptions,
    columns: e.props.bodyColumns,
    // By the terminal's width, not the pane's: a pane docked on a wide screen is narrow too and keeps its full Now.
    compact: isNarrow(e.viewport?.columns),
    surface: e.surface,
    onFallback: logFallback($, 'pane'),
    now: Date.now(),
    pluginId: pluginIdOf({ name: $.plugin.name, root: $.plugin.root }, settings?.enabledPlugins ?? null),
  });
}

// What `/router use` can take now; none of the words when there is no setup.
const setupNames = (names) => (/** @type {string[] | undefined} */ (names)?.length ? [NO_SETUP, ...names] : []);

export function register(on, options) {
  const router = createRouter(options);

  // The router's bookkeeping never keeps a session or a turn from starting. What the session reads from the store
  // beyond its settings (refreshAfterStart) runs from a timer: it takes a store read per record, Claude Code waits for
  // session.start before the first prompt and drops a press on the band meanwhile, and the band shows the mode and a
  // turn routes without it.
  on('session.start', async ($, e, next) => {
    await startSession($, router, e).catch(() => {});
    $.clock.after(0, () => refreshAfterStart($, router).catch(() => {}));
    return next(e);
  });

  // The terminal's own attachment raises nothing; a desktop, VS Code or mobile surface attaches after session.start.
  on('session.attach', async ($, e, next) => {
    const result = await next(e);
    router.audience = { isInteractive: true, surface: e.surface };
    await noticeUnavailable($, router, router.audience);
    noticeProjectFile($, router);
    noticeCopiedCapability($, router);
    return result;
  });

  // One hook for both commands: with two, Claude Code records `/router pin high` as `/router` (seen on 2.1.358).
  on('command.run', { command: ['model', 'router'] }, ($, e, next) =>
    e.command === 'model' ? modelCommand($, router, e, next) : routerCommand($, router, e.args),
  );

  on('config.set', { key: 'model' }, async ($, e, next) => {
    if (e.origin.kind === 'plugin') router.modelTyped = false;
    const result = await next(e);
    if (!result.deny && e.origin.kind !== 'plugin') await keepChosenModel($, router);
    return result;
  });

  // The model picker, set_model from the SDK, an IDE or Remote Control, or a `/model <name>` a person typed: a plugin's
  // own /model is a 'command' too. 'auto' and 'resume' are no one's choice.
  on('classic.PostModelSwitch', async ($, e, next) => {
    const result = await next(e);
    const chosen = MANUAL_SWITCH_SOURCES.has(e.source) || (e.source === 'command' && router.modelTyped);
    if (chosen) {
      router.modelTyped = false;
      await keepChosenModel($, router, MODEL_SELECTED_MANUALLY, e.to_model);
    }
    return result;
  });

  // The words after `/router `, once one character is typed (the token is never empty). A matcher tests the token
  // alone, so the hook reads the text before it. Nothing is read or written but the router's own view.
  on('prompt.autocomplete', async (_$, e, next) => {
    const mine = routerSuggestions(e, {
      describe: (name, value) => (name === 'pin' && router.view ? pinCard(router.config, value) : undefined),
      sources: {
        setups: setupNames(router.view?.setups),
        saved: /** @type {string[]} */ (router.view?.savedSetups ?? []),
        held: heldRows(
          router.config,
          /** @type {import('../lib/holds.mjs').HoldSet | null | undefined} */ (router.view?.holds),
          Date.now(),
        ).map((row) => row.word),
      },
    });
    if (!mine.length) return next(e);
    return { suggestions: [...(await next(e)).suggestions, ...mine] };
  });

  // Since 2.1.321 a subagent's loop raises turn.start too, with its agentId; the goal and prompt state is the main loop's.
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      // A prompt is not sent while a dialog is open, so a pause left here lost its answer.
      router.permissionPauses.clear();
      router.elicitations = 0;
      await startTurn($, router, e).catch(() => {});
    }
    scheduleQuota($, router);
    return next(e);
  });

  on('prompt.submit', ($, e, next) => submitPrompt($, router, e, next));
  on('session.append', { door: 'delivery' }, (_$, e, next) => {
    noteDelivery(router, e);
    return next(e);
  });
  on('classic.PostToolBatch', ($, e, next) => postConsultBatch($, router, e, next));

  // A hook failure spawns the agent as Claude Code would; next(e) replays a spawn already made.
  on('agent.spawn', ($, e, next) => spawnAgent($, router, e, next)).catch((_$, e, next) => next(e));

  // A hook failure before the request goes out sends it as Claude Code built it; once it went out, no step sends twice.
  // tool.run is past every permission ask and question, so the time inside it is the machine's. Tools that answer at
  // once or wait for the person (AskUserQuestion, ExitPlanMode) are not matched.
  on('tool.run', { tool: LONG_TOOLS }, async ($, e, next) => {
    const running = e.agentId === undefined ? Symbol('tool') : null;
    if (running) router.warmTools.add(running);
    answerPause(router, e.agentId, e.tool);
    await armPing($, router).catch(() => {});
    try {
      return await next(e);
    } finally {
      if (running) router.warmTools.delete(running);
      if (!router.warmTools.size) disarmPing(router);
    }
  });

  // A subagent's dialog may be waiting for the person, and the main tool that runs it with it. The main thread's own
  // dialog needs no pause: a tool that asks does not run yet, so whatever runs beside it is at work.
  on('classic.PermissionRequest', (_$, e, next) => {
    if (e.agent_id === undefined) return next(e);
    router.permissionPauses.set(e.agent_id, [...(router.permissionPauses.get(e.agent_id) ?? []), e.tool_name]);
    disarmPing(router);
    return next(e);
  });
  // An MCP server asks the person while its tool runs.
  on('classic.Elicitation', (_$, e, next) => {
    router.elicitations += 1;
    disarmPing(router);
    return next(e);
  });
  on('classic.ElicitationResult', async ($, e, next) => {
    router.elicitations = Math.max(0, router.elicitations - 1);
    await armPing($, router).catch(() => {});
    return next(e);
  });

  on('turn.step', async function* ($, e, next) {
    if (!e.agentId) forgetWarm(router);
    resumeThread($, router, e.agentId);
    if (!e.agentId && router.queued.delivered) {
      router.queued.delivered = false;
      router.queued.step = { turnId: e.turnId, index: e.index };
    }
    let sent = false;
    const blocked = new Error('No eligible model: this routing mode excludes the requested model.');
    const excluded = (request) => excludesMainRequest(router, send, request);
    const send = async function* (request) {
      if (excluded(request)) throw blocked;
      sent = true;
      if (e.agentId) return yield* next(request);
      return yield* forwardMain($, router, request, send, next);
    };
    // The frozen policy is already authoritative if a state read fails before mainStep refreshes it.
    send.autoConfig = e.agentId
      ? null
      : activeAutoConfig(router.turnConfigs.get(e.turnId)?.config, router.view?.mode, router.view);
    send.routedModel = /** @type {string | null} */ (null);
    send.signal = next.signal;
    try {
      return yield* stepMain($, router, e, send);
    } catch (error) {
      if (sent) throw error;
      if (error === blocked || excluded(e)) {
        return {
          turnId: e.turnId,
          index: e.index,
          answer: blocked.message,
          toolUses: [],
          stopReason: 'end_turn',
          usage: null,
        };
      }
      if (!e.agentId) traceGap(router, router.config.routingEngine);
      return yield* send(e);
    }
  });

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) forgetWarm(router);
    resumeThread($, router, e.agentId);
    // The router's bookkeeping never keeps the turn from completing.
    await completeTurn($, router, e).catch(() => {});
    if (e.agentId === undefined) await completeFailedTurn($, router, e).catch(() => {});
    // So the next turn has a recent reading.
    scheduleQuota($, router);
    return next(e);
  });

  // Since 2.1.296 (present at the floor): a turn that ended on an API error. A subagent's holds the model its
  // agent ran, when that request is known. A hook failure leaves the event to the hooks beneath, as without the router.
  on('classic.StopFailure', async ($, e, next) => {
    const failed = failedRequestOf(router, e);
    const result = await next(e);
    if (failed) {
      await settleFailedConsult($, router, failed);
      await holdFailedModel($, router, e, failed);
    }
    return result;
  }).catch((_$, e, next) => next(e));

  on('session.compact', async ($, e, next) => {
    const result = await next(e);
    // Only the main conversation is routed, so an agent compaction changes nothing here.
    if (!result.skip && e.trigger !== 'precompute' && !e.agentId) {
      forgetWarm(router);
      // biome-ignore lint/suspicious/noUnnecessaryConditions: trace is initialized by helpers that receive router.
      if (!router.trace) {
        router.traceFreshSession = null;
        router.traceClearSession = null;
      }
      const ref = { ...LOOP, id: 'main' };
      const { value: loop, version } = await $.state.get(ref);
      // A reset that lost to a newer write is not written over it: the next step finds the history shorter
      // (prepareLoop) and resets it then.
      const reset = loop ? resetHistory(loop) : null;
      if (reset && (await $.state.set(ref, reset, { ifVersion: version })).isSet) {
        if (router.config.routingEngine === 'shadow' && router.trace) {
          const event = { type: 'reset', at: Date.now(), cause: 'compact', loop: reset, generation: reset.generation };
          traceReset(router, event);
        }
      }
      clearGoal(router);
      for (const controller of router.controllers) controller.abort();
      if (router.config.routingEngine === 'auto') {
        for (const review of router.reviews.values()) review.controller.abort();
        router.reviews.clear();
        router.decisions.clear();
      }
      if (router.view?.routeSnapshot) await updateView($, router, { routeSnapshot: null, routeDetails: false });
    }
    return result;
  });

  // The session's own counts go first; Claude Code bounds session.end, and the trace is closed after them.
  on('session.end', async ($, e, next) => {
    forgetWarm(router);
    await endSession($, router);
    // A completed shadow turn's queued flush writes it even after a switch to another engine.
    await drainTraces(router);
    if (router.config.routingEngine === 'shadow') {
      await flushTrace($, router, null, true);
    }
    // biome-ignore lint/nursery/useAtomicUpdates: the session is over, so whatever trace the final flush held or created is dropped
    router.trace = null;
    router.traceOperations.clear();
    router.traceFreshSession = null;
    router.traceClearSession = e.reason === 'clear' && typeof e.sessionId === 'string' ? e.sessionId : null;
    // After the trace's final flush, which reads the engine the session ran.
    dropSetup(router);
    return next(e);
  });

  // While the classifier runs, the turn's spinner says so; the engine's own word returns once the route is set.
  on('ui.render', { component: 'Spinner' }, async ($, e, next) => {
    if (e.props.message !== null) return next(e);
    const view = await readView($, router);
    return view.phase === 'choosing' ? next({ ...e, props: { ...e.props, message: 'Choosing model' } }) : next(e);
  });

  // Paused or broken routing stays visible in the prompt footer even when the band is collapsed.
  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    const short = !isGraphical(e.surface) && isNarrow(e.viewport?.columns);
    const label = await footerLabel($, router, await readView($, router), short);
    return label ? next({ ...e, props: { ...e.props, modes: [...e.props.modes, label] } }) : next(e);
  });

  // A route line: drawn from the record the turn's end kept under the row's id. Rows other plugins placed pass.
  on('ui.render', { component: 'Placed' }, async ($, e, next) => {
    if (e.props.plugin !== $.plugin.name) return next(e);
    const { value: line } = await $.state.get({ ...LINES, id: e.props.id });
    if (!line) return next(e);
    const advice = line.consult && router.consultAdvice.get(line.consult.id)?.text;
    // Subscribe this Placed instance to the atom the shared Advice toggle writes.
    const open = line.consult ? (await $.state.get(VIEW)).value?.adviceOpen : null;
    return renderRouteLine(
      $.ui.resolve(e),
      router.config,
      {
        ...line,
        ...(line.consult
          ? {
              advice: advice ? { ...line.consult, text: advice } : null,
              adviceOpen: open?.includes(line.consult.id) ?? false,
            }
          : {}),
      },
      {
        columns: e.viewport?.columns,
        surface: e.surface,
        onFallback: logFallback($, 'route line'),
        consultantAdvice: (id) => toggleConsultAdvice($, router, id),
      },
    );
  });

  on('ui.render', { component: ['AbovePrompt', 'Pane'] }, ($, e, next) => renderRouterSurface($, router, e, next));
}
