// The pane's frame on the terminal: the header with the routing state and the tab row, the warnings, the save bar's
// lines and the help.
import { toneColor } from '../tokens.mjs';

// The column of the labels behind `?`.
const ABOUT_LABEL = 9;

// Routing's state, its one mode control and the classifier's state on one line. While routing is unavailable, on and
// off would change nothing, so the line says why instead of offering them.
function routingState(ui, frame, actions, help, columns) {
  const end = help ? ['  ', help] : [];
  const endWidth = help ? '  [ ? ]'.length : 0;
  // The version is plain text, not a link: a terminal without links prints the address after it. It gives way when the
  // line, `width` columns without it, has no room.
  const title = (width) => {
    const version = frame.version ? ` ${frame.version}` : '';
    const fits = !Number.isFinite(columns) || width + version.length <= columns;
    return [ui.head('ROUTER'), version && fits ? ui.dim(version) : null];
  };
  if (frame.unavailable)
    return [
      ui.line(
        ...title('ROUTER  unavailable  Claude’s model is kept'.length + endWidth),
        '  ',
        ui.text('unavailable', { color: ui.color('warning') }),
        ui.dim('  Claude’s model is kept'),
        ...end,
      ),
      ui.text(frame.unavailable.reason, { color: ui.color('warning') }),
      ...frame.unavailable.cleanup.map((line) => ui.text(line, { color: ui.color('warning') })),
    ];
  // A radio pair, marked as the Classifier tab marks its active row.
  const option = ({ value, label, hotkey }) =>
    ui.Button({
      key: value,
      label: `${frame.mode === value ? '◉' : '○'} ${ui.say(label)}`,
      hotkey,
      variant: frame.mode === value ? 'primary' : 'secondary',
      onPress: () => actions.mode(value),
    });
  const { classifier } = frame;
  // The line's width as the terminal draws it: a bracketed button costs its label plus four, the engine block a label
  // and two gaps, and the help button follows a gap. Keep the engine reachable in a narrow dock.
  const optionLabel = ({ value, label }) => `${frame.mode === value ? '◉' : '○'} ${ui.say(label)}`;
  const powerWidth = frame.power.reduce((n, choice) => n + optionLabel(choice).length + 4, 0) + frame.power.length - 1;
  const engineWidth =
    7 + frame.engine.options.reduce((n, { label }) => n + label.length + 4, 0) + frame.engine.options.length - 1;
  const baseWidth =
    'ROUTER'.length + 2 + powerWidth + 2 + (classifier.repeated ? 'see below' : classifier.text).length + endWidth;
  const versionWidth = frame.version ? frame.version.length + 1 : 0;
  const inline = !Number.isFinite(columns) || baseWidth + versionWidth + engineWidth + 2 <= columns;
  const engine = [
    ui.dim('engine '),
    ...frame.engine.options.flatMap(({ value, label }, i) => [
      i ? ' ' : null,
      ui.Button({
        key: `engine-${value}`,
        label,
        variant: frame.engine.value === value ? 'primary' : 'secondary',
        onPress: () => actions.engine(value),
      }),
    ]),
  ];
  return [
    ui.line(
      ...title(baseWidth),
      '  ',
      ...frame.power.flatMap((choice, i) => [i ? ' ' : null, option(choice)]),
      '  ',
      ...(inline ? [...engine, '  '] : []),
      classifier.repeated
        ? ui.dim('see below')
        : ui.text(classifier.text, { color: toneColor(classifier.tone, 'terminal') }),
      ...end,
    ),
    ...(!inline && engineWidth <= columns ? [ui.line(...engine)] : []),
  ];
}

// A warning as the terminal draws it, indented; one that carries a Button, or would on another tab, leaves room for it.
export const noticeLine = (ui, notice) =>
  ui.notice(
    notice.tone,
    `  ${notice.text}${notice.action === undefined ? '' : '  '}`,
    notice.action
      ? ui.Button({
          key: notice.action.key,
          label: notice.action.label,
          hotkey: notice.action.hotkey,
          onPress: notice.action.press,
        })
      : null,
  );

// The setups under the engine, wrapped under their label where the pane is narrow.
function setupRows(ui, setups, actions, columns) {
  if (!setups) return [];
  const label = 'setup  ';
  /** @type {{ value: string, label: string }[][]} */
  const rows = [];
  let width = label.length;
  for (const option of setups.options) {
    // As drawn: the label in `[ ` and ` ]`, a space between buttons.
    const size = option.label.length + 5;
    const row = rows.at(-1);
    // A button that does not fit starts the next row; the first of a row is drawn however narrow the pane is.
    if (row && !(Number.isFinite(columns) && width + size - 1 > columns)) row.push(option);
    else {
      rows.push([option]);
      width = label.length;
    }
    width += size;
  }
  return rows.map((row, i) =>
    ui.line(
      ui.dim(i ? ' '.repeat(label.length) : label),
      ...row.flatMap(({ value, label: name }, j) => [
        j ? ' ' : null,
        ui.Button({
          key: `setup-${value}`,
          label: name,
          variant: setups.value === value ? 'primary' : 'secondary',
          onPress: () => actions.setup(value),
        }),
      ]),
    ),
  );
}

