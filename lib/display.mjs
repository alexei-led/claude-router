import { routingActivity } from './activity.mjs';
import { readMetrics, readStore, storeSummary, UNPRICED_CAUSES } from './activity-stats.mjs';
import {
  activeClassifier,
  CLASSIFIER_OPTIONS,
  endpointSettings,
  resolveRoute,
  routeSpec,
  sameRoute,
  TIERS,
} from './config.mjs';
import { consultSummary } from './consultant.mjs';
import { ratesAt } from './cost.mjs';
import { periodCost } from './costs.mjs';
import { KEYWORDS, keywordRaises } from './keywords.mjs';
import { applyMode, modeLabel, modeRoute } from './modes.mjs';
import { PROBE_RESULTS } from './probe-results.mjs';
import { accountRows, accountText } from './quota.mjs';
import { modelSpec } from './savings.mjs';
import { readSubagentStore, summarizeSubagents } from './subagents.mjs';
import { periodRange, readUsage, summarize, withReplies } from './usage.mjs';

// The config as the view's routing mode routes it: the route texts name what runs, not the configured route. A view
// from before 1.15 has no mode and reads as balanced.
export const DEFAULT_ROUTING_MODE = { mode: 'balanced', source: 'default' };
export const routingModeOf = (view) => view.routingMode ?? DEFAULT_ROUTING_MODE;
export const shownConfig = (config, view) => applyMode(config, routingModeOf(view));
// `cost (session)`; the status band and the Now tab show it while routing is on.
export const routingModeText = (view) => modeLabel(routingModeOf(view));

// What the routing mode changed on the cell the band shows, against its configured route: 'effort only' when the mode
// kept the model and moved the effort. The cost estimates price the same tokens on each route, so an effort change
// shows no difference there; real output length and billing can differ. Null in balanced, without a tier, or when the
// mode moved the model or nothing.
export function modeLever(config, view) {
  const { mode } = routingModeOf(view);
  if (mode === 'balanced' || !TIERS.includes(view.tier)) return null;
  const activity = config.activityRouting === 'on' ? (view.activity ?? null) : null;
  const configured = resolveRoute(config, view.tier, activity);
  const routed = modeRoute(config, mode, view.tier, activity);
  return configured.model === routed.model && !sameRoute(configured, routed) ? 'effort only' : null;
}

// The routed replies the usage record left out, by cause (UNPRICED_CAUSES), as one line, or null when there are none.
const UNPRICED_LABEL = { usage: 'no usage', model: 'no price', ttl: 'cache lifetime unknown', error: 'error' };
export function unpricedLine(metrics) {
  const { unpriced } = readMetrics(metrics);
  const missing = UNPRICED_CAUSES.filter((cause) => cause !== 'comparison');
  const total = missing.reduce((n, cause) => n + unpriced[cause], 0);
  const comparison = unpriced.comparison
    ? `Comparison unavailable: ${unpriced.comparison} routed repl${unpriced.comparison === 1 ? 'y' : 'ies'}; observed costs are in Usage`
    : null;
  if (!total) return comparison;
  const causes = missing
    .filter((cause) => unpriced[cause] > 0)
    .map((cause) => `${UNPRICED_LABEL[cause]} ${unpriced[cause]}`);
  return [
    `Unpriced  ${total} routed repl${total === 1 ? 'y' : 'ies'} left out of usage: ${causes.join(' · ')}`,
    comparison,
  ]
    .filter(Boolean)
    .join(' · ');
}

// Why routing starts off: the session's model is no tier's model. Set at session start, read by the band.
export const NOT_A_TIER_REASON = 'not a routing tier';
export const SELF_ROUTED_REFUSAL =
  'This model routes itself (selfRouted), so routing stays off. Choose another model with /model first.';

export function modelName(id) {
  if (!id) return 'no response yet';
  if (id.startsWith('claude-'))
    return id
      .replace(/^claude-/, '')
      .replace(/-([0-9])-([0-9])(-\d{8})?$/, ' $1.$2')
      .replace(/^./, (c) => c.toUpperCase());
  // A provider id, `deepseek-flash[1m]` → "DeepSeek Flash": the `[1m]` context suffix is client metadata, not a name.
  return id
    .replace(/\[[^\]]*\]$/, '')
    .split('-')
    .map((word) => BRANDS[word.toLowerCase()] ?? word.replace(/^./, (c) => c.toUpperCase()))
    .join(' ');
}
// Provider names whose casing a capital first letter gets wrong.
const BRANDS = { deepseek: 'DeepSeek', glm: 'GLM', minimax: 'MiniMax', mimo: 'MiMo' };

