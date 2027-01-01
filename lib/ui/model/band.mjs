import { activeClassifier, TIERS } from '../../config.mjs';
import { resetText } from '../../costs.mjs';
import { fileText } from '../../decisions.mjs';
import {
  API_ESTIMATE,
  baselineName,
  classifierLabel,
  classifierStatus,
  classifierWarns,
  costText,
  diffText,
  modeLever,
  modelName,
  NOT_A_TIER_REASON,
  percentPair,
  pinCard,
  pinShort,
  reasonActivity,
  reasonNamesActivity,
  repliesText,
  routingModeOf,
  sessionCost,
  sessionUsage,
  shortReason,
  tierBars,
  unavailableReason,
  usageMetrics,
  usd,
} from '../../display.mjs';
import { heldCause } from '../../holds.mjs';
import { PASS_WHY } from '../../subagents.mjs';
import { isRouting, reportedFallback } from '../../view.mjs';
import { limitTone, modelTone, savingTone } from '../tokens.mjs';
import {
  adviceButtonOf,
  advicePanelOf,
  CONSULT_MARK,
  consultationOf,
  consultModel,
  consultMoney,
  consultSeconds,
  consultTrigger,
} from './consultant.mjs';

// Groups on a row sit apart by space alone: the meter, colours and glyphs already separate them.
export const SEPARATOR = '   ';
// Cells in the band's gauges: the context window and a plan window.
const CONTEXT_CELLS = 5;
const PLAN_CELLS = 8;
// The tier meter's bars, as many cells wide as it is drawn on the terminal.
const METER_CELLS = 4;
// The pin Select's "no pin" choice.
export const NO_PIN = 'none';
/** The "no pin" choice's words: what the Select offers with no pin, and how to drop a pending one. */
export const noPinLabel = (pending) => (pending ? 'No pin' : 'Pin to a tier');

/**
 * One piece of a band segment: what it says and what it means, never how a surface draws it. A terminal maps `tone` to
 * a colour and `gauge` and `meter` to glyphs; a graphical surface draws the same as theme colours, a figure and an Svg.
 * @typedef {object} Part
 * @property {string} [text]
 * @property {import('../tokens.mjs').Tone} [tone] what the text means
 * @property {boolean} [dim] secondary text
 * @property {'semibold'} [weight]
 * @property {boolean} [italic]
 * @property {boolean} [chip] drawn as a label on a ground
 * @property {number} [gauge] a gauge at this percent, `cells` wide on the terminal
 * @property {number} [cells]
 * @property {import('../tokens.mjs').Tier | 'off' | 'pending'} [meter] the tier meter: lit to the tier, off, or working
 * @property {object} [button] a Button's props
 * @property {number} [priority] 0 never drops
 */

export const part = (text, props = {}) => ({ text, ...props });
export const dim = (text) => part(text, { dim: true });
export const button = (props) => ({ button: props });
const gauge = (percent, cells, tone) => ({ gauge: percent, cells, tone });
// `priority` 0 never drops; higher numbers drop first when the band is narrow. `right` segments sit at the row's end.
export const segment = (priority, ...parts) => ({ priority, parts: parts.flat().filter(Boolean) });
export const right = (seg) => ({ ...seg, right: true });
// The columns a part takes on the terminal, which both surfaces fit the band by. A Button is its label in `[ ` and ` ]`
// unless it is plain.
const partWidth = (p) =>
  p.meter
    ? METER_CELLS
    : p.gauge !== undefined
      ? p.cells
      : p.button
        ? p.button.label.length + (p.button.plain ? 0 : 4)
        : p.text.length;
export const partsWidth = (parts) => parts.reduce((n, p) => n + partWidth(p), 0);
export const lineWidth = (segments, separator) =>
  segments.reduce((sum, s, i) => sum + (i ? separator.length : 0) + partsWidth(s.parts), 0);

