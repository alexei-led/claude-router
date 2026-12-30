// The Now tab as terminal rows: CURRENT ROUTE, NEXT TURN, RECENT DECISIONS, PLAN, SESSION, CONTEXT, each in a box from PANEL_COLUMNS
// and a run of lines under the pane below it, drawn from the model in ui/model/now.mjs. The colours are the ones the
// terminal has always drawn for each reading, derived here from the model's numbers.
import { gaugeCells, sparkline, tierBars } from '../../display.mjs';
import { CHIP_BACKGROUND, isFiniteNumber } from '../tokens.mjs';
import { clip, dimLines } from './wrap.mjs';

const SESSION_BAR = 16;
// A cost bar's label and its amount, before the bar.
const PART_LABEL = 8;
// An amount wider than this (≈$100.00 and up) widens the column for every row, so the bars stay in line.
const AMOUNT = 7;
const ESTIMATE_LABEL = 22;
// The tier meter's cells, its four bars at most, and the indent of what follows the route under it.
const METER_CELLS = 4;
const ROUTE_INDENT = '        ';
// The cells a decision's reason needs to say much: a narrower pane drops the duration, then the work, then cuts the
// route.
const REASON_CELLS = 12;
// A Release button: its label in `[ ` and ` ]`.
const RELEASE_CELLS = 'Release'.length + 4;

/**
 * @param {any} ui the terminal kit
 * @param {import('../model/now.mjs').NowModel} model
 * @param {{ columns: number | null, now: number }} opts
 */
export function terminalNow(ui, model, { columns, now }) {
  // Each section stacks full width: from PANEL_COLUMNS in a box, so its lines fit the box's inner width.
  const room = ui.inner(columns);
  return [
    ...ui.panel(columns, nextLines(ui, model.next, room)),
    ...(model.held ? ui.panel(columns, heldLines(ui, model.held, room)) : []),
    ...(model.decisions ? ui.panel(columns, decisionLines(ui, model.decisions, room)) : []),
    ...(model.plan.length || model.accounts.length ? ui.panel(columns, planLines(ui, model.plan, model.accounts)) : []),
    ...ui.panel(columns, sessionLines(ui, model.session, room, now)),
    ...ui.panel(columns, contextLines(ui, model.context), false),
  ];
}

/**
 * @param {any} ui
 * @param {import('../model/decisions.mjs').DecisionsModel} decisions
 * @param {number | null} columns the section's own columns
 */