// "Opus 5.6 · high"; a model with no effort reading shows its name alone.
export const routeLabel = (model, effort) =>
  `${modelName(model)}${effort === null || effort === undefined ? '' : ` · ${effort}`}`;

// A configured route by its model's name; a null effort is the session's, and a model without efforts shows none.
export function routeName(config, route) {
  const model = config.models[route.model];
  return `${modelName(model.id)}${model.efforts.length ? ` · ${route.effort ?? 'session'}` : ''}`;
}

export const percent = (value) => `${Math.round(value * 100)}%`;

// Two shares that are compared, such as a classifier's support and the bar it must clear: whole percents, or as many
// decimals (up to two) as it takes for unequal values not to read as equal, "81.0%" against "81.4%".
export function percentPair(a, b) {
  const at = (digits) => [a, b].map((value) => `${(value * 100).toFixed(digits)}%`);
  for (const digits of [0, 1]) {
    const pair = at(digits);
    if (a === b || pair[0] !== pair[1]) return pair;
  }
  return at(2);
}

export const REASONS = {
  ready: 'ready for the next turn',
  'same-tier': 'the task fits the current tier',
  consulted: 'kept this model and asked a consultant',
  'no-advice': 'keeping the current model without classifier advice',
  uncertain: 'the classifier could not justify a change',
  'classifier-unavailable': 'the classifier gives no advice, so Claude’s model is used until it does',
  upgrade: 'enough support for a stronger model',
  jump: 'clear need for a stronger model',
  'credit-gap': 'credits buy a stronger route for this task',
  'quality-headroom': 'extra capability for a harder task',
  'prefer-plan': 'a plan route meets demand without spending credits',
  'plan-pressure': 'leave a plan near its limit, for another plan or for credits',
  downgrade: 'enough support for a cheaper model',
  'effort-step': 'trying higher effort on the current model before switching',
  'episode-return': 'a verified checkpoint and the round-trip estimate support returning to the working model',
  'upgrade-pending': 'waiting before upgrading',
  'downgrade-pending': 'switching is not justified yet',
  'downgrade-held': 'a cheaper model waits for a checkpoint on this task',
  hold: 'staying after an escalation',
  'hold-exhausted': 'staying: no stronger route',
  escalation: 'repeated tool failures need a stronger model',
  'escalation-exhausted': 'no stronger route was found after repeated tool failures',
  'cash-gate': 'estimated cold cache write exceeds the cap',
  'context-fit': 'a larger context window is needed',
  'context-unknown': 'context is not measured reliably',
  'context-full': 'the context is too full for any route, so Claude’s model is kept',
  'no-route-native': 'no route is eligible, so Claude’s model is kept',
  'model-unavailable': 'the requested model is not available',
  'effort-unavailable': 'the requested effort is unavailable; Claude’s request was kept',
  'effort-up': 'one supported effort level higher for this turn',
  'effort-down': 'one supported effort level lower for this turn',
  'history-incompatible': 'model history is incompatible with this session',
  'model-held': 'the model failed with an API error and is held out for a while',
  pinned: 'one-turn model pin',
  manual: 'routing did not choose this turn, so Claude’s model is kept',
  'routing off': 'routing is off, so Claude’s model is kept',
  'native-fallback': 'Claude Code switched to another model, so the router kept it',
  interrupted: 'the turn ended before a model was chosen',
  'activity-up': 'the activity needs a stronger route',
  'activity-down': 'a cheaper route fits the activity and is estimated to pay back its cache write',
  'activity-pending': 'a route for the activity does not pay back yet',
  ...Object.fromEntries(
    Object.entries(KEYWORDS).map(([word, { text }]) => [word, `${word} in the prompt: ${text} for this turn`]),
  ),
};