// The fewest cells of a cut sentence that still say what is wrong: "⚠ Jev: no…".
const KEPT_CELLS = 10;

// Drops the highest-priority segments and parts, later ones first on a tie, until the line fits `columns`. If the
// priority-0 segments alone are too wide, the later ones go too, and the first is cut with an ellipsis: Ink would
// otherwise shrink every Text in the row and garble it. A `keep` segment holds an action: it stays while cutting the
// first segment makes room for it and still says KEPT_CELLS. A width that is not a finite number fits everything.
export function fitSegments(segments, columns, separator = SEPARATOR) {
  if (!Number.isFinite(columns)) return segments;
  const kept = [...segments];
  while (lineWidth(kept, separator) > columns) {
    /** @type {{ priority: number, i: number, j?: number } | null} */
    let drop = null;
    for (const [i, s] of kept.entries()) {
      for (const [j, p] of s.parts.entries()) {
        if (p.priority > 0 && (!drop || p.priority >= drop.priority)) drop = { priority: p.priority, i, j };
      }
      if (kept.length > 1 && s.priority > 0 && (!drop || s.priority >= drop.priority))
        drop = { priority: s.priority, i };
    }
    const dropped = drop;
    if (dropped?.j !== undefined)
      kept[dropped.i] = { ...kept[dropped.i], parts: kept[dropped.i].parts.filter((_, j) => j !== dropped.j) };
    else if (dropped) kept.splice(dropped.i, 1);
    else {
      const spare = kept.findLastIndex((s, i) => i > 0 && !s.keep);
      const room = lineWidth(kept, separator) - columns + KEPT_CELLS;
      if (spare > 0) kept.splice(spare, 1);
      else if (kept.length > 1 && !kept[0].parts.some((p) => p.text?.length >= room)) kept.pop();
      else break;
    }
  }
  const overflow = lineWidth(kept, separator) - columns;
  if (overflow > 0 && kept.length) {
    const parts = [...kept[0].parts];
    const last = parts.findLastIndex((p) => p.text?.length > overflow);
    if (last >= 0) parts[last] = { ...parts[last], text: `${parts[last].text.slice(0, -overflow - 1)}…` };
    kept[0] = { ...kept[0], parts };
  }
  return kept;
}

// Signal-strength bars: lit up to the tier, dim above it, or all dim when off.
const meter = (tier) => ({ meter: tier ?? 'off' });

// The classifier is working: every bar in the accent tone.
const pendingMeter = () => ({ meter: 'pending' });

// "Haiku 5.5 · high", the model in bold so the eye finds it first.
const routeParts = (model, effort) => [
  part(modelName(model), { weight: 'semibold' }),
  effort === null || effort === undefined ? null : part(` · ${effort}`),
];

// A pending pin is what the person just asked for. Where a narrow terminal band cannot hold it beside the route, the
// pin's name goes first, then the route's effort, then the route: all after every optional reading. Behind a warning
// Set up goes, as the pane offers it too. A graphical band shows the pin in its Select, so there nothing gives way.
const YIELD = { pinName: 0.75, effort: 0.5, setUp: 0.25, route: 0.25, fallback: 0.1 };

// The band's route: the meter or ring, the model and effort, then `tail`.
function routeSegment(yields, mark, model, effort, ...tail) {
  const [name, effortPart] = routeParts(model, effort);
  return segment(
    yields ? YIELD.route : 0,
    mark,
    part(' '),
    name,
    yields && effortPart ? { ...effortPart, priority: YIELD.effort } : effortPart,
    ...tail,
  );
}

// "Jev 93% ≥ 90%": the classifier's support for the switch the policy weighed, against the bar it set.
export function supportText(config, estimate) {
  if (!Number.isFinite(estimate?.threshold)) return null;
  const mass = Number.isFinite(estimate.upgradeMass) ? estimate.upgradeMass : estimate.downgradeMass;
  if (!Number.isFinite(mass)) return null;
  const [shown, bar] = percentPair(mass, estimate.threshold);
  return `${classifierLabel(config)} ${shown} ${mass >= estimate.threshold ? '≥' : '<'} ${bar}`;
}