// RECENT DECISIONS: a line per turn in columns (when, how long, the tier and route, the work, its requests, why) and a
// note under a turn lined up with its route. A narrow pane drops the duration first, then the work, then cuts the
// route; what would still wrap is cut at the pane's edge, so the block keeps one line per turn.
function decisionLines(ui, decisions, columns) {
  const { turns } = decisions;
  const widest = (label, key) => Math.max(label.length, ...turns.map((turn) => (turn[key] ?? '').length));
  const width = { took: widest('took', 'took'), route: widest('route', 'route'), work: widest('work', 'work') };
  width.calls = widest('calls', 'calls');
  const room = Number.isFinite(columns) ? /** @type {number} */ (columns) : Number.POSITIVE_INFINITY;
  // The cells before the reason with the duration and the work shown or not; a reason needs about a dozen to say much.
  const cells = (took, work) =>
    5 +
    2 +
    (took ? width.took + 2 : 0) +
    METER_CELLS +
    1 +
    width.route +
    2 +
    (work ? width.work + 2 : 0) +
    width.calls +
    2;
  const fits = (took, work) => cells(took, work) + REASON_CELLS <= room;
  const showTook = fits(true, true);
  const showWork = showTook || fits(false, true);
  width.route = Math.max(
    'route'.length,
    Math.min(width.route, room - (cells(showTook, showWork) - width.route) - REASON_CELLS),
  );
  const why = room - cells(showTook, showWork);
  const indent = ' '.repeat(5 + 2 + (showTook ? width.took + 2 : 0));
  const head = [
    'time ',
    showTook ? `  ${'took'.padEnd(width.took)}` : '',
    `  ${'route'.padEnd(METER_CELLS + 1 + width.route)}`,
    showWork ? `  ${'work'.padEnd(width.work)}` : '',
    `  ${'calls'.padStart(width.calls)}`,
    '  why',
  ].join('');
  const turnLine = (turn) =>
    ui.line(
      ui.dim(turn.time),
      showTook ? ui.dim(`  ${turn.took.padEnd(width.took)}`) : null,
      '  ',
      ui.tierMeter(turn.tier, turn.tier ? 'lit' : 'off'),
      ' '.repeat(METER_CELLS - (turn.tier ? tierBars(turn.tier).length : 1) + 1),
      clip(turn.route, width.route).padEnd(width.route),
      showWork ? '  ' : null,
      showWork ? (turn.work ? ui.activity(turn.work) : '') : null,
      showWork ? ' '.repeat(width.work - (turn.work ?? '').length) : null,
      `  ${turn.calls.padStart(width.calls)}  `,
      turn.whyTone ? ui.text(clip(turn.why, why), { color: ui.color(turn.whyTone) }) : clip(turn.why, why),
    );
  const noteLine = (note) => {
    const reserve = note.action ? note.action.label.length + 6 : 0;
    const leadIn = note.time ? note.time.padEnd(indent.length) : indent;
    const words = clip(
      note.text,
      room - leadIn.length - note.lead.length - (note.tier ? METER_CELLS + 2 : 1) - reserve,
    );
    return ui.line(
      note.time ? ui.dim(leadIn) : leadIn,
      note.tone ? ui.text(note.lead, { color: ui.color(note.tone) }) : ui.dim(note.lead),
      ' ',
      note.tier ? ui.bars(note.tier) : null,
      note.tier ? ' ' : null,
      ui.dim(words),
      note.action ? '  ' : null,
      note.action ? ui.Button(note.action) : null,
    );
  };
  return [
    ui.line(ui.head('RECENT DECISIONS'), decisions.summary ? ui.dim(`  ${decisions.summary}`) : null),
    ...(turns.some((turn) => !turn.standalone) ? [ui.dim(head)] : []),
    ...turns.flatMap((turn) => [...(turn.standalone ? [] : [turnLine(turn)]), ...turn.notes.map(noteLine)]),
    ui.dim(`${decisions.earlier ? `+${decisions.earlier} earlier · ` : ''}every row: ${decisions.more}`),
    ...decisions.advicePanels.map((panel) => ui.advice(panel, columns)),
  ];
}

/**
 * @param {any} ui
 * @param {import('../model/now.mjs').NextModel} next
 * @param {number | null} columns the section's own columns
 */
