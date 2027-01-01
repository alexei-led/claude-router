// The Now tab's model: what runs next and why, what the plan and the session cost, and how full the context is. The
// model holds the readings as text, numbers and tones; the terminal draws it as rows and the graphical surfaces as cards.

import { ACTIVITIES, EFFORT_POLICIES, effortFirst, resolveRoute, sameRoute, TIERS } from '../../config.mjs';
import { resetText } from '../../costs.mjs';
import {
  API_ESTIMATE,
  activityReading,
  baselineName,
  classifierLabel,
  comparedModel,
  costText,
  diffText,
  EARLY_NOTE,
  formatTokens,
  liveUsage,
  modeLever,
  percent,
  percentPair,
  pinCard,
  pinShort,
  reasonActivity,
  repliesText,
  routeLabel,
  routeName,
  routingModeOf,
  sessionCost,
  sessionUsage,
  shortReason,
  shownConfig,
  signedUsd,
  switchesLost,
  tierBars,
  uncomparedText,
  usageMetrics,
  usd,
  whyText,
} from '../../display.mjs';
import { heldRows, heldWhy } from '../../holds.mjs';
import { modeSourceName } from '../../modes.mjs';
import { accountRows } from '../../quota.mjs';
import { modelSpec } from '../../savings.mjs';
import { reportedFallback } from '../../view.mjs';
import { limitTone, savingTone } from '../tokens.mjs';
import { NO_PIN, noPinLabel } from './band.mjs';
import { decisionsOf } from './decisions.mjs';
import { plural, sentence, sinceText } from './format.mjs';

const dollars = (value) => (Number.isFinite(value) ? usd(value) : 'not reported');
const contextSuffix = (metrics) =>
  Number.isFinite(metrics.nextContext)
    ? `~${formatTokens(metrics.nextContext)} / ${formatTokens(metrics.window)}`
    : 'no reading yet';

// "Jev 93% ≥ 90% · switch ≈ $0.48": the support for the switch the policy weighed against the bar it set, and the switch
// cost. Null without a reading.
function supportText(label, estimate) {
  if (!Number.isFinite(estimate?.threshold)) return null;
  const mass = Number.isFinite(estimate.upgradeMass) ? estimate.upgradeMass : estimate.downgradeMass;
  const cost = Number.isFinite(estimate.taxUsd) ? ` · switch ≈ ${usd(estimate.taxUsd)}` : '';
  if (!Number.isFinite(mass)) return `${label} needs ${percent(estimate.threshold)}${cost}`;
  const [gave, needs] = percentPair(mass, estimate.threshold);
  return `${label} ${gave} ${mass >= estimate.threshold ? '≥' : '<'} ${needs}${cost}`;
}