// The routing mode as a chip, balanced included, so the band always says which one routes: "cost", or "cost effort
// only" when the mode kept the model. A setup in use takes the chip by name, with the mode beside it when the setup did
// not set it.
function modeChip(config, view) {
  const { mode, source } = routingModeOf(view);
  const lever = modeLever(config, view);
  const beside = view.setup && source !== 'setup' && (mode !== 'balanced' || source === 'session') ? mode : null;
  return segment(
    5,
    part(` ${view.setup ?? mode} `, { chip: true, tone: 'muted' }),
    beside ? dim(` ${beside}`) : null,
    lever ? dim(` ${lever}`) : null,
  );
}

// The profile as a chip, only when it is not ~/.claude/router.json, so a second account or a proxy launch says which
// file routes it. It drops before the engine and mode chips; the pane's profile line names the full path.
function profileChip(config) {
  return config.profileLabel ? segment(6, part(` ${config.profileLabel} `, { chip: true, tone: 'muted' })) : null;
}

// The engine as a chip, only when it is not the table default: the route row otherwise reads the same for all three.
// It drops before the reason and the route when the band is narrow.
function engineChip(config) {
  const engine = config.routingEngine ?? 'table';
  return engine === 'table' ? null : segment(5, part(` ${engine} `, { chip: true, tone: 'accent' }));
}

// The profile, engine and mode chips, in the band's order; the ones not shown are null.
const chips = (config, view) => [profileChip(config), engineChip(config), modeChip(config, view)];

// Context fill and the last reply's cache reuse, kept at the row's end so they stay in one place turn after turn.
function gauges(config, view, usage) {
  const metrics = usageMetrics(config, view, usage);
  const out = [];
  if (metrics.contextBar.percent !== null) {
    const { percent, tone } = metrics.contextBar;
    out.push(right(segment(3, dim('ctx '), gauge(percent, CONTEXT_CELLS, tone), part(` ${percent}%`, { tone }))));
  }
  if (metrics.cacheBar.percent !== null)
    out.push(
      right(
        segment(4, dim('cache '), part(`${metrics.cacheBar.percent}%`, { tone: metrics.cacheBar.tone }), dim(' last')),
      ),
    );
  return out;
}

function effortSegment(view) {
  return view.pendingEffort
    ? segment(
        0,
        part(`→ ${modelName(view.pendingEffort.id)} ${view.pendingEffort.effort} cache ${view.pendingEffort.cache}`, {
          tone: 'accent',
        }),
      )
    : null;
}

function pendingPinSegment(config, view, actions, graphical) {
  if (!view.pendingPin) return null;
  const tone = /** @type {const} */ (`tier:${view.pendingPin}`);
  const name = pinShort(config, view.pendingPin);
  return {
    ...segment(
      0,
      part('⏵ next ', { tone: 'accent' }),
      part(tierBars(view.pendingPin), { tone }),
      part(name && ` ${name}`, { tone, ...(graphical ? {} : { priority: YIELD.pinName }) }),
      part(' '),
      button({ key: 'band-unpin', label: '✕', plain: true, onPress: actions.unpin }),
    ),
    keep: !graphical,
  };
}

const refusalSegment = (reason) =>
  ['effort-unavailable', 'history-incompatible'].includes(reason)
    ? segment(0, part(shortReason(reason), { tone: 'warning' }))
    : null;

