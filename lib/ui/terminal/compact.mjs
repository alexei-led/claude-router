// The Now tab on a narrow terminal: one short screen of the state, the route, the plan, the session and the two
// next-turn controls, then the way to the rest. Drawn from the same models as the full tab.
import { noticeLine, statusBar } from './frame.mjs';
import { heldLines, offLines } from './now.mjs';
import { dimLines } from './wrap.mjs';

// The title with routing's on and off, and the mode where it is not the default; unavailable, why nothing can change.
function stateLines(ui, frame, next, actions) {
  if (frame.unavailable)
    return [
      ui.line(ui.head('ROUTER'), '  ', ui.text('unavailable', { color: ui.color('warning') })),
      ...[frame.unavailable.reason, ...frame.unavailable.cleanup].map((line) =>
        ui.text(line, { color: ui.color('warning'), wrap: 'wrap' }),
      ),
    ];
  const power = frame.power.map(({ value, label, hotkey }) =>
    ui.Button({
      key: value,
      label: `${frame.mode === value ? '◉' : '○'} ${ui.say(label)}`,
      hotkey,
      variant: frame.mode === value ? 'primary' : 'secondary',
      onPress: () => actions.mode(value),
    }),
  );
  const mode = next.state === 'routed' ? next.mode?.name : null;
  return [ui.line(ui.head('ROUTER'), '  ', power[0], ' ', power[1], mode ? ui.dim(`  ${mode}`) : null)];
}

function routeLines(ui, next, columns) {
  if (next.state !== 'routed') return offLines(ui, next);
  // Credits spend money, so they are said; the plan is the usual case.
  const billing = next.billing && next.billing !== 'plan' ? ui.dim(` · ${next.billing}`) : null;
  const hasEffort = next.efforts.length > 0;
  return [
    ui.line(
      ui.tierMeter(next.tier, next.tier ? 'lit' : 'off'),
      ' ',
      ui.text(next.label, { weight: 'semibold' }),
      billing,
    ),
    ...(next.why ? dimLines(ui, next.why, columns) : []),
    ...(next.override ? dimLines(ui, next.override, columns) : []),
    ...(next.pendingEffort ? dimLines(ui, next.pendingEffort, columns) : []),
    ui.line(
      hasEffort ? ui.dim('effort ') : null,
      ...next.efforts.map(({ press, ...button }) => ui.Button({ ...button, onPress: press })),
      hasEffort ? '  ' : null,
      // With no pin the Select says what it is for; a pending one shows only its route.
      next.pendingPin ? ui.dim('pin ') : null,
      ui.select(next.pinControl),
    ),
  ];
}

const planLine = (ui, plan) =>
  ui.line(
    ...plan.flatMap((row, i) => [
      i ? '   ' : null,
      ui.dim(`${row.label} `),
      ui.text(`${row.percent}%`, { color: ui.color(row.tone) }),
      row.reset ? ui.dim(` ↻${row.reset}`) : null,
    ]),
  );

function sessionLines(ui, session) {
  if (!session.priced) return session.empty ? [ui.dim(`session · ${ui.say(session.empty)}`)] : [];
  // A zero difference is a bare "$0.00" without the words beside it, so only a real one is shown.
  const diff = session.diff?.usd ? ui.text(`  ${session.diff.text}`, { color: ui.color(session.diff.tone) }) : null;
  return [ui.line(ui.dim('session '), session.total, diff), session.lost ? ui.lostLine(session.policy) : null];
}

// The tabs keep their number keys; Now's own opens all of Now, where the same key leads back here.
function tabLines(ui, frame, tabs, actions) {
  const tab = ({ id, key, label }) =>
    ui.Button({
      key: `tab-${id}`,
      label: `${key} ${label}${frame.unsaved[id] ? ' ●' : ''}`,
      hotkey: key,
      onPress: () => actions.tab(id),
    });
  const [now, ...others] = tabs;
  const more = ui.Button({ key: 'now-more', label: `${now.key} More`, hotkey: now.key, onPress: actions.more });
  const rest = others.map(tab);
  const row = (buttons) => ui.line(...buttons.flatMap((button, i) => (i ? [' ', button] : [button])));
  return [row([more, ...rest.slice(0, 2)]), row(rest.slice(2))];
}

/**
 * @param {any} ui the terminal kit
 * @param {ReturnType<typeof import('../model/frame.mjs').frameOf>} frame
 * @param {import('../model/now.mjs').NowModel} model
 * @param {{ id: string, key: string, label: string }[]} tabs
 * @param {any} actions
 * @param {number | null} columns
 */
export function terminalCompact(ui, frame, model, tabs, actions, columns) {
  const { next, held, plan, session } = model;
  const { classifier } = frame;
  return ui.Box({
    flexDirection: 'column',
    children: [
      ...stateLines(ui, frame, next, actions),
      ...frame.notices.filter((notice) => !notice.graphicalOnly).map((notice) => noticeLine(ui, notice)),
      classifier.tone === 'success' || classifier.repeated
        ? null
        : ui.text(classifier.text, { color: ui.color(classifier.tone), wrap: 'wrap' }),
      ...routeLines(ui, next, columns),
      ...(held ? heldLines(ui, held, columns) : []),
      plan.length ? planLine(ui, plan) : null,
      ...sessionLines(ui, session),
      ...tabLines(ui, frame, tabs, actions),
      ...statusBar(ui, frame.bar, columns),
    ].filter(Boolean),
  });
}