/**
 * @typedef {object} NextPin one per tier, low to high
 * @property {string} tier
 * @property {string} route the route it runs, as a card names it
 * @property {string | null} reading a card's: `current` on the tier that runs now, then the support
 *
 * @typedef {object} NextOffModel NEXT TURN with routing off or unavailable: only the model, a note and what pinning needs.
 * @property {'off' | 'unavailable'} state
 * @property {string} label the model and effort that run
 * @property {import('./format.mjs').Words} note
 * @property {import('./format.mjs').Words} pin why pinning is not offered
 *
 * @typedef {object} NextRoutedModel NEXT TURN with routing on.
 * @property {'routed'} state
 * @property {import('./format.mjs').Words} heading
 * @property {string | null} billing
 * @property {string[]} explanation
 * @property {NextAction | null} details
 * @property {string[]} candidates
 * @property {string | null} pendingEffort
 * @property {NextAction[]} efforts
 * @property {string} label the model and effort that run
 * @property {string | null} tier
 * @property {{ choice: string, isActivity: boolean, share: string | null, other: string | null } | null} reading
 * @property {string | null} phase
 * @property {string | null} why
 * @property {string | null} support
 * @property {string | null} override
 * @property {{ name: string, from: import('./format.mjs').Words, clear: string | null } | null} mode
 * @property {import('./format.mjs').Words} pinHead what the pin row offers and the model that runs now
 * @property {import('./format.mjs').Words} pinNote where a model no tier routes to is chosen
 * @property {NextPin[]} pins
 * @property {PinControl} pinControl the pins as one Select: no pin, then one per tier, low to high
 * @property {string | null} pendingPin
 * @property {string} firstTurn a card's line before the first routed turn
 * @property {(tier: string) => void} pick pins the next turn; the pending pin again unpins
 *
 * @typedef {{ key: string, label: string, hotkey?: string, press: () => void }} NextAction
 *
 * @typedef {object} PinControl
 * @property {'pin'} key
 * @property {string} value the pending pin's tier, or NO_PIN
 * @property {{ value: string, label: string }[]} options
 * @property {(value: string) => void} pick a tier pins the next turn; NO_PIN unpins
 * @property {string} text the pending pin's route, or `none`, where a surface has no Select
 *
 * @typedef {NextOffModel | NextRoutedModel} NextModel
 *
 * @typedef {object} Against a part's difference against no routing
 * @property {number} usd
 * @property {string} text
 * @property {import('../tokens.mjs').Tone | null} tone null when it is zero
 * @property {string} versus
 *
 * @typedef {object} SessionModel SESSION: one total with the subagents, the difference, the parts on one scale.
 * @property {string} head
 * @property {number} running
 * @property {boolean} bandDetail
 * @property {() => void} toggleDetail
 * @property {import('./format.mjs').Words} detailToggle the band's second row, on and off
 * @property {boolean} priced
 * @property {import('./format.mjs').Words | null} empty
 * @property {any} strip the session's replies as cells by tier
 * @property {number | null} since
 * @property {string} total
 * @property {string} billing
 * @property {() => void} usage
 * @property {{ usd: number, text: string, tone: import('../tokens.mjs').Tone, versus: string, of: string } | null} diff
 * @property {string | null} note
 * @property {number} scale
 * @property {{ name: string, title: string, usd: number, amount: string, against: Against | null }[]} parts
 * @property {[string, number][]} effortMix
 * @property {boolean} lost
 * @property {() => void} policy
 *
 * @typedef {object} ContextModel CONTEXT: the window's fill, the cache reuse, and what is behind Details.
 * @property {number | null} fill
 * @property {import('../tokens.mjs').Tone} fillTone
 * @property {string} suffix
 * @property {import('./format.mjs').Words} empty
 * @property {{ tone: import('../tokens.mjs').Tone, last: { figure: string, words: string } | null, session: { figure: string, words: string } | null, empty: import('./format.mjs').Words }} cache
 * @property {{ open: boolean, toggle: () => void, readings: { terminal: string[], graphical: string }, input: import('./format.mjs').Words, history: number[], tiers: string[], chart: { points: number[], labels: string[], alt: string, tone: import('../tokens.mjs').Tone } | null, range: import('./format.mjs').Words | null, empty: import('./format.mjs').Words, estimatesHead: import('./format.mjs').Words, estimates: [string, string][] }} detail
 *
 * @typedef {object} HeldOutModel HELD OUT: what routing skips while it is held, drawn only then.
 * @property {import('./format.mjs').Words} note
 * @property {{ name: string, text: string, covers: string | null, release: { key: string, label: string, press: () => void } }[]} rows
 *   one per held account or model: who, why and until when, the models it covers, and the Release that ends it
 * @property {import('./format.mjs').Words} footer where chains are set and where holds are listed
 *
 * @typedef {object} NowModel The Now tab: what runs next, the plan, the session and the context.
 * @property {NextModel} next
 * @property {HeldOutModel | null} held
 * @property {import('./decisions.mjs').DecisionsModel | null} decisions
 * @property {{ label: string, percent: number, tone: import('../tokens.mjs').Tone, reset: string | null }[]} plan
 * @property {(ReturnType<typeof accountRows>[number] & { tone: import('../tokens.mjs').Tone })[]} accounts
 * @property {SessionModel} session
 * @property {ContextModel} context
 */