function consultingSegments(config, waiting, actions, now, graphical) {
  return [
    segment(
      0,
      part(`${CONSULT_MARK} consulting `, { tone: 'accent' }),
      part(consultModel(config, waiting.model), { weight: 'semibold', tone: modelTone(waiting.model) }),
      waiting.effort == null ? null : { ...part(` · ${waiting.effort}`), priority: 3 },
      { ...dim(`  ${consultTrigger(waiting.trigger)} ·`), priority: 2 },
      { ...dim(` ${consultSeconds(now - waiting.startedAt)}`), priority: 1 },
      typeof actions.consultantSkip === 'function'
        ? [part('  '), button({ key: 'consultant-skip', label: 'Skip', onPress: actions.consultantSkip })]
        : null,
      graphical ? null : { ...dim(' · esc stops the prompt'), priority: 4 },
    ),
  ];
}

// The terminal band keeps Set up as long as the warning beside it can still be read.
const setUpSegment = (actions, graphical, yields) => ({
  ...segment(
    yields ? YIELD.setUp : 0,
    button({ key: 'band-key', label: 'Set up', variant: 'primary', onPress: actions.key }),
  ),
  keep: !graphical,
});

// No Turn on: `/router on` is refused while the model routes itself.
const selfRoutedSegments = (native) => [
  segment(0, dim('○ '), native()),
  segment(1, dim('routing off · model routes itself')),
];

// Turn on shares the first segment, which never drops and whose cut keeps buttons whole, so the band's one way back on
// survives any width.
const manualSegments = (view, native, actions) =>
  [
    segment(
      0,
      dim('○ '),
      native(),
      part(' '),
      button({ key: 'band-auto', label: 'Turn on', variant: 'primary', onPress: () => actions.mode('auto') }),
    ),
    segment(1, dim(`routing off${view.reason === 'model selected manually' ? ' · /model' : ''}`)),
    view.reason === NOT_A_TIER_REASON ? segment(2, dim('not a routing tier')) : null,
  ].filter(Boolean);

export function bandSegments(config, view, usage, actions, now, graphical = false) {
  if (view.consulting) return consultingSegments(config, view.consulting, actions, now, graphical);
  const native = () => routeParts(view.nativeModel, view.nativeEffort);
  if (view.phase === 'unavailable')
    return [
      segment(
        0,
        part('✕ ', { tone: 'danger' }),
        native(),
        part(' '),
        button({ key: 'band-fix', label: 'Fix', onPress: actions.open }),
      ),
      segment(1, part('routing unavailable', { tone: 'danger' })),
      segment(3, part(unavailableReason(view), { tone: 'danger', dim: true })),
    ];
  if (view.selfRouted) return selfRoutedSegments(native);
  if (view.mode === 'manual') return manualSegments(view, native, actions);
  if (view.phase === 'choosing')
    return [
      segment(0, pendingMeter(), dim(' choosing…')),
      segment(3, dim(`${classifierLabel(config)} ≤ ${activeClassifier(config).timeoutMs / 1000} s`)),
    ];
  const effort = effortSegment(view);
  const refusal = refusalSegment(view.reason);
  const pin = pendingPinSegment(config, view, actions, graphical);
  const yields = Boolean(pin) && !graphical;
  if (!view.tier && view.phase === 'ready' && !view.actualModel)
    return [
      refusal,
      effort,
      routeSegment(yields, meter(null), view.nativeModel, view.nativeEffort),
      segment(1, dim('ready')),
      pin,
      ...chips(config, view),
    ].filter(Boolean);
  const fallback = reportedFallback(view);
  const main = routeSegment(
    yields,
    view.tier ? meter(view.tier) : dim('○'),
    view.actualModel ?? view.selectedModel ?? view.nativeModel,
    fallback ? null : view.effort,
    fallback ? part(' fallback', { tone: 'warning' }) : null,
  );
  const activityText = view.goal
    ? `${view.goal}${view.taskPhase ? ` / ${view.taskPhase}` : ''}${view.activity && view.activity !== view.goal ? ` → ${view.activity}` : ''}`
    : view.activity;
  const activity =
    activityText &&
    config.activityRouting !== 'off' &&
    ((view.goal && (view.taskPhase || view.goal !== view.activity)) || !reasonNamesActivity(view.reason))
      ? segment(2, part(activityText, { tone: 'activity', italic: true }))
      : null;
  // A model held out names who holds it and until when, where the reason alone says it failed.
  const held = view.reason === 'model-held' ? heldCause(config, view, now) : null;
  const reason = segment(1, dim(held ? `↷ ${held}` : shortReason(view.reason, reasonActivity(config, view))));
  // The warning leads and the route yields: when the band is narrow, what to fix matters more than the model kept.
  if (classifierWarns(view.error))
    return [
      segment(0, part(`⚠ ${classifierStatus(config, view.error)}`, { tone: 'warning' })),
      view.error === 'missing-key' || view.error === 'missing-account'
        ? setUpSegment(actions, graphical, yields)
        : segment(2, button({ key: 'band-fix', label: 'Details', onPress: actions.open })),
      refusal,
      effort,
      { ...main, priority: 1 },
      pin,
      refusal ? null : { ...reason, priority: 3 },
    ].filter(Boolean);
  const support = supportText(config, view.estimate);
  // The policy's price for the switch it weighed: mostly the prompt cache the other model must write.
  const switchUsd = view.estimate?.taxUsd;
  return [
    refusal,
    effort,
    main,
    activity,
    pin,
    refusal ? null : reason,
    ...chips(config, view),
    support ? segment(6, dim(support)) : null,
    Number.isFinite(switchUsd) && switchUsd >= 0.005 ? segment(6, dim(`switch ≈ ${usd(switchUsd)}`)) : null,
    ...gauges(config, view, usage),
  ].filter(Boolean);
}

