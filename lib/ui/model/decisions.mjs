// RECENT DECISIONS on the Now tab: one line per turn, saying what ran, on what work and why, with a note under it only
// for what a glance should not miss: a failure, a classifier error, a shadow proposal that differs, a move inside the
// turn. Every row stays in `/router decisions`, which prints them all.

import { EFFORT_POLICIES, TIERS } from '../../config.mjs';
import { percent, shortReason } from '../../display.mjs';
import { adviceButtonOf, advicePanelOf, CONSULT_MARK, consultationOf } from './consultant.mjs';
import { clockText } from './format.mjs';
import { routeText } from './usage-shared.mjs';

// The newest turns shown, and the most lines they may take with their notes: past it the oldest turns go, the newest
// always stays.
export const SHOWN_TURNS = 5;
export const MAX_LINES = 10;
const MAX_NOTES = 2;
const DECIDED = ['start', 'review', 'observed'];

/**
 * @typedef {object} DecisionNote a line under a turn, in priority order: failure, classifier error, shadow, move
 * @property {import('../tokens.mjs').Tone | null} tone
 * @property {string} lead `⚠`, `◇ shadow`, `↑ from`
 * @property {string | null} tier the tier whose bars follow the lead
 * @property {string} text
 * @property {string} [time] for a consultation whose routing decision is no longer in the record
 * @property {import('./consultant.mjs').AdviceButton | null} [action]
 * @property {import('./consultant.mjs').AdvicePanel | null} [advice]
 *
 * @typedef {object} DecisionTurn one turn
 * @property {string} time when it started, `18:18`
 * @property {string} took how long it ran, `42m`; `…` while it runs, `—` for an earlier turn with no end
 * @property {string | null} tier the tier that ran last
 * @property {string} route `Opus 5.5 · xhigh`
 * @property {string | null} work the activity it ran for
 * @property {string} calls its routed requests, `172 req`; `…` while it runs
 * @property {string} why the band's words for the last reason, with the support against the bar where one was weighed
 * @property {import('../tokens.mjs').Tone | null} whyTone
 * @property {DecisionNote[]} notes
 * @property {boolean} [standalone] a consultation saved without its main routing decision
 *
 * @typedef {object} DecisionsModel
 * @property {string | null} summary how often shadow would have served the route that ran, over the rows kept
 * @property {DecisionTurn[]} turns oldest first
 * @property {number} earlier turns kept but not shown
 * @property {import('./consultant.mjs').AdvicePanel[]} advicePanels
 * @property {string} more where every row is
 */

const pad2 = (n) => String(n).padStart(2, '0');
const took = (ms) =>
  ms < 60_000
    ? `${Math.max(0, Math.round(ms / 1000))}s`
    : ms < 3_600_000
      ? `${Math.floor(ms / 60_000)}m`
      : `${Math.floor(ms / 3_600_000)}h${pad2(Math.floor((ms % 3_600_000) / 60_000))}`;
const rank = (tier) => TIERS.indexOf(tier);

// A route by model id: a shadow route names a models key, `opus@xhigh` → `claude-opus-5-5@xhigh`; a row's is an id.
function idRoute(config, route) {
  const at = route.lastIndexOf('@');
  return `${config.models[route.slice(0, at)]?.id ?? route.slice(0, at)}${route.slice(at)}`;
}
// `Opus 5.5 · xhigh`.
const routeName = (config, route) => routeText(idRoute(config, route));

// Whether shadow proposed the route that ran.
const proposes = (config, row) => idRoute(config, row.alt.route) === row.route;

// What a row's agreement compares: what auto would serve, past its move gates. A row from before that field has only
// the ungated target; a later row without it had nothing to serve, so it is not counted.
const comparedRoute = (alt) => alt.serve ?? (alt.move ? null : alt.route);

// A consultation is recorded before its turn's routing rows. Only an explicit turn id can join the two; in Table
// mode the hook sends only consultation rows, and a resumed record can also have lost the start.
function turnsOf(rows) {
  const turns = [];
  const byId = new Map();
  const consults = [];
  for (const row of rows) {
    if (row.kind === 'consult') {
      consults.push(row);
      continue;
    }
    if (row.kind === 'start' || !turns.length) {
      const group = [];
      turns.push(group);
      if (row.turnId) byId.set(row.turnId, group);
    }
    turns.at(-1).push(row);
  }
  for (const row of consults) {
    let group = row.turnId ? byId.get(row.turnId) : null;
    if (!group) {
      group = [];
      turns.push(group);
      if (row.turnId) byId.set(row.turnId, group);
    }
    group.push(row);
  }
  return consults.length ? turns.sort((a, b) => a[0].at - b[0].at) : turns;
}

/** @returns {{ why: string, whyTone: import('../tokens.mjs').Tone | null }} */
function whyOf(row) {
  if (!row) return { why: '', whyTone: null };
  const words = shortReason(row.reason, row.activity);
  const effort =
    row.engine === 'auto' &&
    EFFORT_POLICIES.includes(row.auto?.policy) &&
    EFFORT_POLICIES.includes(row.auto?.targetReason)
      ? ' · preferred target'
      : '';
  const weighed =
    Number.isFinite(row.mass) && Number.isFinite(row.bar) ? ` ${percent(row.mass)}/${percent(row.bar)}` : '';
  return { why: `${words}${weighed}${effort}`, whyTone: words.startsWith('!') ? 'warning' : null };
}