// The tabs carry their number keys in their labels, so every key the pane answers is on screen. A row wider than the
// pane drops the digits (the keys still answer), and then moves ? to the header line's end, so Ink never squeezes the
// spaces between the tabs away.
function header(ui, frame, tabs, tab, actions, columns) {
  const labels = (numbered) =>
    tabs.map(({ id, key, label }) => `${numbered ? `${key} ` : ''}${label}${frame.unsaved[id] ? ' ●' : ''}`);
  // As drawn: a Button is its label in `[ ` and ` ]`, a space after each tab.
  const width = (row, withHelp) => row.reduce((n, name) => n + name.length + 5, 0) + (withHelp ? 5 : -1);
  const fits = (row, withHelp) => !Number.isFinite(columns) || width(row, withHelp) <= columns;
  const digits = fits(labels(true), true);
  const names = labels(digits);
  const help = ui.Button({
    key: 'help',
    label: '?',
    variant: frame.helpOpen ? 'primary' : 'secondary',
    onPress: actions.help,
  });
  const helpOnRow = fits(names, true);
  return [
    ...routingState(ui, frame, actions, helpOnRow ? null : help, columns),
    ...setupRows(ui, frame.setups, actions, columns),
    ui.line(
      ...tabs.flatMap(({ id, key }, i) => [
        i ? ' ' : null,
        ui.Button({
          key: `tab-${id}`,
          label: names[i],
          hotkey: key,
          variant: tab === id ? 'primary' : 'secondary',
          onPress: () => actions.tab(id),
        }),
      ]),
      ...(helpOnRow ? [' ', help] : []),
    ),
    ...frame.notices.filter((notice) => !notice.graphicalOnly).map((notice) => noticeLine(ui, notice)),
    ui.text(' '),
  ];
}

// The save bar as the terminal's lines: router.json's diff on the two draft tabs, the count with Save and Discard,
// then the notice and Undo.
export function statusBar(ui, bar, columns) {
  const out = [];
  if (bar.count) {
    out.push(ui.text(' '));
    if (bar.listed) {
      out.push(ui.dim('Project routing changes:'));
      // A value that does not fit beside its key goes under it.
      const diffLines = (sign, key, value, tone) => {
        const style = { color: toneColor(tone, 'terminal') };
        const row = `${sign} ${key.padEnd(30)} ${value}`;
        return Number.isFinite(columns) && row.length > columns
          ? [ui.text(`${sign} ${key}`, style), ui.text(`    ${value}`, style)]
          : [ui.text(row, style)];
      };
      for (const row of bar.rows)
        out.push(
          ...diffLines('-', row.key, ui.say(row.before), 'danger'),
          ...diffLines('+', row.key, ui.say(row.after), 'success'),
        );
    }
    const { save, discard } = bar;
    out.push(
      ui.line(
        ui.text(`${bar.pending.text}  `, { color: toneColor(bar.pending.tone, 'terminal') }),
        ui.Button({ key: save.key, label: save.label, hotkey: save.hotkey, variant: 'primary', onPress: save.press }),
        ' ',
        ui.Button({ key: discard.key, label: discard.label, hotkey: discard.hotkey, onPress: discard.press }),
        bar.listed ? null : ui.dim(`  ${bar.elsewhere}`),
      ),
    );
  }
  const undo = bar.undo
    ? ui.Button({ key: bar.undo.key, label: bar.undo.label, hotkey: bar.undo.hotkey, onPress: bar.undo.press })
    : null;
  if (bar.notice || undo) out.push(ui.text(' '));
  if (bar.notice)
    out.push(
      ui.line(
        ui.text(`${bar.notice.text}  `, { color: toneColor(bar.notice.tone, 'terminal') }),
        bar.undo?.confirms ? undo : null,
      ),
    );
  if (undo && !bar.undo.confirms) out.push(ui.line(ui.dim(`${bar.undo.last}  `), undo));
  return out;
}

// The version and the links, then one Text per paragraph, wrapping to the pane. A link's text is its address: a
// terminal without links prints the address after any other text.
const helpLines = (ui, { about, ...help }) => [
  ui.head(about.head),
  ui.line(ui.cell(ABOUT_LABEL, ui.dim('Version')), about.version),
  ...about.links.map(({ label, href }) => ui.line(ui.cell(ABOUT_LABEL, ui.dim(label)), ui.Link({ href }))),
  ui.text(' '),
  ui.head(help.head),
  ...help.paragraphs.map((paragraph) => ui.text(ui.say(paragraph.text), { dimColor: true, wrap: 'wrap' })),
  ui.text(' '),
];

/**
 * The pane on the terminal: the header, the profile and help when asked, the tab's rows, then the save bar. There is no
 * Close button: Esc and the pane's own close dismiss it.
 * @param {any} ui the terminal kit
 * @param {ReturnType<typeof import('../model/frame.mjs').frameOf>} frame
 * @param {{ id: string, key: string, label: string }[]} tabs
 * @param {string} tab the shown tab's id
 * @param {any} actions
 * @param {object[]} content the tab's rows
 * @param {number | null} columns
 */
export function terminalFrame(ui, frame, tabs, tab, actions, content, columns) {
  return ui.Box({
    flexDirection: 'column',
    children: [
      ...header(ui, frame, tabs, tab, actions, columns),
      ...(frame.help ? helpLines(ui, frame.help) : []),
      ...(frame.profile ? [ui.dim(ui.say(frame.profile))] : []),
      ...content,
      ...statusBar(ui, frame.bar, columns),
    ],
  });
}