// The states that keep today's first row on a narrow terminal: each already says one thing and offers its way out.
const keepsItsRow = (view) =>
  Boolean(view.consulting) ||
  view.mode === 'manual' ||
  view.phase === 'unavailable' ||
  view.phase === 'choosing' ||
  classifierWarns(view.error) ||
  (!view.tier && view.phase === 'ready' && !view.actualModel);

// The 5h window once it warns. The weekly one is left to the status line.
function hotWindow(config, view, usage, now) {
  const { limits } = sessionCost(config, view, usage, now);
  const limit = limits.find((one) => one.kind === 'five_hour' && limitTone(one.percent) !== 'success');
  return limit ? { ...segment(0, part(`5h ${limit.percent}%`, { tone: limitTone(limit.percent) })), keep: true } : null;
}

// "▂▄▆█ Sonnet 5.6·high ↑": the route and which way it moved. A model the router did not choose freely, a fallback or
// what runs while another is held out, has "!" before its name at any width, where the cut never reaches it.
function narrowRoute(view, yields) {
  const fallback = reportedFallback(view);
  const glyph = /^[↑↓!]/u.exec(shortReason(view.reason))?.[0];
  const arrow = glyph === '!' ? null : glyph;
  return segment(
    yields ? YIELD.route : 0,
    view.tier ? meter(view.tier) : dim('○'),
    part(' '),
    ...(fallback || glyph === '!' ? [part('!', { tone: 'warning' }), part(' ')] : []),
    part(modelName(view.actualModel ?? view.selectedModel ?? view.nativeModel), { weight: 'semibold' }),
    fallback || !view.effort ? null : { ...part(`·${view.effort}`), priority: 2 },
    arrow ? { ...dim(` ${arrow}`), priority: 3 } : null,
  );
}

/**
 * The one row of a narrow terminal's band: the route, then only what changes what the person does next: a change they
 * asked for, a fallback, the 5h window from its warning and how many agents run.
 */
