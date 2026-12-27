// The Classifier tab as terminal rows: one row per classifier to compare, then the active one's settings and
// readings, in a box from PANEL_COLUMNS, and the figures across sessions as bars, or this session's agreement before
// there are any. Drawn from the model in ui/model/classifier.mjs.
import { isFiniteNumber, toneColor } from '../tokens.mjs';
import { clip, dimLines, pack } from './wrap.mjs';

// The wide row's columns: the name, where the prompt goes, the probe and the p95 as fixed cells, then the status and
// Set up.
const NAME_LABEL = 14;
const CELLS = { name: NAME_LABEL + 7, where: 21, probe: 8, p95: 10 };
const CELLS_WIDTH = Object.values(CELLS).reduce((sum, width) => sum + width, 0);
// A row's status as drawn: a missing credential leaves room for the Set up Button after it.
const stateText = (row) => (row.setup ? `${row.state.text}  ` : row.state.text);
// A Button is drawn as its label in `[ ` and ` ]`.
const wideRowWidth = (row) => CELLS_WIDTH + stateText(row).length + (row.setup ? row.setup.label.length + 4 : 0);

// Across sessions: the label column, the bar's cells, the percent right-aligned after it, and where its note starts.
const LABEL = 19;
const BAR = 10;
const PERCENT = 5;
const NOTE_GAP = 2;
const NOTE_AT = LABEL + BAR + PERCENT + NOTE_GAP;

/**
 * Whether the Classifier rows are drawn on two lines each: with no width, or where the widest wide row does not fit.
 * No rows fit anywhere.
 * @param {{ state: { text: string }, setup: { label: string } | null }[]} rows
 * @param {number | null} columns
 */
export const classifierTwoLine = (rows, columns) =>
  !isFiniteNumber(columns) || columns < rows.reduce((widest, row) => Math.max(widest, wideRowWidth(row)), 0);

/**
 * @param {any} ui the terminal kit
 * @param {import('../model/classifier.mjs').ClassifierModel} model
 * @param {{ columns: number | null }} opts
 */
export function terminalClassifier(ui, model, { columns }) {
  const { active } = model;
  const cells = CELLS;
  const twoLine = classifierTwoLine(model.rows, columns);
  const { wait, health, sends, credentials } = active;
  const rows = classifierRows(ui, model, twoLine);
  // The deadline and what is sent: in a narrow pane their help lines hang under the value, as Policy's do.
  const deadline = [
    ui.cell(12, ui.select(active.deadline.control)),
    wait.slow ? ui.text(wait.text, { color: ui.color('warning') }) : ui.dim(wait.text),
  ];
  // In a box the fixed help lines would overflow its inner width, so they hang in their field as they do when narrow.
  const settings =
    twoLine || ui.boxed(columns)
      ? [
          ui.field(12, active.deadline.label, [ui.line(...deadline), ui.help(ui.say(active.deadline.help))]),
          ui.field(12, sends.label, [ui.text(ui.say(sends.text), { wrap: 'wrap' }), ui.help(ui.say(sends.help))]),
        ]
      : [
          ui.line(ui.cell(12, active.deadline.label), ...deadline),
          ui.dim(`${''.padEnd(12)}${ui.say(active.deadline.help)}`),
          ui.line(ui.cell(12, sends.label), ui.say(sends.text)),
          ui.dim(`            ${ui.say(sends.help)}`),
        ];
  return [
    ui.line(ui.head('CLASSIFIER'), ui.dim(' · asked once per new turn · a pick saves at once')),
    twoLine
      ? null
      : ui.dim(
          `${''.padEnd(cells.name)}${'prompt goes to'.padEnd(cells.where)}${'probe'.padEnd(cells.probe)}${'p95'.padEnd(cells.p95)}status`,
        ),
    ...rows,
    ...dimLines(ui, `  ${ui.say(model.probeNote)}`, columns),
    ui.text(' '),
    ...ui.panel(
      columns,
      [
        ui.line(ui.head(active.label.toUpperCase()), ui.dim(' · active')),
        ui.field(12, 'Model', [ui.text(active.model, { wrap: 'wrap' })]),
        ...settings,
        ui.line(
          ui.cell(12, health.label),
          health.paused ? ui.text(health.paused, { color: ui.color('warning') }) : health.steady,
          ` · ${health.failures}`,
          health.last ? ui.dim(` · ${health.last}`) : null,
        ),
        ui.line(
          ui.cell(12, credentials.label),
          ui.Button({
            key: credentials.button.key,
            label: credentials.button.label,
            hotkey: credentials.button.hotkey,
            onPress: credentials.button.press,
          }),
          ui.dim(`  ${credentials.note}`),
        ),
        ...(active.session ? [ui.text(' '), ui.head(active.session.head), ui.text(active.session.text)] : []),
      ],
      false,
    ),
    ...(model.store ? [ui.text(' '), ...storeLines(ui, model.store, columns)] : []),
  ];
}