// The active decision model behind the router. Named in the UI only where it explains a reading or a failure.
export const classifierLabel = (config) => activeClassifier(config).label;
// The credentials error of classifier `id` from the view, or null when its key and endpoint settings are all there.
// Not yet read counts as a missing key, unless the classifier takes no key.
export const missingCredentials = (config, view, id) => {
  if (view.credentials && Object.hasOwn(view.credentials, id)) return view.credentials[id];
  return config.classifiers[id].keyOption === null ? null : 'missing-key';
};
// The plugin's id as `claude plugin configure` takes it: `<name>@<marketplace>`, read from where an installed plugin's
// files are kept (…/plugins/cache/<marketplace>/<name>/<version>). A plugin loaded from elsewhere (`--plugin-dir`)
// has only its name.
//
// Where the path names no marketplace (a folder install), the one enabled `<name>@…` key of settings' `enabledPlugins`
// other than `@inline` names it: a disabled earlier install (`false`) is not a candidate. An id with anything but word
// characters, dots, `@` and `-` falls back to the name, so the command it goes into stays plain.
export function pluginIdOf({ name, root }, enabledPlugins = null) {
  const parts = String(root ?? '').split(/[\\/]/);
  const at = parts.lastIndexOf('cache');
  const found = at > 0 && parts[at - 1] === 'plugins' && parts[at + 1] && parts[at + 2] === name;
  const listed =
    enabledPlugins && typeof enabledPlugins === 'object'
      ? Object.entries(enabledPlugins)
          .filter(
            ([key, value]) =>
              key.startsWith(`${name}@`) &&
              key !== `${name}@inline` &&
              value !== false &&
              value !== null &&
              value !== undefined,
          )
          .map(([key]) => key)
      : [];
  const id = found ? `${name}@${parts[at + 1]}` : listed.length === 1 ? listed[0] : name;
  return /^[\w.@-]+$/.test(id) ? id : name;
}

// What classifier `id` lacks, named by the setting the person enters: "no API token", "no account ID".
export function missingText(config, id, missing) {
  const entry = config.classifiers[id];
  const option = missing === 'missing-key' ? entry.keyOption : endpointSettings(entry.endpoint)[0];
  return `no ${CLASSIFIER_OPTIONS[option] ?? 'setting'}`;
}

// The active classifier with what went wrong: "Jev: no API key", "Clef 2 timed out". Short: the band keeps it whole.
export function classifierStatus(config, error) {
  const label = activeClassifier(config).label;
  return error === 'missing-key' || error === 'missing-account'
    ? `${label}: ${missingText(config, config.classifier, error)}`
    : `${label} ${CLASSIFIER_ERRORS[error]?.text ?? error}`;
}