export function narrowSegments(config, view, usage, actions, now, agents = []) {
  const extras = [
    hotWindow(config, view, usage, now),
    agents.length ? segment(1, dim(`${agents.length} agent${agents.length === 1 ? '' : 's'}`)) : null,
  ];
  if (keepsItsRow(view)) {
    const row = bandSegments(config, view, usage, actions, now).filter((s) => !s.right);
    return [...row, ...extras].filter(Boolean);
  }
  const pin = pendingPinSegment(config, view, actions, false);
  return [
    refusalSegment(view.reason),
    effortSegment(view),
    narrowRoute(view, Boolean(pin)),
    reportedFallback(view) ? segment(YIELD.fallback, part('fallback', { tone: 'warning' })) : null,
    pin,
    ...extras,
  ].filter(Boolean);
}

// The second row: the plan windows on a Claude plan, then this session's cost with its subagents, and how it compares
// with your /model (or `unrouted` with subagents):
// "plan 5h ▰▰▰▱▱▱▱▱ 37% ↻17:00   7d 62%   session ≈$7.60 API estimate   −$1.76 (−19%) vs Sonnet 5.6   24 replies".
// An effort-only profile shows its effort mix instead of a saving. When the band is narrow the reset time, the
// counts and the words go first; the 5h window and the session total stay.
export function sessionSegments(config, view, usage, now) {
  const cost = sessionCost(config, view, usage, now);
  const out = [];
  for (const limit of cost.limits) {
    const tone = limitTone(limit.percent);
    if (limit.kind === 'five_hour') {
      const reset = resetText(limit.resetsAt, now);
      out.push(
        segment(
          0,
          dim('plan 5h '),
          gauge(limit.percent, PLAN_CELLS, tone),
          part(` ${limit.percent}%`, { tone }),
          reset ? { ...dim(` ↻${reset}`), priority: 4 } : null,
        ),
      );
    } else out.push(segment(3, dim(`${limit.label} `), part(`${limit.percent}%`, { tone })));
  }
  if (!isRouting(view)) return out.filter(Boolean);
  if (!cost.replies && !cost.agents && !cost.consultActive)
    return [...out, segment(2, dim('session · no replies yet'))].filter(Boolean);
  out.push(
    segment(0, dim('session '), part(costText(cost.totalUsd, cost.billing), { weight: 'semibold' }), {
      ...dim(` ${API_ESTIMATE}`),
      priority: 5,
    }),
  );
  if (cost.billing === 'mixed') out.push(segment(1, part(`credits ${costText(cost.creditsUsd, cost.billing)}`)));
  if (cost.effortOnly && cost.effortMix.length)
    out.push(segment(2, dim('effort '), part(cost.effortMix.map(([effort, n]) => `${effort} ${n}`).join(' · '))));
  else if (cost.diffUsd !== null)
    out.push(
      segment(
        1,
        part(diffText(cost.diffUsd, cost.baseUsd), {
          weight: 'semibold',
          ...(cost.diffUsd ? { tone: savingTone(cost.diffUsd) } : {}),
        }),
        dim(` vs ${baselineName(view, sessionUsage(view, now), cost)}`),
      ),
    );
  else if (cost.uncomparedReplies)
    out.push(
      segment(
        2,
        dim(
          cost.uncomparedReplies === cost.replies
            ? 'not compared'
            : `${cost.uncomparedReplies} of ${cost.replies} not compared`,
        ),
      ),
    );
  out.push(
    segment(
      6,
      dim(`${repliesText(cost)}${cost.agents > 0 ? ` · ${cost.agents} agent${cost.agents === 1 ? '' : 's'}` : ''}`),
    ),
  );
  return out.filter(Boolean);
}

// The route line under a turn: "▂▄▆█ Sonnet 5.6 · high  ↓ cheaper fits  code  Jev 93% ≥ 90%", the band's words for the
// route that ran. Narrow, the support goes first, then the activity, then the reason; the route stays.
const routeAdviceButton = (line, consultantAdvice) =>
  line.consult?.outcome === 'advice' && typeof consultantAdvice === 'function'
    ? adviceButtonOf(line.consult.id, line.advice, line.adviceOpen, () => consultantAdvice(line.consult.id))
    : null;