// NEXT TURN. With routing off or unavailable only the model applies: no tier, activity or reason from an earlier turn.
function nextLines(ui, next, columns) {
  const out = [ui.head(next.state === 'routed' ? ui.say(next.heading) : 'NEXT TURN')];
  if (next.state !== 'routed') return [...out, ...offLines(ui, next)];
  const { reading } = next;
  const parts = reading
    ? [
        // `uncertain` is an answer, not an activity: it applies none.
        reading.isActivity ? ui.activity(reading.choice) : ui.dim(reading.choice),
        reading.share ? ` ${reading.share}` : '',
        reading.other ? ui.dim(`  ${reading.other}`) : null,
      ]
    : null;
  // The reading moves under the route where the row would wrap: Ink would break the tier meter and the words apart.
  const width = columns ?? Number.POSITIVE_INFINITY;
  const activity = reading ? [reading.choice, reading.share].filter(Boolean).join(' ') : '';
  const readingWidth = activity.length + (reading?.other ? reading.other.length + 2 : 0);
  const phase = next.phase ? `  ${next.phase}` : '';
  const splitPhase = ROUTE_INDENT.length + readingWidth + phase.length > width;
  if (parts && phase && !splitPhase) parts.push(ui.dim(phase));
  const billing = next.billing ? ` · ${next.billing}` : '';
  const head = `  ${'█'.repeat(METER_CELLS)}  ${next.label}${billing}   `.length;
  const beside = head + readingWidth + (splitPhase ? 0 : phase.length) <= width;
  const support = next.support && next.why ? `   ${next.support}` : '';
  const splitSupport = ROUTE_INDENT.length + (next.why?.length ?? 0) + support.length > width;
  out.push(
    ui.line(
      '  ',
      ui.tierMeter(next.tier, next.tier ? 'lit' : 'off'),
      '  ',
      ui.text(next.label, { weight: 'semibold' }),
      billing ? ui.dim(billing) : null,
      parts && beside ? ui.line('   ', ...parts) : null,
    ),
    parts && !beside ? ui.line(ROUTE_INDENT, ...parts) : null,
    ...(splitPhase && next.phase ? dimLines(ui, ROUTE_INDENT + next.phase, columns) : []),
    next.why ? ui.line(ui.dim('  why   '), next.why, support && !splitSupport ? ui.dim(support) : null) : null,
    ...(splitSupport && support ? dimLines(ui, ROUTE_INDENT + next.support, columns) : []),
    ...(next.override ? dimLines(ui, `${ROUTE_INDENT}${next.override}`, columns) : []),
    next.mode
      ? ui.line(
          ui.dim('  mode  '),
          ui.text(` ${next.mode.name} `, { backgroundColor: CHIP_BACKGROUND, color: ui.color('primary') }),
          ui.dim(`  ${ui.say(next.mode.from)}`),
          next.mode.clear ? ui.dim(` · ${next.mode.clear}`) : null,
        )
      : null,
    ...(next.explanation.length ? [ui.head('WHY THIS ROUTE')] : []),
    ...next.explanation.flatMap((line) => dimLines(ui, `  ${line}`, columns)),
    ...(next.details
      ? [
          ui.line(
            '  ',
            ui.Button({
              key: next.details.key,
              label: next.details.label,
              hotkey: next.details.hotkey,
              onPress: next.details.press,
            }),
            ui.dim(' d'),
          ),
        ]
      : []),
    ...next.candidates.flatMap((line) => dimLines(ui, `  ${line}`, columns)),
    ui.head('NEXT TURN'),
    ...(next.pendingEffort ? dimLines(ui, `  ${next.pendingEffort}`, columns) : []),
    ui.line(
      ui.dim('  Effort    '),
      ...next.efforts.map(({ press, ...button }) => ui.Button({ ...button, onPress: press })),
    ),
    ...pinLines(ui, next, columns),
  );
  return out.filter(Boolean);
}

/**
 * @param {any} ui
 * @param {import('../model/now.mjs').NextOffModel} next
 */
// Routing off or unavailable: the model that runs, and why nothing else applies.
export function offLines(ui, next) {
  const unavailable = next.state === 'unavailable';
  return [
    ui.line(
      unavailable ? ui.text('  ✕ ', { color: ui.color('warning') }) : ui.dim('  ○ '),
      ui.text(next.label, { weight: 'semibold' }),
      ui.dim(`   ${ui.say(next.note)}`),
    ),
    ui.line(ui.dim('  pin   '), ui.dim(ui.say(next.pin))),
  ];
}

/**
 * @param {any} ui
 * @param {import('../model/now.mjs').NextRoutedModel} next
 * @param {number | null} columns
 */
// The pins as one dropdown under what they offer: a tier pins the next turn only, No pin drops a pending pin.
function pinLines(ui, next, columns) {
  return [
    ui.line(ui.dim(`  ${ui.say(next.pinHead)}  `), ui.select(next.pinControl)),
    ...dimLines(ui, `    ${ui.say(next.pinNote)}`, columns),
  ];
}

/**
 * @param {any} ui
 * @param {import('../model/now.mjs').HeldOutModel} held
 * @param {number | null} columns the section's own columns
 */
// HELD OUT: each hold with its cause and end, the models it covers and its Release, on the row's own line where it fits.
export function heldLines(ui, held, columns) {
  const out = [ui.line(ui.head('HELD OUT'), ui.dim(`  ${ui.say(held.note)}`))];
  for (const row of held.rows) {
    const release = ui.Button({ key: row.release.key, label: row.release.label, onPress: row.release.press });
    const beside = !isFiniteNumber(columns) || `  ${row.name}  ${row.text}  `.length + RELEASE_CELLS <= columns;
    out.push(
      ui.line(
        ui.text(`  ${row.name}`, { weight: 'semibold' }),
        ui.dim(`  ${row.text}`),
        beside ? '  ' : null,
        beside ? release : null,
      ),
    );
    if (row.covers) out.push(...dimLines(ui, `    covers ${row.covers}`, columns));
    if (!beside) out.push(ui.line('    ', release));
  }
  out.push(ui.dim(`  ${ui.say(held.footer)}`));
  return out;
}