/**
 * The figures across sessions: a heading with the turns counted, a bar per share, the misses, then the replies left
 * unpriced.
 * @param {any} ui the terminal kit
 * @param {NonNullable<import('../model/classifier.mjs').ClassifierModel['store']>} store
 * @param {number | null} columns
 */
function storeLines(ui, store, columns) {
  return [
    ui.line(ui.head(store.head), ...(store.hint ? [ui.dim(` · ${store.hint}`)] : [])),
    ...store.bars.flatMap((bar) => verdictLines(ui, bar, columns)),
    store.misses ? ui.field(LABEL, store.misses.label, [ui.text(store.misses.value, { wrap: 'wrap' })]) : null,
    store.unpriced ? ui.text(store.unpriced) : null,
  ].filter(Boolean);
}

// A share as its label, a bar filled in the verdict's tone, the percent and a dim note, which goes under the bar where
// the pane is too narrow for it beside. A share above zero fills at least one cell.
function verdictLines(ui, bar, columns) {
  const filled = bar.value > 0 ? Math.min(BAR, Math.max(1, Math.round(bar.value * BAR))) : 0;
  const beside = !isFiniteNumber(columns) || NOTE_AT + bar.note.length <= columns;
  const row = ui.line(
    ui.cell(LABEL, bar.label),
    filled ? ui.text('█'.repeat(filled), { color: ui.color(bar.tone) }) : null,
    filled < BAR ? ui.dim('░'.repeat(BAR - filled)) : null,
    bar.percent.padStart(PERCENT),
    beside ? ui.dim(`${' '.repeat(NOTE_GAP)}${bar.note}`) : null,
  );
  if (beside) return [row];
  // Whole parts on a line; a part wider than the pane wraps by words.
  const indent = ' '.repeat(LABEL);
  const parts = bar.note.split(' · ').map((part) => /** @type {[string, string]} */ ([part, ' · ']));
  return [row, ...pack(parts, columns, indent).flatMap((line) => dimLines(ui, line, columns))];
}

/**
 * The classifiers. Wide: one row of columns to compare. Narrow: the name, its status (cut, never wrapped, where the
 * pane is too narrow for it; its mark stays) and Set up, which keeps its width, then where the prompt goes and the
 * probe result under the name.
 * @param {any} ui the terminal kit
 * @param {any} model the Classifier model (ui/model/classifier.mjs)
 */
function classifierRows(ui, model, twoLine) {
  const cells = CELLS;
  const name = (row) =>
    ui.cell(
      cells.name,
      ui.Button({
        key: row.key,
        label: `${row.active ? '◉' : '○'} ${clip(row.label, NAME_LABEL).padEnd(NAME_LABEL)}`,
        variant: row.active ? 'primary' : 'secondary',
        onPress: row.press,
      }),
    );
  const state = (row, style = {}) =>
    ui.text(stateText(row), { color: toneColor(row.state.tone, 'terminal'), ...style });
  const setup = (row) =>
    row.setup ? ui.Button({ key: row.setup.key, label: row.setup.label, onPress: row.setup.press }) : null;
  return twoLine
    ? model.rows.map((row) =>
        ui.Box({
          flexDirection: 'column',
          children: [
            // Not a wrapping line: the status is cut to stay beside its name.
            ui.Box({
              children: [
                name(row),
                ui.Box({ flexShrink: 1, minWidth: 2, children: [state(row, { wrap: 'truncate-end' })] }),
                row.setup ? ui.Box({ flexShrink: 0, children: [setup(row)] }) : null,
              ].filter(Boolean),
            }),
            ui.dim(`    ${row.narrowDetail}`),
          ],
        }),
      )
    : model.rows.map((row) =>
        ui.line(
          name(row),
          ui.cell(
            cells.where,
            row.where.local ? ui.text(row.where.text, { color: ui.color('success') }) : ui.dim(row.where.text),
          ),
          ui.cell(cells.probe, row.probe ?? ui.dim('—')),
          ui.cell(cells.p95, row.p95 ?? ui.dim('—')),
          state(row),
          setup(row),
        ),
      );
}