export const routeAdviceOf = (config, line, consultantAdvice = null) =>
  advicePanelOf(config, line.advice, routeAdviceButton(line, consultantAdvice));

export function routeLineSegments(config, line, consultantAdvice = null) {
  const route = [line.tier ? meter(line.tier) : dim('○'), part(' '), ...routeParts(line.model, line.effort)];
  const consult = line.consult?.outcome ? line.consult : null;
  const reason = dim(shortReason(line.reason, line.reasonActivity));
  const support = supportText(config, line.estimate);
  const activity =
    line.activity && config.activityRouting !== 'off' && !reasonNamesActivity(line.reason) ? line.activity : null;
  const work = activity ? segment(2, part(activity, { tone: 'activity', italic: true })) : null;
  if (!consult)
    return [segment(0, route), segment(1, reason), work, support ? segment(3, dim(support)) : null].filter(Boolean);
  const { model, result, tone } = consultationOf(config, consult);
  const advised = consult.outcome === 'advice';
  const toggle = advised && !line.adviceOpen ? routeAdviceButton(line, consultantAdvice) : null;
  const advice = toggle
    ? button({ ...toggle, label: `${CONSULT_MARK} advice`, plain: true })
    : part(`${CONSULT_MARK}${advised ? ' advice' : ''}`, { tone });
  const suffix = advised
    ? [
        advice,
        { ...part(` from ${model}`), priority: 3 },
        Number.isFinite(consult.usd) ? { ...dim(` ${consultMoney(consult.usd)}`), priority: 4 } : null,
        part(` · ${result}`, { tone }),
      ]
    : [advice, part(` ${result}`, { tone })];
  // Keep the advice button beside the model even when the optional readings no longer fit.
  return [segment(0, route, part(SEPARATOR), suffix), work, advised ? null : segment(3, reason)].filter(Boolean);
}

// A subagent's model and how it was chosen: "agent ■ Haiku 5.5  ↓ from Sonnet 5.6 (Claude Code’s pick)". The square is
// filled when the router moved it off Claude Code's pick, as the Usage tab's squares show it. A band too narrow for the
// reason keeps the name. That a file was sent for it stays at any width, in fewer words, and alone in the narrowest.
// Without its record (routing off, or the router reloaded since the spawn) only the mode is known: a subagent's model is
// chosen once, at spawn, and never changes between its steps.
export function agentParts(config, agent, columns) {
  if (!agent)
    return [
      dim(
        config.subagentRouting === 'on'
          ? 'agent · model chosen at spawn'
          : 'agent · keeps its own model (subagent routing off)',
      ),
    ];
  const moved = Boolean(!agent.pass && agent.move);
  const name = part(`${moved ? '■' : '□'} ${modelName(agent.routedModel)}`, {
    weight: 'semibold',
    tone: modelTone(agent.routedModel),
  });
  const glyph = { up: '↑', down: '↓' }[agent.move] ?? '↕';
  const why = agent.pass
    ? `= Claude Code’s pick: ${PASS_WHY[agent.pass]}`
    : moved
      ? `${glyph} from ${modelName(agent.coreModel)} (Claude Code’s pick)`
      : agent.choice === 'core'
        ? `= Claude Code’s pick: ${agent.failed ? 'classifier did not answer' : 'the router sent no model'}`
        : '= Claude Code’s pick, kept by the router';
  const file = agent.brief ? [dim(`  ${fileText(agent.brief, agent.briefChars, agent.briefDigestChars)}`)] : [];
  const parts = [dim('agent '), name, dim(`  ${why}`)];
  const fits = (shown) => !Number.isFinite(columns) || partsWidth(shown) <= columns;
  if (agent.brief !== 'sent') return [[...parts, ...file], parts].find(fits) ?? parts.slice(0, 2);
  const note = dim('  file sent');
  const head = parts.slice(0, 2);
  return (
    [
      [...parts, ...file],
      [...parts, note],
      [...head, note],
      [name, note],
    ].find(fits) ?? [dim('file sent')]
  );
}