/** @returns {DecisionNote[]} */
function notesOf(config, rows, decided, view, actions) {
  const notes = [];
  for (const row of rows.filter((one) => one.kind === 'failure'))
    notes.push({
      tone: 'warning',
      lead: '⚠',
      tier: null,
      text: `${row.err ?? (row.route ? 'no reply' : 'API error')} · ${row.fail ? `held ${row.held ?? row.scope ?? row.fail}` : 'held nothing'}`,
    });
  const unanswered = decided.find((row) => row.err);
  if (unanswered) notes.push({ tone: 'warning', lead: '⚠ classifier', tier: null, text: unanswered.err });
  const differs = decided.find(
    (row) => row.engine === 'shadow' && row.alt?.route && row.route && !proposes(config, row),
  );
  if (differs) {
    const { minUsd, maxUsd } = differs.alt;
    const estimate =
      Number.isFinite(minUsd) && Number.isFinite(maxUsd) ? `est $${minUsd.toFixed(2)}–${maxUsd.toFixed(2)}` : null;
    notes.push({
      tone: 'accent',
      lead: '◇ shadow',
      tier: null,
      text: [routeName(config, differs.alt.route), estimate].filter(Boolean).join(' · '),
    });
  }
  const moved = decided.findLastIndex(
    (row, i) => i > 0 && row.route && decided[i - 1].route && row.route !== decided[i - 1].route,
  );
  if (moved > 0) {
    const [before, after] = [decided[moved - 1], decided[moved]];
    const arrow = rank(after.tier) > rank(before.tier) ? '↑' : rank(after.tier) < rank(before.tier) ? '↓' : '→';
    notes.push({
      tone: null,
      lead: `${arrow} from`,
      tier: TIERS.includes(before.tier) ? before.tier : null,
      text: `${routeName(config, before.route)} at ${clockText(after.at)}`,
    });
  }
  const consults = rows.filter((row) => row.kind === 'consult' && row.outcome);
  const standalone = consults.length === rows.length;
  return [
    ...consults.map((row) => {
      const { model, details, result, avoided, tone } = consultationOf(config, row);
      const { turnId } = row;
      const remembered = turnId && Object.hasOwn(view.advice ?? {}, turnId) ? view.advice[turnId] : null;
      const advice = row.outcome === 'advice' && remembered?.id === row.id ? remembered : null;
      const handler = typeof actions.consultantAdvice === 'function' ? () => actions.consultantAdvice(turnId) : null;
      const open = view.adviceOpen?.includes(turnId);
      const toggle = adviceButtonOf(turnId, advice, open, handler);
      const introduction = row.outcome.startsWith('skipped:')
        ? row.model
          ? `skipped ${model}`
          : 'consultation skipped'
        : `consulted ${model}`;
      return {
        lead: CONSULT_MARK,
        ...(standalone ? { time: clockText(row.at) } : {}),
        tier: null,
        tone,
        text: [introduction, details, result, avoided].filter(Boolean).join(' · '),
        action: open ? null : toggle,
        advice: advicePanelOf(config, advice, toggle),
      };
    }),
    ...notes.slice(0, MAX_NOTES),
  ];
}

// A turn with no end row runs while it is the newest; an earlier one lost its end (an interrupted session).
/** @returns {DecisionTurn} */
function turnOf(config, rows, newest, view, actions) {
  const decided = rows.filter((row) => DECIDED.includes(row.kind));
  const last = decided.at(-1) ?? null;
  const end = rows.find((row) => row.kind === 'end') ?? null;
  const open = newest ? '…' : '—';
  return {
    time: clockText(rows[0].at),
    took: end ? took(end.at - rows[0].at) : open,
    tier: TIERS.includes(last?.tier) ? last.tier : null,
    route: last?.route ? routeName(config, last.route) : '—',
    work: last?.activity ?? end?.observed ?? null,
    calls: end ? `${end.requests} req` : open,
    ...whyOf(last),
    notes: notesOf(config, rows, decided, view, actions),
    standalone: rows.every((row) => row.kind === 'consult'),
  };
}

/**
 * The block for `rows` (this session's decision rows, oldest first), or null when there are none.
 * @returns {DecisionsModel | null}
 */
export function decisionsOf(config, rows, view = {}, actions = {}) {
  if (!rows?.length) return null;
  const grouped = turnsOf(rows);
  const all = grouped.map((turn, i) => turnOf(config, turn, i === grouped.length - 1, view, actions));
  let turns = all.slice(-SHOWN_TURNS);
  const lines = (shown) => shown.reduce((n, turn) => n + Number(!turn.standalone) + turn.notes.length, 0);
  while (turns.length > 1 && lines(turns) > MAX_LINES) turns = turns.slice(1);
  const checked = rows.filter(
    (row) => DECIDED.includes(row.kind) && row.engine === 'shadow' && row.alt && comparedRoute(row.alt) && row.route,
  );
  const weight = (row) => row.n ?? 1;
  const total = checked.reduce((n, row) => n + weight(row), 0);
  const agreed = checked
    .filter((row) => idRoute(config, comparedRoute(row.alt)) === row.route)
    .reduce((n, row) => n + weight(row), 0);
  return {
    summary: total ? `shadow agrees ${agreed}/${total}` : null,
    turns,
    advicePanels: turns.flatMap((turn) => turn.notes.flatMap((note) => (note.advice ? [note.advice] : []))),
    earlier: all.length - turns.length,
    more: '/router decisions',
  };
}