/**
 * @param {import('./frame.mjs').PaneContext} ctx
 * @returns {NowModel}
 */
export function nowOf({ config, view, usage, actions, now }) {
  const cost = sessionCost(config, view, usage, now);
  return {
    next: nextOf(config, view, actions),
    held: heldOf(config, view, actions, now),
    decisions: decisionsOf(config, view.decisionRows, view, actions),
    plan: cost.limits.map((limit) => ({
      label: limit.label,
      percent: limit.percent,
      tone: limitTone(limit.percent),
      reset: resetText(limit.resetsAt, now),
    })),
    accounts: accountRows(config, view.quota, now).map((row) => ({
      ...row,
      tone: limitTone(row.percent ?? 0),
    })),
    session: sessionOf(config, view, cost, actions, now),
    context: contextOf(config, view, usage, actions, now),
  };
}

const pressureText = (value) =>
  Array.isArray(value) ? ` · plan pressure: ${value.join(', ')}` : value ? ' · plan pressure' : '';

// Candidate rows are assessments, not a second ranking. A missing rating is not a rejection.
function candidateText(row) {
  const labels = [row.target && 'target', row.incumbent && 'incumbent', ...row.reasons].filter(Boolean);
  return [
    `${row.model}@${row.effort ?? 'session'}`,
    row.capability ?? 'unrated',
    row.provisional && row.capability != null ? 'policy prior' : null,
    row.billing ?? 'billing unknown',
    ...(row.medianMs === undefined
      ? []
      : [Number.isFinite(row.medianMs) ? `${Math.round(row.medianMs)} ms median` : 'speed unknown']),
    labels.join(', ') || 'eligible',
  ]
    .filter((value) => value !== null)
    .join(' · ');
}

function assessmentOf(config, view, actions) {
  const data = view.routeSnapshot;
  if (!data || data.engine !== config.routingEngine || view.phase !== 'routed')
    return { explanation: [], details: null, candidates: [] };
  const shadow = data.engine === 'shadow';
  const target = shadow ? 'Shadow · Auto target' : 'Auto target';
  const targetReason =
    effortFirst(config) &&
    ![
      ...EFFORT_POLICIES,
      'escalation',
      'escalation-unknown',
      'escalation-exhausted',
      'prefer-plan',
      'plan-equivalent',
      'credit-gap',
      'quality-headroom',
      'plan-pressure',
    ].includes(data.targetReason)
      ? null
      : data.targetReason;
  const reason = EFFORT_POLICIES.includes(targetReason) ? 'preferred route' : targetReason;
  const explanation = [
    [`${target} ${data.route ?? 'none'}`, reason, data.outcome].filter(Boolean).join(' · '),
    `Demand ${data.demand}${data.requirement !== data.demand ? ` · required ${data.requirement}` : ''} · target capability ${data.capability ?? 'unknown'}`,
    `Dwell ${data.dwellSkipped ? 'skipped, plan account full' : data.dwellAllowed ? 'met' : 'waiting'} · checkpoint gate ${data.checkpoint}${pressureText(data.planPressure)}`,
  ];
  if (shadow)
    explanation.push(data.serve ? `Auto would serve ${data.serve} · ${data.move}` : `Auto move: ${data.move}`);
  const open = view.routeDetails;
  const candidates = open ? data.candidates.map(candidateText) : [];
  if (open && data.omitted) candidates.push(`+${data.omitted} more routes not shown`);
  return {
    explanation,
    candidates,
    details: data.candidates.length
      ? {
          key: 'route-details',
          label: open ? 'Hide candidates' : 'Candidates',
          hotkey: 'd',
          press: actions.routeDetails,
        }
      : null,
  };
}