// Most agents the band lists before it says how many more.
export const MAX_AGENT_ROWS = 3;
// The longest task description a row carries; the rest is cut with an ellipsis.
const AGENT_TASK_CELLS = 24;
// The Back control of an agent's band, and the room it takes with the gap after it.
export const BACK_LABEL = '◂ main';
export const BACK_CELLS = BACK_LABEL.length + SEPARATOR.length;

const taskText = (text) => (text.length > AGENT_TASK_CELLS ? `${text.slice(0, AGENT_TASK_CELLS - 1)}…` : text);

// One running agent as a row's label: "▸ ■ Haiku 5.5 Explore · retry usages ●". The square is filled when the router
// moved the agent off Claude Code's pick, as the Usage tab's squares show it; the dot says it is running. `detail` is how
// much is said: the task and model, the model, or the type alone.
function agentLabel(row, detail) {
  const { record } = row;
  const moved = Boolean(record && !record.pass && record.move);
  const model =
    record?.routedModel && detail !== 'type' ? `${moved ? '■' : '□'} ${modelName(record.routedModel)} ` : '';
  const task = detail === 'full' && row.description ? ` · ${taskText(row.description)}` : '';
  return `▸ ${model}${row.type}${task} ●`;
}

/**
 * The band's agents row: "agents 2   ▸ ■ Haiku 5.5 Explore · retry usages ●   ▸ □ Sonnet 5.6 general-purpose ●". One
 * Button per agent, up to MAX_AGENT_ROWS, then "+N". A row too wide for `columns` says less (the model, then the type
 * alone), then lists the first agent and the count, then only the count. No running agent, no row.
 * @param {{ id: string, type: string, description?: string, record?: any }[]} rows the agents running, in order
 */
export function agentSegments(rows, columns, actions) {
  if (!rows.length) return [];
  const build = (detail, shown) =>
    [
      segment(0, dim(`agents ${rows.length}`)),
      ...rows.slice(0, shown).map((row) =>
        segment(
          0,
          button({
            key: `band-agent-${row.id}`,
            label: agentLabel(row, detail),
            plain: true,
            onPress: () => actions.viewAgent(row.id),
          }),
        ),
      ),
      rows.length > shown ? segment(0, dim(`+${rows.length - shown}`)) : null,
    ].filter(Boolean);
  const fits = (segments) => !Number.isFinite(columns) || lineWidth(segments, SEPARATOR) <= columns;
  const details = ['full', 'model', 'type'];
  const listed = [Math.min(rows.length, MAX_AGENT_ROWS), 1];
  for (const shown of new Set(listed))
    for (const detail of details) {
      const segments = build(detail, shown);
      if (fits(segments)) return segments;
    }
  return [segment(0, dim(`agents ${rows.length}`))];
}

/**
 * What the renderers read of the config and view: whether the second row shows, whether routing is on, the pin Select's
 * data and the model each tier's pin runs.
 */
export function bandPlan(config, view) {
  return {
    detail: Boolean(view.bandDetail),
    routing: !view.consulting && isRouting(view),
    pin: view.consulting ? null : pinOf(config, view),
    pinNames: Object.fromEntries(TIERS.map((tier) => [tier, pinShort(config, tier)])),
  };
}

/**
 * The pin Select's data, or null where no pin is offered: not while routing is off, unavailable or choosing, nor while
 * the classifier needs a fix.
 * @returns {{ value: string, options: { value: string, label: string }[] } | null}
 */
export function pinOf(config, view) {
  if (!isRouting(view) || view.phase === 'choosing' || classifierWarns(view.error)) return null;
  const pending = view.pendingPin;
  return {
    value: pending ?? NO_PIN,
    options: [
      { value: NO_PIN, label: noPinLabel(pending) },
      ...TIERS.map((tier) => ({ value: tier, label: pinCard(config, tier) })),
    ],
  };
}