// Every classifier error: its words after the label (missing credentials name the setting instead), whether the band
// warns (busy and cancelled are routine and pass silently), whether the wait counts as a timed reading (a request
// that was never sent does not), and whether the request left the machine (`sent`, unless false).
const CLASSIFIER_ERRORS = {
  'missing-key': { text: null, warn: true, timed: false, sent: false },
  'missing-account': { text: null, warn: true, timed: false, sent: false },
  paused: { text: 'paused after failures', warn: true, timed: false, sent: false },
  busy: { text: 'busy', warn: false, timed: false, sent: false },
  timeout: { text: 'timed out', warn: true, timed: true },
  auth: { text: 'rejected the key', warn: true, timed: true },
  http: { text: 'request failed', warn: true, timed: true },
  unreachable: { text: 'unreachable', warn: true, timed: true },
  policy: { text: 'blocked by network policy', warn: true, timed: true, sent: false },
  malformed: { text: 'sent a bad answer', warn: true, timed: true },
  cancelled: { text: 'cancelled', warn: false, timed: true },
};
export const classifierWarns = (error) => CLASSIFIER_ERRORS[error]?.warn === true;
export const classifierSent = (error) => CLASSIFIER_ERRORS[error]?.sent !== false;
// No error, or one outside the table, times the wait.
export const classifierTimed = (error) => CLASSIFIER_ERRORS[error]?.timed !== false;
// A glyph and a few words for every reason: the band, the pane's Why, the switch toast and the subagent row
// say the same. The exception is `model-held`: the band, Why and toast name the holder and its end instead
// (holds.mjs heldCause, heldWhy) when they can, and the subagent row and the route line keep this text. The glyph is
// the direction: ↑ stronger, ↓ cheaper, = stays, … waits, ! fault, ⏵ pin. REASONS holds the sentence /router prints.
export const SHORT_REASONS = {
  ready: 'ready',
  'same-tier': '= fits',
  consulted: '= consultant advised',
  'no-advice': '= no advice',
  uncertain: '= unsure',
  'classifier-unavailable': '! classifier unavailable · your model',
  upgrade: '↑ needs stronger',
  jump: '↑ clearly stronger',
  'credit-gap': '↑ stronger on credits',
  'quality-headroom': '↑ extra capability',
  'prefer-plan': '↓ prefer plan',
  'plan-pressure': '→ conserve plan',
  downgrade: '↓ cheaper fits',
  'effort-step': '↑ effort first',
  'episode-return': '↓ back to worker',
  'upgrade-pending': '… stronger, waiting',
  'downgrade-pending': '… cheaper, waiting',
  'downgrade-held': '… cheaper after a check',
  hold: '= holding after ↑',
  'hold-exhausted': '= staying: no stronger route',
  escalation: '↑ tool errors',
  'escalation-exhausted': '= no stronger route',
  'cash-gate': '= cache cap',
  'context-fit': '↑ needs context',
  'context-unknown': '= context unknown',
  'context-full': '! context full',
  'no-route-native': '! no eligible route',
  'model-unavailable': '! model unavailable',
  'effort-unavailable': '! effort unavailable · your request',
  'effort-up': '↑ effort for this turn',
  'effort-down': '↓ effort for this turn',
  'history-incompatible': '! incompatible history',
  'model-held': '! held out',
  'native-fallback': '! fallback',
  pinned: '⏵ pinned',
  manual: '= routing skipped',
  'routing off': 'routing off',
  interrupted: '! interrupted',
  'activity-up': '↑ {activity}',
  'activity-down': '↓ {activity}',
  'activity-pending': '… {activity}, not worth a switch',
  ...Object.fromEntries(Object.keys(KEYWORDS).map((word) => [word, `${keywordRaises(word) ? '↑' : '↓'} ${word}`])),
};

// Whether the band's words for `reason` already name the activity, so the activity is not said twice.
export const reasonNamesActivity = (reason) => SHORT_REASONS[reason]?.includes('{activity}') ?? false;
// The band's words for `reason`; an activity move names the activity it is about, `base` for the tier's own route.
export const shortReason = (reason, activity) =>
  (SHORT_REASONS[reason] ?? reason ?? '').replace('{activity}', activity ?? 'base');

// The activity a reason is about: the applied one for a move, and for a refused move the classifier's activity when
// it carries enough mass to apply, else null (the tier's base route).
export function reasonActivity(config, view) {
  if (view.reason !== 'activity-pending') return view.activity ?? null;
  const signal = routingActivity(config, {
    activity: { choice: view.activityChoice, probabilities: view.activityProbabilities },
    phase: { choice: view.phaseChoice, probabilities: view.phaseProbabilities },
  });
  return signal && signal.mass >= config.policy.activityMass ? signal.choice : null;
}

// The classifier's activity answer: its choice with the share it got and the two runners-up, or null when there is
// none.
export function activityReading(view) {
  const choice = view.activityChoice ?? view.goal ?? view.activity ?? null;
  if (!choice) return null;
  const probabilities = Object.entries(view.activityProbabilities ?? {}).filter(([, p]) => Number.isFinite(p));
  const share = probabilities.find(([name]) => name === choice)?.[1];
  const others = probabilities
    .filter(([name, p]) => name !== choice && p > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([name, p]) => `${name} ${percent(p)}`);
  return { choice, share: Number.isFinite(share) ? percent(share) : null, others };
}

// The route the turn's cell resolves to, against the tier's base route. Null outside `on`, or before a turn has a tier.
function activityRouteText(configured, view) {
  const config = shownConfig(configured, view);
  if (config.activityRouting !== 'on' || !view.tier) return null;
  const cell = `${view.tier}${view.activity ? ` + ${view.activity}` : ''}`;
  const route = resolveRoute(config, view.tier, view.activity ?? null);
  const base = resolveRoute(config, view.tier);
  return sameRoute(route, base)
    ? `${cell} → ${routeName(config, route)} (base)`
    : `${cell} → ${routeName(config, route)}   (override)   base: ${routeName(config, base)}`;
}