function effortControls(view, actions) {
  const pending = view.pendingEffort;
  const efforts = [
    { key: 'effort-down', label: '−', press: () => actions.effort('down') },
    { key: 'effort-up', label: '+', press: () => actions.effort('up') },
    ...(pending ? [{ key: 'effort-cancel', label: 'Cancel', press: () => actions.effort('cancel') }] : []),
  ];
  return {
    efforts,
    pendingEffort: pending ? `Next: ${routeLabel(pending.id, pending.effort)} · cache ${pending.cache}` : null,
  };
}

function routeHeading(config, view, current) {
  const table = view.routeSnapshot?.engine === 'shadow' && view.phase === 'routed';
  return {
    heading: reportedFallback(view)
      ? { terminal: 'REQUESTED ROUTE', graphical: 'Requested route' }
      : { terminal: 'CURRENT ROUTE', graphical: 'Current route' },
    label: routeLabel(current, view.effort),
    billing: [table ? 'Table' : null, modelSpec(config, current)?.billing].filter(Boolean).join(' · ') || null,
  };
}

// NEXT TURN with routing off: by the person's choice, or because the model routes itself.
/** @returns {NextModel} */
function offNext(view) {
  const label = routeLabel(view.nativeModel, view.nativeEffort);
  if (view.selfRouted)
    return {
      state: 'off',
      label,
      note: { terminal: 'routing off · model routes itself', graphical: 'Routing off · model routes itself' },
      pin: { terminal: 'needs another model', graphical: 'Pinning needs another model' },
    };
  return {
    state: 'off',
    label,
    note: { terminal: 'routing off · /model choice', graphical: 'Routing off · /model choice' },
    pin: { terminal: 'needs routing on (o)', graphical: 'Pinning needs routing on' },
  };
}

// NEXT TURN. With routing off or unavailable only the model applies: no tier, activity or reason from an earlier turn.
/** @returns {NextModel} */
function nextOf(config, view, actions) {
  const unavailable = view.phase === 'unavailable';
  const current = view.selectedModel ?? view.nativeModel;
  if (unavailable)
    return {
      state: 'unavailable',
      label: routeLabel(view.nativeModel, view.nativeEffort),
      note: { terminal: 'routing unavailable · Claude’s model', graphical: 'Routing unavailable · Claude’s model' },
      pin: { terminal: 'needs routing', graphical: 'Pinning needs routing' },
    };
  if (view.mode !== 'auto') return offNext(view);
  const mode = config.activityRouting;
  const reading = mode === 'off' ? null : activityReading(view);
  const shown = shownConfig(config, view);
  const base = view.tier ? resolveRoute(shown, view.tier) : null;
  const override =
    config.routingEngine !== 'auto' &&
    mode === 'on' &&
    view.activity &&
    base &&
    !sameRoute(resolveRoute(shown, view.tier, view.activity), base);
  const { mode: routingMode, source } = routingModeOf(view);
  const from = modeSourceName(routingModeOf(view));
  const lever = modeLever(config, view);
  const pending = view.pendingPin ?? null;
  const consulted = view.reason === 'consulted';
  const supportOf = (tier) => {
    const support = view.probabilities?.[tier];
    return Number.isFinite(support) ? percent(support) : null;
  };
  return {
    state: 'routed',
    ...routeHeading(config, view, current),
    ...assessmentOf(config, view, actions),
    ...effortControls(view, actions),
    tier: view.tier ?? null,
    reading: reading && {
      choice: reading.choice,
      isActivity: ACTIVITIES.includes(reading.choice),
      share: reading.share || null,
      other: reading.others[0] ?? null,
    },
    phase: view.taskPhase ? `phase ${view.taskPhase} · route activity ${view.activity ?? 'base'}` : null,
    why:
      heldWhy(config, view) ??
      (consulted ? whyText(config, view) : view.reason ? shortReason(view.reason, reasonActivity(config, view)) : null),
    support: supportText(classifierLabel(config), view.estimate),
    override: override ? `${consulted ? '' : `${whyText(config, view)} · `}tier route ${routeName(shown, base)}` : null,
    mode:
      routingMode !== 'balanced' || source === 'session' || source === 'setup'
        ? {
            name: routingMode,
            from: {
              terminal: `from ${from}${lever ? ` · ${lever} on this tier` : ''}`,
              graphical: `${sentence(routingMode)} mode from ${from}${lever ? ` · ${lever} on this tier` : ''}`,
            },
            clear: source === 'session' ? '/router mode default clears it' : null,
          }
        : null,
    // Pins choose a tier, not a model.
    pinHead: {
      terminal: 'Pin tier',
      graphical: 'Pin next turn to a tier',
    },
    pinNote: {
      terminal: 'other models: /model, with routing off',
      graphical: 'Other models: /model, with routing off',
    },
    // The graphical pins, one per tier, low to high: the route it runs and the classifier's support on the last turn.
    pins: TIERS.map((tier) => ({
      tier,
      // A card names the model's family and the effort, as the Routes cards word them.
      route: pinCard(config, tier),
      // `current` on the tier that runs now, then the support; null with neither.
      reading: [tier === view.tier ? 'current' : null, supportOf(tier)].filter(Boolean).join(' · ') || null,
    })),
    // The terminal's pins as one Select: no pin first, then each tier named by its bars, its route and its support, the
    // tier that runs now marked.
    pinControl: {
      key: 'pin',
      value: pending ?? NO_PIN,
      options: [
        { value: NO_PIN, label: noPinLabel(pending) },
        ...TIERS.map((tier) => ({
          value: tier,
          label: `${tier === view.tier ? '▶ ' : ''}${tierBars(tier)} ${pinShort(config, tier)} ${supportOf(tier) ?? '—'}`,
        })),
      ],
      pick: (value) => (value === NO_PIN ? actions.unpin() : actions.pin(value)),
      text: pending ? [tierBars(pending), pinShort(config, pending)].filter(Boolean).join(' ') : 'none',
    },
    pendingPin: pending,
    // A card's line before the first routed turn, where the terminal shows none.
    firstTurn: 'No routed turn yet — the first reply sets the route.',
    // A press pins the next turn; pressing the pending pin again unpins it.
    pick: (tier) => (view.pendingPin === tier ? actions.unpin() : actions.pin(tier)),
  };
}

