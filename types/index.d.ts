declare module 'claude-code' {
  type RouterTier = 'micro' | 'low' | 'medium' | 'high';
  type RouterCacheState = 'fresh' | 'unknown';
  // What kind of work a turn does (ACTIVITIES in lib/config.mjs); 'uncertain' only as a classifier answer.
  type RouterActivity = 'code' | 'debug' | 'explore' | 'plan' | 'review' | 'ops' | 'docs';
  type RouterActivityAnswer = RouterActivity | 'uncertain';
  type RouterActivityMode = 'off' | 'on';
  // The routing mode (lib/modes.mjs) and where it comes from, strongest first.
  type RouterRoutingModeName = 'cost' | 'balanced' | 'quality';
  interface RouterRoutingMode {
    mode: RouterRoutingModeName;
    source: 'session' | 'setup' | 'project preference' | 'project local' | 'project' | 'profile' | 'default';
    // The setup's name, where it is the source.
    setup?: string;
  }
  // A finished turn's bucket, read from its tool calls.
  type RouterObserved = 'code' | 'docs' | 'ops' | 'read' | 'talk';
  // A route change inside the incumbent's tier: taken, refused (does not pay back, a hold, the cash gate), or none.
  type RouterLateral = 'taken' | 'refused' | null;
  // Classifier output. `activity` is null when not asked, or missing, malformed or failed.
  interface RouterAdvice {
    choice: RouterTier | 'uncertain';
    confidence: number;
    probabilities: Record<RouterTier | 'uncertain', number>;
    continuation: number | null;
    activity?: {
      choice: RouterActivityAnswer;
      probabilities: Record<RouterActivityAnswer, number>;
    } | null;
  }
  interface RouterActivityCounts {
    turns: number;
    requests: number;
    inputTokens: number;
    outputTokens: number;
    // The list price of the priced replies (null: none had one), how many replies had a price, and routed replies by
    // `model@effort`; absent in views saved by 1.7.0.
    routedUsd?: number | null;
    pricedRequests?: number;
    routes?: Record<string, number>;
  }
  // Per-session activity stats; 'none' counts turns without an applied or accepted activity.
  interface RouterActivitySession {
    byActivity: Partial<Record<RouterActivity | 'none', RouterActivityCounts>>;
    switches: { tier: number; activity: number };
    // Lateral moves taken and refused (by economics, a hold or the cash gate); absent in views saved by 1.7.0.
    lateral?: { taken: number; refused: number };
    agreement: { matched: number; total: number };
  }
  // Cross-session counts, one record per session under store key 'activity:stats:v1:<session id>', and their sum.
  // `since` is the first count after a reset (null in the key all sessions shared before 1.10.3). `runs` buckets run
  // lengths 1, 2, 3, 4, 5+.
  interface RouterActivityStore {
    version: 1;
    since: number | null;
    confusion: Partial<Record<RouterActivityAnswer | 'none', Partial<Record<RouterObserved, number>>>>;
    runs: Partial<Record<RouterActivity, [number, number, number, number, number]>>;
    lateral: { taken: number; refused: number };
  }
  // Readings from 'activity:metrics:v1:<session id>' or their sum. `since` is the first reading after a reset
  // (milliseconds). Classifier wait uses LATENCY_BOUNDS buckets plus one above, for at most 8 classifier ids.
  // `afterDown` counts outcomes after cheaper moves Router chose at turn start, even with activity routing off.
  interface RouterActivityMetrics {
    version: 1;
    since: number | null;
    latency: Record<string, number[]>;
    afterDown: { moves: number; escalated: number; overridden: number; interrupted: number };
    unpriced: Record<'usage' | 'model' | 'ttl' | 'error' | 'comparison', number>;
  }
  interface RouterComparison {
    candidate: RouterTier;
    incumbent: RouterTier;
    minUsd: number;
    maxUsd: number;
    paybackTurns: number | null;
    outputTokens: number;
  }
  interface RouterEstimate {
    taxUsd?: number;
    threshold?: number;
    upgradeMass?: number;
    downgradeMass?: number;
    streak?: number;
    coldUsd?: number;
    cap?: number;
    cache?: RouterCacheState | { candidate: RouterCacheState; incumbent: RouterCacheState };
  }
  interface RouterTuning {
    downgradeVotes: number;
    horizon: number;
    cashCapUsd: number;
  }
  // A model alias and the effort it runs at: what Claude Code receives and what owns a cache.
  interface RouterRoute {
    model: string;
    effort?: string | null;
  }
  interface RouterRoutes {
    routes: Record<RouterTier, RouterRoute>;
    baselineTier: RouterTier;
    // The Routing tab's activity edits; a draft without them edits none. A null cell explicitly uses the tier route.
    activities?: Partial<
      Record<RouterActivity, Partial<Record<RouterTier, { model?: string; effort?: string | null } | null>>>
    >;
    activityRouting?: RouterActivityMode;
  }
  // Routing vs your model at configured list prices, in USD: routed replies, the same tokens on your model, and the
  // difference's parts (cheaper models, stronger than yours, cache writes from switches), which sum to it.
  interface RouterSavingsSums {
    replies: number;
    routedUsd: number;
    yoursUsd: number;
    cheaperUsd: number;
    strongerUsd: number;
    switchUsd: number;
  }
  // A session's totals, and replies by the stronger model they ran on.
  interface RouterSavingsSession extends RouterSavingsSums {
    stronger: Record<string, number>;
  }
  // Totals one session kept under store key 'savings:v1:<session id>' before the usage records, or their sum in the
  // view: no longer written, added to the Usage tab's All period as undated history.
  interface RouterSavingsStore extends RouterSavingsSums {
    version: 1;
    since: number | null;
  }
  // Subagent routing counts for one agent type (lib/subagents.mjs). `differs`: agents the decision moved off core's
  // model. USD over the priced requests.
  interface RouterSubagentCounts {
    agents: number;
    differs: number;
    requests: number;
    pricedRequests: number;
    coreUsd: number;
    routedUsd: number;
    respawns: number;
    failures: number;
    // Agents by the model id they ran on; in `undated`, by the models key decided ('core': Claude Code's model).
    models: Record<string, number>;
  }
  // Spawns that passed through for one reason, priced on the model they ran on.
  interface RouterSubagentPassed {
    agents: number;
    requests: number;
    pricedRequests: number;
    usd: number;
    models: Record<string, number>;
  }
  // One local calendar day of subagents: routed types and pass-throughs by reason.
  interface RouterSubagentDay {
    routed: Record<string, RouterSubagentCounts>;
    passed: Partial<
      Record<'fork' | 'workflow' | 'explicit' | 'teammate' | 'unlisted' | 'pinned' | 'unknown', RouterSubagentPassed>
    >;
  }
  // Kept across sessions, one per session under store key 'subagents:v1:<session id>' or their sum in the view, by day
  // ('2026-10-13'), since the first agent after the last reset (ms). `undated` holds a record from before 1.14.0.
  interface RouterSubagentStore {
    version: 2;
    since: number | null;
    days: Record<string, RouterSubagentDay>;
    undated?: RouterSubagentDay;
  }
  // One local calendar day of routed replies (lib/usage.mjs). `cells` by 'mode|activity|tier|id@effort' (version 1:
  // 'activity|tier|id@effort', read as balanced) hold, in order, the sums:
  // replies, routedUsd, yoursUsd, cheaperUsd, strongerUsd, switchUsd, inputTokens, cacheReadTokens, outputTokens.
  // `whatIf` is [replies, USD] of the same tokens on each model id as yours; `yours` replies by your model's id;
  // `hours` routed USD by local hour; `turns` and `switches` count turns on the day they ended.
  interface RouterUsageDay {
    cells: Record<string, number[]>;
    // Observed-only replies in version 3: same sums, with comparison fields 2..5 unused (zero).
    uncompared?: Record<string, number[]>;
    whatIf: Record<string, [number, number]>;
    yours: Record<string, number>;
    hours: Record<string, number>;
    turns: number;
    switches: { tier: number; activity: number };
  }
  // Kept across sessions, one per session under store key 'usage:v1:<session id>' or their sum in the view, by day
  // ('2026-10-13'), since its first turn written after the last reset (ms).
  interface RouterUsageStore {
    version: 1 | 2 | 3;
    since: number | null;
    days: Record<string, RouterUsageDay>;
  }
  type RouterUsagePeriod = 'session' | 'today' | '7d' | '30d' | 'month' | 'all';
  type ConsultTrigger = 'hard' | 'failure';
  interface RouterConsultant {
    enabled: boolean;
    when: ConsultTrigger[];
    model: string | null;
    effort: string | null;
    switchWhen: 'cost' | 'never' | { count: number; minutes: number };
  }
  interface RouterConsultation {
    id: string;
    trigger: ConsultTrigger;
    model: string;
    effort: string | null;
  }
  interface RouterConsultAdvice extends RouterConsultation {
    text: string;
    usd: number | null;
    ms: number;
    outcome: string;
    followup: 'pending' | 'held' | 'switched' | 'unseen' | null;
    at: number;
  }
  interface RouterConsultCell {
    asked: number;
    advice: number;
    held: number;
    switched: number;
    unseen?: number;
    failed: number;
    failures?: Partial<Record<'timeout' | 'error' | 'empty' | 'stopped' | 'unattached', number>>;
    skipped: Record<string, number>;
    usd: number;
    creditsUsd: number;
    ms: number;
    inputTokens: number;
    outputTokens: number;
    replies: Record<string, Record<number, number>>;
    packetSizes?: Record<string, { bytes: number; tokens: number }>;
  }
  interface RouterConsultStore {
    version: 1;
    since: number | null;
    days: Record<string, Record<string, RouterConsultCell>>;
    // Only a session's own record has the active window and unfinished follow-ups; archives keep aggregates only.
    recent?: { at: number; asked: true; usd: number | null; estimate: number | null }[];
    keepRecentUntil?: number | null;
    attempts?: Record<string, { at: number; toolId: string }>;
    pending?: (Omit<RouterConsultAdvice, 'text'> & {
      turnId: string;
      fromModel: string;
      fromStrength: number | null;
      dispatched: boolean;
      unratedDispatch?: boolean;
      strongest?: string;
      strongestStrength?: number | null;
    })[];
  }
  interface RouterView {
    consultant?: RouterConsultant & {
      pair: { fromModel: string; toModel: string; effort: string | null; tier: RouterTier } | null;
    };
    consulting?: (RouterConsultation & { startedAt: number }) | null;
    advice?: Record<string, RouterConsultAdvice>;
    adviceOpen?: string[];
    consultantDraft?: Partial<Pick<RouterConsultant, 'when' | 'model' | 'effort' | 'switchWhen'>> | null;
    consultantBase?: RouterConsultant | null;
    consultStore?: RouterConsultStore | null;
    consultSession?: RouterConsultStore | null;
    phase: 'ready' | 'choosing' | 'routed' | 'manual' | 'unavailable';
    mode: 'auto' | 'manual';
    // The Router version this session runs, and a newer installed one that `/reload-plugins` would load.
    pluginVersion?: string | null;
    newerVersion?: string | null;
    // The routing mode the next turn starts with; absent in views saved before 1.15.
    routingMode?: RouterRoutingMode;
    // Canonical workspace scope and optional source warnings, without store records or keys.
    projectRoot?: string | null;
    projectLocalFile?: string | null;
    projectError?: string | null;
    projectPreferenceError?: string | null;
    projectClearDestination?: string | null;
    canClearProject?: boolean;
    confirmProjectClear?: boolean;
    projectReloadNeeded?: boolean;
    // The setup in use (null: the profile), every name `/router use` takes besides `profile`, the saved ones among them,
    // and why the saved ones could not be read.
    setup?: string | null;
    setups?: string[];
    savedSetups?: string[];
    setupsError?: string | null;
    nativeModel: string;
    // The effort Claude Code sent on the turn's first request, before routing.
    nativeEffort?: string | number | null;
    activeTurnId?: string | null;
    selectedModel?: string | null;
    // Last recorded completed engine request, not verified API-transmitted settings.
    delegatedModel?: string | null;
    delegatedEffort?: string | number | null;
    actualModel?: string | null;
    tier?: RouterTier | null;
    effort?: string | number | null;
    reason?: string;
    error?: string | null;
    pendingPin?: RouterTier | null;
    // Per classifier id: what its credentials lack, or null when complete.
    credentials?: Record<string, 'missing-key' | 'missing-account' | null> | null;
    contextTokens?: number | null;
    contextKnown?: boolean;
    cacheRead?: number | null;
    cacheWrite?: number | null;
    inputTokens?: number | null;
    outputTokens?: number | null;
    health?: { failures: number; pausedUntil: number; classifier?: string };
    adviceMs?: number | null;
    adviceChoice?: RouterTier | 'uncertain' | null;
    estimate?: RouterEstimate | null;
    comparison?: RouterComparison | null;
    probabilities?: Partial<Record<RouterTier | 'uncertain', number>> | null;
    // The turn's activity, applied in 'on'.
    activity?: RouterActivity | null;
    activityChoice?: RouterActivityAnswer | null;
    activityProbabilities?: Partial<Record<RouterActivityAnswer, number>> | null;
    history?: number[];
    tiers?: (RouterTier | null)[];
    // Every reply since Claude Code started the session by tier: each cell counts up to `per` replies, `none` for one
    // routing did not serve; `from` is when the first one arrived (ms).
    strip?: { per: number; cells: Partial<Record<RouterTier | 'none', number>>[]; from?: number | null } | null;
    // The last route switch, at turn start or inside a turn: when, the routes it moved between with their tiers, and
    // the activity the new route runs for.
    lastSwitch?: {
      at: number;
      from: { tier: RouterTier | null; model: string; effort: string | null };
      to: { tier: RouterTier | null; model: string; effort: string | null };
      activity: RouterActivity | null;
    } | null;
    activityStats?: RouterActivitySession | null;
    // The counts kept across sessions as last read or written.
    activityStore?: RouterActivityStore | null;
    activityMetrics?: RouterActivityMetrics | null;
    savings?: RouterSavingsSession | null;
    savingsStore?: RouterSavingsStore | null;
    // Every session's subagent records as last read or written, and this session's own.
    subagentStore?: RouterSubagentStore | null;
    subagentSession?: RouterSubagentStore | null;
    // Every session's usage records as last read or written, and this session's own.
    usageStore?: RouterUsageStore | null;
    usageSession?: RouterUsageStore | null;
    // The Usage tab: its period (kept across sessions under store key 'usage:period'), breakdown, What if, the open
    // row ('<group>:<name>'), and whether Delete history waits for its confirmation.
    usagePeriod?: RouterUsagePeriod;
    usageGroup?: 'activity' | 'model' | 'tier';
    usageCompare?: boolean;
    usageOpen?: string | null;
    confirmDelete?: boolean;
    configPath?: string | null;
    tuning?: Partial<RouterTuning> | null;
    tuningBase?: RouterTuning | null;
    routeDraft?: (RouterRoutes & { base: RouterRoutes }) | null;
    // Label of the last undoable pane operation. Routing Undo data stays in the current Mod instance.
    lastWrite?: { label: string } | null;
    tab?: 'now' | 'routes' | 'policy' | 'classifier' | 'usage';
    // A narrow terminal's pane opens on a short Now; this asks for all of it until the pane is opened again.
    nowFull?: boolean;
    // The Routes grid cell whose editor is open: '<activity>.<tier>', or 'tier.<tier>' for a tier's own route.
    routeCell?: string | null;
    // Whether the Now tab shows Claude's readings in detail, with the estimates.
    usageDetail?: boolean;
    help?: boolean;
    bandDetail?: boolean;
    // The subagents with a record that are running, by `$.agent.list()` id, and how many: a change redraws the band's rows.
    subagentIds?: string[];
    subagentsRunning?: number;
    notice?: string | null;
  }
  interface RouterPolicyState {
    turn: number;
    votes: { tier: RouterTier; turn: number }[];
    holdUntilTurn: number;
    escalatedSignature: string | null;
  }
  interface RouterLoop {
    lastRoute: RouterTier;
    // The activity of the route running now; absent in loops saved before 1.6.
    lastActivity?: RouterActivity | null;
    // The route (models key, effort) the last routed decision ran for lastRoute; absent in loops saved before 1.15.
    route?: RouterRoute | null;
    state: RouterPolicyState;
    models: Record<string, { lastAt: number; prefixTokens: number; restAt?: number }>;
    resolutions: Record<string, string>;
    lastRequest: {
      model: string;
      // The request's effort, null when unknown; absent in loops an earlier release saved.
      effort?: string | number | null;
      tokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      cacheWriteTokens: number;
      at: number;
    } | null;
    lastMessageCount: number | null;
    historyMeasured?: boolean;
    generation: number;
    turnId: string | null;
    decision: {
      tier: RouterTier | null;
      reason: string;
      state: RouterPolicyState;
      model: string;
      effort: string | number | null;
      estimate?: RouterEstimate | null;
      comparison?: RouterComparison | null;
      // The applied physical cell; a protected ops cell may retain a separate accepted work preference.
      activity?: RouterActivity | null;
      floorActivity?: 'debug' | 'code' | null;
      lateral?: RouterLateral;
      // A failure asked for an escalation this turn, also one the cash gate held or context-fit replaced.
      escalated?: boolean;
      pinned: boolean;
      requestedPin: RouterTier | null;
    } | null;
    ineligible: string[];
    // Models an API error held out of routing (lib/failover.mjs), by model id. An ended hold stays until the model
    // answers, as the memory of its failed retries.
    held?: Record<string, RouterHold>;
    // Your model's simulated cache for routing vs your model: the last prompt's tokens, when, whether that reply ran
    // on your route, and the model and effort it was kept for. Null at the start and after a compaction.
    yours?: { total: number; at: number; onYours: boolean; model: string; effort: string | null } | null;
    engineModel?: string;
    suspended?: boolean;
  }
  // Why a model or an account is held out, since and until when (null: until released), and its failures in a row. A
  // window hold names the plan window it waits for; `probeAt` is when an account hold is next due a try.
  interface RouterHold {
    kind: 'availability' | 'window' | 'calendar' | 'balance';
    error: string;
    since: number;
    until: number | null;
    streak: number;
    window?: string;
    probeAt?: number;
  }
  // What a route line records, under the id `$.ui.place` was given: the route that ran, its tier and why, the activity,
  // and the policy's estimate (lib/route-line.mjs).
  interface RouterLine {
    model: string;
    effort: string | number | null;
    tier: RouterTier | null;
    reason: string;
    activity: RouterActivity | null;
    reasonActivity: RouterActivity | null;
    estimate: RouterEstimate | null;
  }
  interface PluginState {
    router: {
      view: RouterView;
      loops: StateFamily<RouterLoop>;
      lines: StateFamily<RouterLine>;
    };
  }
}