// Reasons that only say the route stayed: on an override cell they leave out why it is not the tier's base route.
const STAYED = ['ready', 'same-tier', 'no-advice', 'uncertain', 'downgrade-held'];

// The Now tab's Why. In `on`, an activity move, or a stay on an override cell, says the cell plainly: "coding at low
// runs on Sonnet 5.6 · high", or for a move to no activity "low runs on its base route, Haiku 5.5 · high".
// Every other decision keeps its reason: a refusal, a hold or a tier move says more than the cell.
export function whyText(configured, view) {
  const config = shownConfig(configured, view);
  const reason = REASONS[view.reason] ?? view.reason ?? 'ready';
  if (config.activityRouting !== 'on' || !view.tier) return reason;
  const activity = view.activity ?? null;
  const route = resolveRoute(config, view.tier, activity);
  const override = activity !== null && !sameRoute(route, resolveRoute(config, view.tier));
  const moved = view.reason === 'activity-up' || view.reason === 'activity-down';
  if (!moved && !(override && STAYED.includes(view.reason ?? 'ready'))) return reason;
  // A held move keeps the route in use, which a routing mode may have moved off this cell's route: say only why.
  const runs =
    routeSpec(config, route).id === view.selectedModel && (route.effort === null || route.effort === view.effort);
  if (!moved && view.selectedModel && !runs) return reason;
  return activity
    ? `${activity} at ${view.tier} runs on ${routeName(config, route)}`
    : `${view.tier} runs on its base route, ${routeName(config, route)}`;
}

// The activity lines of /router without a UI surface: "Activity: ops (81%)" and the resolved route. None in `off`.
export function activityDetailLines(config, view) {
  if (config.activityRouting === 'off') return [];
  const reading = activityReading(view);
  const route = activityRouteText(config, view);
  const label = view.goal || view.taskPhase ? 'Goal' : 'Activity';
  return [
    `${label}: ${reading ? `${reading.choice}${reading.share ? ` (${reading.share})` : ''}` : 'none yet'}`,
    ...(view.taskPhase ? [`Phase: ${view.taskPhase}`, `Route activity: ${view.activity ?? 'base'}`] : []),
    ...(route ? [`Route: ${route}`] : []),
  ];
}

// The tool agreement kept across sessions, for `/router` without a surface. The view holds the store as last read.
export function storeAgreementLine(view) {
  const { agreement, focus } = storeSummary(readStore(view.activityStore));
  const share = ({ matched, total }) => `${matched} of ${total}`;
  if (!agreement.total) return 'Tool compatibility across sessions: no labelled turns yet';
  const all = `${share(agreement)} turns (${percent(agreement.matched / agreement.total)})`;
  const code = focus.total > 0 ? ` · code/ops/explore ${share(focus)} (${percent(focus.matched / focus.total)})` : '';
  return `Tool compatibility across sessions (not accuracy): ${all}${code}`;
}

// The classifier's last checked-in activity probe, or null when none was run on the model it is configured with.
export const probeOf = (config, id) => {
  const probe = PROBE_RESULTS[id];
  return probe && probe.model === config.classifiers[id]?.model ? probe : null;
};