/**
 * @param {any} ui
 * @param {import('../model/now.mjs').NowModel['plan']} plan
 * @param {import('../model/now.mjs').NowModel['accounts']} accounts
 */
// PLAN: Claude Code's plan windows, when it reports them, then one row per other plan account.
function planLines(ui, plan, accounts) {
  const width = Math.max(6, ...accounts.map((row) => row.label.length + 1));
  return [
    ui.line(ui.head('PLAN'), ui.dim(accounts.length ? '  plan usage' : '  Claude plan usage')),
    ...plan.map((limit) => {
      const [filled, empty] = gaugeCells(limit.percent / 100, 20);
      const color = ui.color(limit.tone);
      return ui.line(
        `  ${limit.label.padEnd(6)}`,
        ui.text(filled, { color }),
        ui.dim(empty),
        ui.text(` ${String(limit.percent).padStart(3)}%`, { color }),
        limit.reset ? ui.dim(`   resets ${limit.reset}`) : null,
      );
    }),
    ...accounts.map((row) => {
      const notes = [row.reset, row.age].filter(Boolean).join(' · ');
      const color = ui.color(row.tone);
      const [filled, empty] = gaugeCells((row.percent ?? 0) / 100, 20);
      return ui.line(
        `  ${row.label.padEnd(width)}`,
        ...(row.percent === null
          ? [ui.dim('unknown')]
          : [ui.text(filled, { color }), ui.dim(empty), ui.text(` ${String(row.percent).padStart(3)}%`, { color })]),
        notes ? ui.dim(`   ${notes}`) : null,
      );
    }),
  ];
}

/**
 * @param {any} ui
 * @param {import('../model/now.mjs').SessionModel} session
 * @param {number | null} columns the section's own columns
 * @param {number} now
 */
// SESSION: one total with the subagents, the difference against no routing, the main thread and the subagents as bars
// on one scale, then the replies by tier.
function sessionLines(ui, session, columns, now) {
  const strip = ui.stripRows(session.strip, { columns, now, since: session.since });
  const out = [
    ui.line(
      ui.head('SESSION'),
      session.head ? ui.dim(`  ${session.head}`) : null,
      session.running ? ui.text(`  ● ${session.running} running`, { color: ui.color('warning') }) : null,
      '  ',
      // The band's second row, on and off, so two rows can be left at any band width.
      ui.Button({ key: 'band-detail-toggle', label: ui.say(session.detailToggle), onPress: session.toggleDetail }),
    ),
  ];
  // Replies without a list price reach the strip but not the usage record: the tiers still show, the cost cannot.
  if (!session.priced) return [...out, ui.dim(`  ${ui.say(session.empty)}`), ...strip];
  out.push(
    ui.line(
      '  ',
      ui.text(session.total, { weight: 'semibold' }),
      ui.dim(`  ${session.billing}  `),
      ui.Button({ key: 'usage-session', label: 'Usage', onPress: session.usage }),
    ),
  );
  const { diff } = session;
  if (diff) {
    const versus = ` vs ${diff.versus}`;
    const of = ` ${diff.of}`;
    const fits = !isFiniteNumber(columns) || 2 + diff.text.length + versus.length + of.length <= columns;
    out.push(
      ui.line(
        '  ',
        ui.text(diff.text, { weight: 'semibold', color: ui.color(diff.tone) }),
        versus,
        fits ? ui.dim(of) : null,
      ),
    );
  }
  if (session.note) out.push(ui.dim(`  ${session.note}`));
  out.push(...costBars(ui, session, columns));
  if (session.lost) out.push(ui.lostLine(session.policy));
  out.push(...strip);
  return out;
}

/**
 * @param {any} ui
 * @param {import('../model/now.mjs').SessionModel} session
 * @param {number | null} columns the section's own columns
 */