// HELD OUT: one row per hold in force, with its Release. Null while nothing is held. A hold outlives routing being off,
// so it stays here to be released.
/** @returns {HeldOutModel | null} */
function heldOf(config, view, actions, now) {
  const rows = heldRows(config, view.holds, now);
  if (!rows.length) return null;
  // A probed account is tried before it is back, so the note cannot promise otherwise.
  const until = rows.some((row) => row.probe) ? 'until back or the next try' : 'until they are back';
  return {
    note: { terminal: `routing skips these ${until}`, graphical: `Routing skips these ${until}` },
    rows: rows.map((row) => ({
      name: row.name,
      text: [row.text, row.probe].filter(Boolean).join(' · '),
      covers: row.covers.length ? row.covers.join(', ') : null,
      release: {
        key: `release-${row.scope}-${row.key}`,
        label: 'Release',
        press: () => actions.release(row.scope, row.key),
      },
    })),
    footer: {
      terminal: 'chains: router.json → fallbacks · /router holds',
      graphical: 'Fallback chains are set in router.json → fallbacks. /router holds lists what is held.',
    },
  };
}

// The session's empty states: no reply carries a price, or no reply yet.
const UNPRICED_SESSION = { terminal: 'no priced replies: cost unknown', graphical: 'No priced replies: cost unknown' };
const EMPTY_SESSION = { terminal: 'no replies yet', graphical: 'No routed replies yet' };

// The estimate's billing product is context, never evidence of an invoice or measured quota use.
function billingWords(cost) {
  if (cost.billing === 'plan') return `${API_ESTIMATE} · plan quota, not a charge`;
  if (cost.billing === 'mixed') return `${API_ESTIMATE} · credits ${costText(cost.creditsUsd, cost.billing)}`;
  return `${API_ESTIMATE} · configured rates, not an invoice`;
}