// The classifier's last checked-in activity probe, "activity probe 70/70 · p95 299 ms · Oct 10", or null when none
// was run on the model it is configured with.
export function probeText(config, id) {
  const probe = probeOf(config, id);
  if (!probe) return null;
  const day = new Date(`${probe.date}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  return `activity probe ${probe.correct}/${probe.probes} · p95 ${probe.p95Ms} ms · ${day}`;
}

// "$6.40"; signed for a difference or a part: "−$1.84", "+$0.47", "$0.00".
export const usd = (value) => `$${Math.abs(value).toFixed(2)}`;
export const signedUsd = (value) => (value === 0 ? '$0.00' : `${value < 0 ? '−' : '+'}${usd(value)}`);

export const yourModel = (view) => routeLabel(view.nativeModel, view.nativeEffort);
const replyCount = (n, what = 'replies') => `${n} ${n === 1 ? what.replace(/ies$/, 'y') : what}`;

// A usage record with the running turns' replies (view.usageLive) added, which every readout counts: the band, the
// pane and /router show the same replies at the same moment.
export const liveUsage = (view, record) => withReplies(readUsage(record), view.usageLive ?? []);
// This session's routed replies, the running turns' included.
export const sessionUsage = (view, now) => summarize(liveUsage(view, view.usageSession), periodRange('session', now));

// The models a session's replies were priced against, when they are not the one `/model` selects now: after a
// `/model` change the record keeps each reply against the model selected when it ran. Null when they are.
export function recordedModels(config, view, summary) {
  const ids = Object.keys(summary.yours ?? {});
  if (!ids.length || (ids.length === 1 && ids[0] === modelSpec(config, view.nativeModel)?.id)) return null;
  return ids.map(modelName).join(', ');
}
// The model a session's replies were priced against: the one /model selects now, with its effort, or the models the
// record kept them against.
export const comparedModel = (config, view, summary) => recordedModels(config, view, summary) ?? yourModel(view);

// What the cost is compared with, the same word on the band, the pane and /router: the one model the main replies
// were priced against (the one `/model` selected when they ran), else `unrouted` (after a `/model` change, or with
// subagents, which are priced against Claude Code's pick).
export const UNROUTED = 'unrouted';
export function baselineName(view, summary, cost) {
  const ids = Object.keys(summary.yours ?? {});
  const id = ids.length ? ids[0] : view.nativeModel;
  return cost.agents || cost.consultUsd || ids.length > 1 || !id ? UNROUTED : modelName(id);
}
// Under EARLY_REPLIES main replies one model switch and its cache write can decide the difference: "9 replies so far".
export const repliesText = (cost) =>
  `${replyCount(cost.replies)}${cost.early && cost.diffUsd !== null ? ' so far' : ''}`;
export const EARLY_NOTE = 'one model switch can still move this a lot';

// Cache rebuilds cost more than the cheaper models saved: the switches lost money.
export const switchesLost = (r) => r.switchUsd > 0 && r.switchUsd > -r.cheaperUsd;

// The `/router` lines without a surface, in the band's and pane's words and numbers: the plan windows, then this
// session's cost with its subagents against no routing.
// "3 of 20 replies have no comparison", or "no reply has a comparison" when none has.
export const uncomparedText = (cost) =>
  cost.uncomparedReplies === cost.replies
    ? 'no reply has a comparison'
    : `${cost.uncomparedReplies} of ${cost.replies} replies have no comparison`;

// Preflight skips are activity even though they cost nothing. A call stopped by Skip already counts as asked.
export const hasConsultActivity = (summary) =>
  Boolean(summary?.asked || Object.values(summary?.skipped ?? {}).some((n) => n > 0));

export function savingsLine(config, view, usage, now) {
  const cost = sessionCost(config, view, usage, now);
  const plan = cost.limits.map((l) => `${l.label} ${l.percent}%`).join(' · ');
  const accounts = accountRows(config, view.quota, now).map(accountText).join(' · ');
  const lines = [...(plan ? [`Plan: ${plan}`] : []), ...(accounts ? [`Plan accounts: ${accounts}`] : [])];
  const other = [
    cost.agents > 0 ? `agents ${usd(cost.agentUsd)}` : null,
    cost.consultActive ? `consultant ${usd(cost.consultUsd)}` : null,
    cost.pings ? `keep-warm ${usd(cost.pingUsd)}` : null,
  ].filter(Boolean);
  if (!cost.replies && !other.length) return [...lines, 'Session: no routed replies yet'].join('\n');
  const split = other.length ? ` (main ${usd(cost.mainUsd)} + ${other.join(' + ')})` : '';
  const credits = cost.creditsUsd ? ` · credits ${costText(cost.creditsUsd, cost.billing)}` : '';
  const versus =
    cost.diffUsd !== null
      ? ` · ${diffText(cost.diffUsd, cost.baseUsd)} vs ${baselineName(view, sessionUsage(view, now), cost)} ${costText(cost.baseUsd, cost.billing)}`
      : cost.effortOnly
        ? ` · effort ${cost.effortMix.map(([effort, n]) => `${effort} ${n}`).join(' · ')}`
        : ` · ${uncomparedText(cost)}`;
  lines.push(
    `Session: ${costText(cost.totalUsd, cost.billing)} ${API_ESTIMATE}${split}${credits}${versus} · ${repliesText(cost)}`,
  );
  return lines.join('\n');
}

export const GATEWAY_SETTINGS = 'v0.8 gateway settings remain · see /router';
// Why routing is unavailable, as the band and the pane say it: they show the gateway cleanup themselves.
export const unavailableReason = (view) =>
  view.error === GATEWAY_SETTINGS ? 'v0.8 gateway settings remain' : (view.error ?? 'unknown error');
export const GATEWAY_CLEANUP = [
  'Remove from settings.json, then restart: model jev-router[1m], its modelPicker row,',
  'env.ANTHROPIC_BASE_URL for 127.0.0.1:43170, env.CLAUDE_CODE_GATEWAY_HINT_HEADERS,',
  'and a statusLine that runs the router scripts/statusline.mjs.',
];

export function formatTokens(value) {
  if (!Number.isFinite(value)) return 'unknown';
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1000) return `${(value / 1000).toFixed(1)}K`;
  return String(Math.round(value));
}

export function bar(value, maximum, width = 16) {
  if (!Number.isFinite(value) || !(maximum > 0))
    return { text: 'unknown', percent: null, tone: /** @type {import('./ui/tokens.mjs').Tone} */ ('muted') };
  const fraction = Math.max(0, value / maximum);
  const filled = Math.min(width, Math.round(fraction * width));
  return {
    text: `${'█'.repeat(filled)}${'░'.repeat(width - filled)}`,
    percent: Math.round(fraction * 100),
    tone: /** @type {import('./ui/tokens.mjs').Tone} */ (
      fraction > 0.8 ? 'danger' : fraction > 0.6 ? 'warning' : 'success'
    ),
  };
}

export function usageMetrics(config, view, usage) {
  const model = view.actualModel ?? view.selectedModel ?? view.nativeModel;
  // The model's own entry: a fallback stand-in or a session model no route runs has no cell.
  const spec = modelSpec(config, model);
  const window = spec?.contextWindow ?? null;
  const observed = Number.isFinite(usage?.context?.tokens) ? usage.context.tokens : null;
  const candidates = [view.contextTokens, observed === null ? null : observed + (view.outputTokens ?? 0)].filter(
    (value) => Number.isFinite(value),
  );
  const nextContext = candidates.length ? Math.max(...candidates) : null;
  const reuse = view.inputTokens > 0 && Number.isFinite(view.cacheRead) ? view.cacheRead / view.inputTokens : null;
  const rates = spec && ratesAt(spec, view.inputTokens ?? 0);
  const cacheBenefit =
    rates && Number.isFinite(view.cacheRead) ? ((rates.input - rates.cacheRead) * view.cacheRead) / 1e6 : null;
  return {
    window,
    observed,
    nextContext,
    reuse,
    cacheBenefit,
    contextBar: bar(nextContext, window),
    cacheBar: {
      ...bar(reuse, 1),
      tone: /** @type {import('./ui/tokens.mjs').Tone} */ (
        reuse === null ? 'muted' : reuse >= 0.6 ? 'success' : reuse >= 0.2 ? 'warning' : 'muted'
      ),
    },
  };
}

// Scaled from the lowest to the highest reading: a long session's inputs sit close together, and a scale from zero
// draws them all as full blocks. Equal readings draw a flat middle line.
export function sparkline(values) {
  if (!values.length || !values.every(Number.isFinite)) return 'no history yet';
  const symbols = '▁▂▃▄▅▆▇█';
  const minimum = Math.min(...values);
  const span = Math.max(...values) - minimum;
  return values.map((value) => symbols[span > 0 ? Math.round(((value - minimum) / span) * 7) : 3]).join('');
}

// "Haiku" for Haiku 5.5, "GLM Flash" for GLM 5.3 Flash, "Kimi Pro" for Kimi K3.1 Pro: a model's name without its
// version, for the pins and the Routes grid, where the tier's place already tells models apart.
export const shortModelName = (id) =>
  modelName(id)
    .split(' ')
    .filter((word) => !/^[A-Za-z]?\d+(\.\d+)*$/.test(word))
    .join(' ');
// A route as a pin labels it, "Haiku·high"; a model without efforts shows its name alone.
export function shortRoute(config, route) {
  const model = config.models[route.model];
  if (!model) return route.model;
  const effort = model.efforts.length ? (route.effort ?? 'session') : null;
  return `${shortModelName(model.id)}${effort ? `·${effort}` : ''}`;
}

// "Opus 5.6 · medium": a route as a card names it, in the words the editor's Selects show; "inherit" where it leaves
// the effort to the session, and no effort on a model without efforts. `short` names the family alone, "Opus ·
// medium", as a graphical pin and the band's pin Select do.
export function cardRoute(config, route, { short = false } = {}) {
  const model = config.models[route.model];
  if (!model) return route.model;
  // A name that is all version, with nothing left once the numbers go, keeps them.
  const name = (short && shortModelName(model.id)) || modelName(model.id);
  return `${name}${model.efforts.length ? ` · ${route.effort ?? 'inherit'}` : ''}`;
}

// A tier as signal-strength bars, "▂▄▆" for medium: the band and pane draw the tier this way, never as a word, so the
// only "low" or "high" beside a model is its effort.
const METER = '▂▄▆█';
export const tierBars = (tier) => METER.slice(0, TIERS.indexOf(tier) + 1);

// What a pin button says it runs. The table engine runs the tier's configured route in every routing mode, so the label
// names it. Auto reads no route table: a pin sets only the demand and the cheapest capable model is chosen when the turn
// runs, so no label can name one in advance. There the terminal shows the bars alone and a card names the tier.
export const pinShort = (config, tier) =>
  config.routingEngine === 'auto' ? '' : shortRoute(config, resolveRoute(config, tier));
export const pinCard = (config, tier) =>
  config.routingEngine === 'auto'
    ? `${tier[0]?.toUpperCase()}${tier.slice(1)} tier`
    : cardRoute(config, resolveRoute(config, tier), { short: true });

// All amounts price observed tokens at configured rates, irrespective of the billing product.
export const costText = (value, _billing) => `≈${usd(value)}`;
export const API_ESTIMATE = 'API estimate';
// "−$1.76 (−19%)", or "+$2.48 (×5.0)" past double; one format for every difference against no routing.
export function diffText(diff, base) {
  const share = base > 0 ? Math.round((diff / base) * 100) : 0;
  if (share > 100) return `${signedUsd(diff)} (×${((base + diff) / base).toFixed(1)})`;
  return `${signedUsd(diff)}${share ? ` (${share < 0 ? '−' : '+'}${Math.abs(share)}%)` : ''}`;
}

// A gauge of `cells` cells for a fraction 0–1: [filled, empty].
export function gaugeCells(fraction, cells) {
  // Anything above zero lights one cell, so a small reading never reads as empty.
  const lit = Number.isFinite(fraction) && fraction > 0 ? Math.max(1, Math.round(fraction * cells)) : 0;
  const filled = Math.min(cells, lit);
  return ['▰'.repeat(filled), '▱'.repeat(cells - filled)];
}
// This session's cost with its subagents and plan windows (costs.mjs periodCost).
export function sessionCost(config, view, usage, now) {
  const consult = consultSummary(view.consultSession);
  return {
    ...periodCost(config, {
      summary: sessionUsage(view, now),
      agents: summarizeSubagents(readSubagentStore(view.subagentSession), { from: null, to: null }),
      consult,
      usage,
    }),
    consultActive: hasConsultActivity(consult),
  };
}

// The classifier's state as the pane's title line says it: a warning with the error or the missing credential, or the
// classifier ready with its last latency. Null latency (NaN included) is left out.
export function classifierState(config, view) {
  const error = view.error ?? missingCredentials(config, view, config.classifier);
  if (error) return { tone: /** @type {const} */ ('warning'), text: classifierStatus(config, error) };
  const latency = Number.isFinite(view.adviceMs) ? ` · ${view.adviceMs} ms` : '';
  return { tone: /** @type {const} */ ('success'), text: `${classifierLabel(config)} ready${latency}` };
}