// The main thread and the subagents as bars on one scale, each with its difference against no routing where it fits; an
// effort-only profile shows its effort mix.
function costBars(ui, session, columns) {
  const { scale } = session;
  const amountWidth = Math.max(AMOUNT, ...session.parts.map((part) => part.amount.length));
  const bar = (value) => {
    const filled = scale > 0 ? Math.max(value > 0 ? 1 : 0, Math.round((value / scale) * SESSION_BAR)) : 0;
    return [ui.text('█'.repeat(filled), { color: ui.color('accent') }), ui.dim('░'.repeat(SESSION_BAR - filled))];
  };
  const versus = (against) => {
    if (!against) return null;
    const note = ` vs ${against.versus}`;
    const width = PART_LABEL + amountWidth + 2 + SESSION_BAR + 2 + against.text.length + note.length;
    if (isFiniteNumber(columns) && width > columns) return null;
    return ui.line('  ', ui.text(against.text, against.tone ? { color: ui.color(against.tone) } : {}), ui.dim(note));
  };
  const out = session.parts.map((part) =>
    ui.line(
      `  ${part.name}`.padEnd(PART_LABEL),
      part.amount.padStart(amountWidth),
      '  ',
      ...bar(part.usd),
      versus(part.against),
    ),
  );
  if (session.effortMix.length)
    out.push(
      ui.line(
        ui.dim('  effort'),
        ...session.effortMix.flatMap(([effort, n]) => [
          ui.dim(`  ${effort} `),
          ui.text(String(n), { weight: 'semibold' }),
        ]),
      ),
    );
  return out;
}

/**
 * @param {any} ui
 * @param {import('../model/now.mjs').ContextModel} context
 */
// CONTEXT: the window's fill on the model that runs next, and the cache reuse of the last reply and of the session.
function contextLines(ui, context) {
  const { fill, cache } = context;
  const [filled, empty] = gaugeCells((fill ?? 0) / 100, 20);
  return [
    ui.head('CONTEXT'),
    fill === null
      ? ui.line('  ctx    ', ui.dim(ui.say(context.empty)))
      : ui.line(
          '  ctx    ',
          ui.text(filled, { color: ui.color(context.fillTone) }),
          ui.dim(empty),
          ` ${String(fill).padStart(3)}%`,
          ui.dim(`   ${context.suffix}`),
        ),
    ui.line(
      '  cache  ',
      cache.last
        ? ui.line(ui.text(cache.last.figure, { color: ui.color(cache.tone) }), ui.dim(` ${cache.last.words}`))
        : ui.dim(ui.say(cache.empty)),
      cache.session ? ui.line(ui.dim(' · '), cache.session.figure, ui.dim(` ${cache.session.words}`)) : null,
      '   ',
      detailButton(ui, context),
    ),
    ...(context.detail.open ? readingDetail(ui, context.detail) : []),
  ];
}

/**
 * @param {any} ui
 * @param {import('../model/now.mjs').ContextModel} context
 */
const detailButton = (ui, context) =>
  ui.Button({
    key: 'usage-detail',
    label: context.detail.open ? 'less' : 'details',
    variant: context.detail.open ? 'primary' : 'secondary',
    onPress: context.detail.toggle,
  });

/**
 * @param {any} ui
 * @param {import('../model/now.mjs').ContextModel['detail']} detail
 */
// Behind `details` on the Now tab: Claude's readings of the last reply, the input per reply, and the estimates the
// last decision weighed.
function readingDetail(ui, detail) {
  const { history, tiers } = detail;
  const glyphs = sparkline(history);
  const trend = history.length
    ? ui.line(
        '  ',
        ...[...glyphs].map((glyph, i) => {
          const tier = tiers[tiers.length - history.length + i];
          return tier ? ui.tier(tier, glyph) : ui.text(glyph);
        }),
        ui.dim(`  ${ui.say(detail.range)}`),
      )
    : ui.dim(`  ${ui.say(detail.empty)}`);
  return [
    ...detail.readings.terminal.map((line) => ui.dim(`  ${line}`)),
    ui.text(' '),
    ui.head(ui.say(detail.input)),
    trend,
    ui.text(' '),
    ui.head(ui.say(detail.estimatesHead)),
    ...detail.estimates.map(([label, value]) => ui.text(`${label.padEnd(ESTIMATE_LABEL)}${value}`)),
  ];
}