// SESSION: one total with the subagents, the difference against no routing, the main thread and the subagents on one
// scale, then the replies by tier.
function sessionOf(config, view, cost, actions, now) {
  const since = liveUsage(view, view.usageSession).since;
  const switches = sessionUsage(view, now).switches;
  const switchCount = switches.tier + switches.activity;
  const head = [
    Number.isFinite(since) ? `since ${sinceText(since, now)}` : null,
    cost.replies ? plural(cost.replies, 'reply', 'replies') : null,
    cost.agents ? plural(cost.agents, 'agent') : null,
    switchCount ? plural(switchCount, 'switch', 'switches') : null,
  ].filter(Boolean);
  const compared = cost.diffUsd !== null;
  const r = cost.readout;
  const priced = Boolean(cost.replies || cost.agents || cost.consultActive);
  // A part's difference against no routing, and what it is measured against.
  const against = (diff, versus) =>
    diff === null ? null : { usd: diff, text: signedUsd(diff), tone: diff ? savingTone(diff) : null, versus };
  return {
    head: head.join(' · '),
    running: view.subagentsRunning ?? 0,
    bandDetail: Boolean(view.bandDetail),
    toggleDetail: actions.toggleDetail,
    // The band's second row, on and off: the terminal's SESSION line names the band's rows, a card the setting.
    detailToggle: view.bandDetail
      ? { terminal: 'band: 1 row', graphical: 'Hide session row in band' }
      : { terminal: 'band: 2 rows', graphical: 'Show session row in band' },
    // Replies without a list price reach the strip but not the usage record: the tiers still show, the cost cannot.
    priced,
    empty: priced ? null : view.strip?.cells?.length ? UNPRICED_SESSION : EMPTY_SESSION,
    strip: view.strip,
    since,
    total: costText(cost.totalUsd, cost.billing),
    billing: billingWords(cost),
    usage: () => actions.usageFor('session'),
    diff: compared
      ? {
          usd: cost.diffUsd,
          text: diffText(cost.diffUsd, cost.baseUsd),
          tone: savingTone(cost.diffUsd),
          versus: baselineName(view, sessionUsage(view, now), cost),
          of: costText(cost.baseUsd, cost.billing),
        }
      : null,
    note: compared
      ? cost.early
        ? `${repliesText(cost)}: ${EARLY_NOTE}`
        : null
      : cost.effortOnly
        ? 'effort routing on one model: no saving is estimated'
        : cost.uncomparedReplies
          ? `${uncomparedText(cost)}: no saving shown`
          : null,
    scale: Math.max(cost.mainUsd, cost.agentUsd, cost.consultUsd, cost.pingUsd),
    parts: [
      {
        name: 'main',
        title: 'Main',
        usd: cost.mainUsd,
        amount: costText(cost.mainUsd, cost.billing),
        against: against(
          compared && cost.replies ? cost.mainDiff : null,
          comparedModel(config, view, sessionUsage(view, now)),
        ),
      },
      ...(cost.agents
        ? [
            {
              name: 'agents',
              title: 'Agents',
              usd: cost.agentUsd,
              amount: costText(cost.agentUsd, cost.billing),
              against: against(compared ? cost.agentDiff : null, 'their picks'),
            },
          ]
        : []),
      ...(cost.consultActive
        ? [
            {
              name: 'advice',
              title: 'Advice',
              usd: cost.consultUsd,
              amount: costText(cost.consultUsd, cost.billing),
              against: against(compared ? cost.consultUsd : null, 'unrouted'),
            },
          ]
        : []),
      ...(cost.pings
        ? [
            {
              name: 'keep-warm',
              title: 'Keep-warm',
              usd: cost.pingUsd,
              amount: costText(cost.pingUsd, cost.billing),
              against: against(compared ? cost.pingUsd : null, 'unrouted'),
            },
          ]
        : []),
    ],
    effortMix: cost.effortOnly ? cost.effortMix : [],
    lost: Boolean(cost.comparable && !r.early && switchesLost(r)),
    policy: () => actions.tab('policy'),
  };
}

// Behind Context's Details: Claude's readings of the last reply, and the input per reply as a trend from the oldest
// reply to the latest, with its range.
function detailOf(observed, view, history, actions, comparison, metrics) {
  const low = formatTokens(Math.min(...history));
  const high = formatTokens(Math.max(...history));
  const replies = `last ${plural(history.length, 'reply', 'replies')}`;
  const tokens = (value) => formatTokens(value);
  return {
    open: Boolean(view.usageDetail),
    toggle: actions.usageDetail,
    readings: {
      terminal: [
        `context observed ${tokens(observed)} · estimated ${tokens(view.contextTokens)}`,
        `cache read ${tokens(view.cacheRead)} · written ${tokens(view.cacheWrite)} tokens`,
        `output ${tokens(view.outputTokens)} tokens on the last reply`,
      ],
      graphical: `Observed ${tokens(observed)} · estimated ${tokens(view.contextTokens)} · cache read ${tokens(view.cacheRead)} · written ${tokens(view.cacheWrite)} · output ${tokens(view.outputTokens)} tokens`,
    },
    input: { terminal: `INPUT PER REPLY · ${replies} · lowest to highest`, graphical: `Input per reply · ${replies}` },
    // The input per reply and the tier each reply ran on, oldest first.
    history,
    tiers: view.tiers ?? [],
    chart: history.length
      ? {
          points: history,
          labels: ['Oldest', 'Latest'],
          alt: `Input per reply over the ${replies}: ${low} to ${high} tokens`,
          tone: /** @type {import('../tokens.mjs').Tone} */ ('accent'),
        }
      : null,
    range: history.length ? { terminal: `${low} … ${high}`, graphical: `${low} lowest · ${high} highest` } : null,
    empty: { terminal: 'no replies yet', graphical: 'No replies yet' },
    estimatesHead: { terminal: 'ESTIMATES · configured API rates', graphical: 'Estimates · configured API rates' },
    // The estimates the last decision weighed, as label and value.
    estimates: /** @type {([string, string] | null)[]} */ ([
      ['Cache hits saved', dollars(metrics.cacheBenefit)],
      Number.isFinite(view.estimate?.taxUsd) ? ['Switch cost', dollars(view.estimate.taxUsd)] : null,
      ...(comparison
        ? [
            ['Compared tiers', `${comparison.incumbent} → ${comparison.candidate}`],
            ['Next-turn difference', `${signedUsd(comparison.minUsd)} to ${signedUsd(comparison.maxUsd)}`],
            ['Payback', comparison.paybackTurns === null ? 'none projected' : `${comparison.paybackTurns} later turns`],
          ]
        : []),
    ]).filter((one) => one !== null),
  };
}

// CONTEXT: the window's fill on the model that runs next, and the cache reuse of the last reply and of the session.
function contextOf(config, view, usage, actions, now) {
  const metrics = usageMetrics(config, view, usage);
  const session = sessionUsage(view, now).observed;
  const history = view.history ?? [];
  return {
    fill: metrics.contextBar.percent,
    fillTone: metrics.contextBar.tone,
    suffix: contextSuffix(metrics),
    empty: { terminal: 'no reading yet', graphical: 'No reading yet' },
    // The cache reuse of the last reply and of the session, each a figure and its words.
    cache: {
      tone: metrics.cacheBar.tone,
      last: metrics.cacheBar.percent === null ? null : { figure: `${metrics.cacheBar.percent}%`, words: 'last reply' },
      session: session.inputTokens
        ? { figure: percent(session.cacheReadTokens / session.inputTokens), words: 'session' }
        : null,
      empty: { terminal: 'no reply yet', graphical: 'No reply yet' },
    },
    detail: detailOf(metrics.observed, view, history, actions, view.comparison, metrics),
  };
}
