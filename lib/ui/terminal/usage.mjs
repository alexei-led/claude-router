// The Usage tab as terminal rows, drawn from the model in ui/model/usage.mjs: the period
// buttons, scope and Delete history, the cost ledger, the tokens, the breakdown, the trend or What if, what is worth a
// look, the subagents and the footer.
import { dimLines, pack } from './wrap.mjs';

// The cost table's columns: label, cost, difference, no routing.
const COST_LABEL = 26;
const COST_AMOUNT = 8;
const COST_DIFF = 15;
const COST_BASE = 12;
// The figures' indent where they sit under their label.
const COST_INDENT = 4;
// The ledger's amount column; the breakdown's name column; bars at full scale.
const LEDGER_AMOUNT = 9;
const NAME = 20;
const BAR = 22;
// The cache writes' name column.
const CACHE_NAME = 26;
const AGENT_TYPE = 19;
const AGENT_SQUARES = 12;
// The breakdown's row: the open mark, the name, replies, cost and vs yours; "mostly on" or the share only where it fits.
const BREAKDOWN = 4 + 20 + 8 + 10 + 15;
const TAIL = 23;
// A route beside an insight needs this many columns.
const INSIGHT_ROUTE = 90;
// The subagent rows: the open mark, the type, its squares, agents, cost, and against Claude Code's pick with its arrow;
// a narrower pane drops the cost column and the reason.
const AGENT_ROW = 4 + AGENT_TYPE + AGENT_SQUARES + 3 + 9 + 11;
// A long All period keeps its last days of the agents-per-day trend, as many as the row has room for.
const TREND_DAYS = AGENT_ROW - 30;
// Cut one cell early, so a name never touches the squares after it.
const clipped = (text, width) => (text.length < width ? text : `${text.slice(0, width - 2)}…`);

// A difference in its savings colour; muted is a dim dash.
const differenceText = (ui, diff, width) =>
  diff.tone === 'muted'
    ? ui.dim(diff.text.padStart(width))
    : ui.text(diff.text.padStart(width), ui.color(diff.tone) ? { color: ui.color(diff.tone) } : {});
// Text in a model's colour; a model of no known family (muted) is plain.
const colored = (ui, tone, text) => ui.text(text, tone === 'muted' ? {} : { color: ui.color(tone) });

/**
 * @param {any} ui the terminal kit
 * @param {import('../model/usage.mjs').UsageModel} model
 * @param {{ columns: number | null }} opts
 */
export function terminalUsage(ui, model, { columns }) {
  // Delete history asks on its own row, so it sits where a short pane, which clips the last rows, still shows it.
  const out = [periodRow(ui, model.period), scopeLine(ui, model.scope), deleteLine(ui, model.delete), ui.text(' ')];
  out.push(...summaryLines(ui, model.summary, columns));
  if (model.stats) out.push(ui.text(' '), ui.dim(`  ${model.stats.text}`));
  if (model.breakdown) {
    out.push(ui.text(' '), ...breakdownLines(ui, model.breakdown, columns), ui.text(' '));
    const { compare } = model;
    const toggle = ui.Button({
      key: compare.toggle.key,
      label: compare.toggle.label.terminal,
      hotkey: compare.toggle.hotkey,
      onPress: compare.toggle.press,
    });
    out.push(
      ...(compare.on
        ? [
            ui.line(ui.head(compare.head), ui.dim(` · ${compare.hint.terminal}   `), toggle),
            ...compareLines(ui, compare, columns),
          ]
        : trendLines(ui, model.trend, toggle)),
      ...insightLines(ui, model.insights, columns),
      ...cacheLines(ui, model.cache, columns),
    );
  }
  out.push(
    ui.text(' '),
    ...agentLines(ui, model.agents, columns),
    ...(model.consultant ? [ui.text(' '), ...consultantLines(ui, model.consultant, columns)] : []),
    ui.text(' '),
    ...pack(model.notes.pieces, Math.min(model.notes.width, columns ?? model.notes.width), '  ').map((line) =>
      ui.dim(line),
    ),
  );
  return out;
}

function consultantLines(ui, model, columns) {
  const lines = [
    ui.line(ui.head(model.head), ui.dim(` · ${ui.say(model.scope)}`)),
    ...dimLines(ui, model.status, columns),
  ];
  if (model.empty) return [...lines, ui.dim(model.empty)];
  const counts = model.counts.map((one) => one.text).join(' · ');
  lines.push(
    ...(Number.isFinite(columns) && counts.length > columns
      ? dimLines(ui, counts, columns)
      : [ui.line(...model.counts.flatMap(({ text, tone }, i) => [i ? ui.dim(' · ') : null, colored(ui, tone, text)]))]),
    ui.text(model.cost),
  );
  const table = (row) =>
    `${row.label.padEnd(18)}${row.asked.padStart(6)}${row.held.padStart(6)}${row.switched.padStart(10)}${model.showUnseen ? row.unseen.padStart(8) : ''}${row.cost.padStart(10)}`;
  lines.push(
    ...(Number.isFinite(columns) && columns < (model.showUnseen ? 58 : 50)
      ? model.triggers.flatMap((row) => dimLines(ui, row.compact, columns))
      : [
          ui.dim(
            table({
              label: '',
              asked: 'asked',
              held: 'held',
              switched: 'switched',
              unseen: 'unseen',
              cost: 'cost',
            }),
          ),
          ...model.triggers.map((row) => ui.text(table(row))),
        ]),
  );
  if (model.skipped) lines.push(...dimLines(ui, model.skipped, columns));
  if (model.failures) lines.push(...dimLines(ui, model.failures, columns));
  return [...lines, ...dimLines(ui, model.note, columns)];
}

const periodRow = (ui, period) =>
  ui.line(
    ...period.options.flatMap((option) => [
      ui.Button({
        key: option.key,
        label: option.label,
        ...(option.hotkey ? { hotkey: option.hotkey } : {}),
        variant: option.selected ? 'primary' : 'secondary',
        onPress: () => period.pick(option.value),
      }),
      ' ',
    ]),
    ui.dim(`  ${period.hint}`),
  );

const scopeLine = (ui, scope) =>
  scope.model
    ? ui.line(
        ui.dim(scope.text),
        scope.model.tier ? ui.tier(scope.model.tier, scope.model.text) : ui.text(scope.model.text),
      )
    : ui.dim(scope.text);

function summaryLines(ui, summary, columns) {
  if (summary.empty) return [ui.dim(summary.empty.text)];
  const { compared, headline, header } = summary;
  const width = COST_LABEL + COST_AMOUNT + (compared ? COST_DIFF + COST_BASE : 0);
  // A pane narrower than the table puts each label on a line of its own, its figures under it.
  const stacked = Number.isFinite(columns) && columns < width;
  const labelled = (label, ...figures) =>
    stacked ? [label, ui.line(''.padEnd(COST_INDENT), ...figures)] : [ui.line(ui.cell(COST_LABEL, label), ...figures)];
  const row = (one) => {
    const style = one.strong ? { weight: 'semibold' } : {};
    return labelled(
      ui.text(one.label, style),
      ui.text(one.amount.padStart(COST_AMOUNT), style),
      one.diff
        ? ui.text(one.diff.text.padStart(COST_DIFF), {
            ...style,
            ...(ui.color(one.diff.tone) ? { color: ui.color(one.diff.tone) } : {}),
          })
        : null,
      one.base !== null ? ui.dim(one.base.padStart(COST_BASE)) : null,
    );
  };
  const part = (one) =>
    labelled(
      ui.dim(`  ${one.label}`),
      ''.padStart(COST_AMOUNT),
      differenceText(ui, one.diff, COST_DIFF),
      one.note ? ui.dim(`   ${one.note.text}`) : null,
    );
  const out = [
    headline.compared
      ? ui.line(
          ui.text(headline.text, { weight: 'semibold', color: ui.color(headline.tone) }),
          ` ${headline.versus}`,
          headline.early ? ui.text(`   ${headline.early}`, { color: ui.color('warning') }) : null,
        )
      : ui.dim(headline.text),
    ui.text(' '),
    ui.line(
      ui.cell(stacked ? COST_INDENT : COST_LABEL, ''),
      ui.dim(header.cost.terminal.padStart(COST_AMOUNT)),
      header.diff ? ui.dim(header.diff.terminal.padStart(COST_DIFF)) : null,
      header.base ? ui.dim(header.base.terminal.padStart(COST_BASE)) : null,
    ),
    ...summary.rows.flatMap((one) => (one.kind === 'part' ? part(one) : row(one))),
    ui.dim('─'.repeat(stacked ? columns : width)),
    ...row(summary.total),
    ...(summary.credits ? row(summary.credits) : []),
  ].filter(Boolean);
  if (summary.legacy) out.push(...dimLines(ui, summary.legacy.text, columns));
  if (summary.lost) out.push(ui.lostLine(summary.lost.press));
  return out;
}

// A breakdown row's name: an activity as its verb, a tier as its bars, a model or a route by name.
function groupName(ui, name) {
  if (name.kind === 'none') return ui.dim(name.text);
  if (name.kind === 'activity') return ui.activity(name.text);
  if (name.kind === 'tier') return ui.bars(name.text);
  return ui.text(name.text);
}

function breakdownLines(ui, breakdown, columns) {
  const { group } = breakdown;
  const out = [
    ui.line(
      ui.head(group.head),
      ...group.options.flatMap((option) => [
        ui.Button({
          key: option.key,
          label: option.label.terminal,
          ...(option.hotkey ? { hotkey: option.hotkey } : {}),
          variant: option.selected ? 'primary' : 'secondary',
          onPress: () => group.pick(option.value),
        }),
        ' ',
      ]),
      ui.dim(`  ${group.hint}`),
    ),
  ];
  if (breakdown.empty) return [...out, ui.dim(`  ${breakdown.empty.text}`)];
  const { header } = breakdown;
  const tail = !Number.isFinite(columns) || columns >= BREAKDOWN + TAIL;
  // A pane narrower than the row closes up the figures, then cuts into the name column.
  const narrow = Number.isFinite(columns) && columns < 4 + NAME + 8 + 10 + (header.diff ? 15 : 0);
  const repliesWidth = narrow ? 7 : 8;
  // `≈$123.45` and the space before it, which the narrowest pane gives up for a whole activity name.
  const costWidth = narrow ? Math.min(9, Math.max(8, columns - 32)) : 10;
  const diffWidth = narrow ? 12 : 15;
  // At least the two cells a child row's indent takes: the engine refuses a tree with a negative width.
  const nameWidth = narrow
    ? Math.max(2, Math.min(NAME, columns - 4 - repliesWidth - costWidth - (header.diff ? diffWidth : 0)))
    : NAME;
  out.push(
    ui.dim(
      `    ${''.padEnd(nameWidth)}${header.replies.terminal.padStart(repliesWidth)}${header.cost.terminal.padStart(costWidth)}${header.diff ? header.diff.terminal.padStart(diffWidth) : ''}${tail ? `   ${header.tail}` : ''}`,
    ),
  );
  const numbers = (one) => [
    `${one.replies.padStart(repliesWidth)}${one.cost.padStart(costWidth)}`,
    one.diff ? differenceText(ui, one.diff, diffWidth) : null,
  ];
  for (const row of breakdown.rows) {
    out.push(
      ui.line(
        '  ',
        ui.Button({ key: row.key, label: row.open ? '▾' : '▸', plain: true, onPress: row.toggle }),
        ' ',
        ui.cell(nameWidth, groupName(ui, row.name)),
        ...numbers(row),
        tail && row.tail ? ui.dim(`   ${row.tail}`) : null,
      ),
    );
    for (const child of row.children)
      out.push(ui.line('      ', ui.cell(nameWidth - 2, groupName(ui, child.name)), ...numbers(child)));
    if (row.note) out.push(...dimLines(ui, `      ${row.note.text}`, columns));
  }
  return out;
}

function compareLines(ui, compare, columns) {
  if (compare.unavailable) return [ui.dim(compare.unavailable)];
  // A pane narrower than the row closes up the label column and shortens the bars.
  const narrow = Number.isFinite(columns) && columns < 2 + 22 + BAR + LEDGER_AMOUNT + 11;
  const labelWidth = narrow ? 17 : 22;
  const bar = narrow ? Math.max(0, Math.min(BAR, columns - 2 - labelWidth - LEDGER_AMOUNT - 11)) : BAR;
  return [
    ...compare.rows.map((row) => {
      const filled = Math.max(0, Math.min(bar, Math.round(row.fill * bar)));
      return ui.line(
        '  ',
        ui.cell(labelWidth, ui.text(row.label, row.strong ? { weight: 'semibold' } : {})),
        ui.text('█'.repeat(filled), { color: ui.color(row.tone) }),
        ' '.repeat(bar - filled),
        row.cost.padStart(LEDGER_AMOUNT),
        row.diff ? differenceText(ui, row.diff, 11) : '',
      );
    }),
    ui.dim(`  ${compare.note.text}`),
  ];
}

function trendLines(ui, trend, toggle) {
  if (trend.single) return [ui.line(ui.head(trend.head), ui.dim(`  ${trend.single.terminal}   `), toggle)];
  return [
    ui.line(
      ui.head(`${trend.head} `),
      ui.trend({ points: trend.points, labels: trend.chart.labels, alt: trend.chart.alt, tone: trend.chart.tone }),
      ui.dim(`  ${trend.peak.terminal}   `),
      toggle,
    ),
  ];
}

function insightLines(ui, insights, columns) {
  if (!insights) return [];
  return [
    ui.text(' '),
    ui.line(ui.head(insights.head), ui.dim(` · ${insights.hint.terminal}`)),
    ...insights.items.map((item) => insightLine(ui, item, columns)),
  ];
}

function insightLine(ui, item, columns) {
  const button = (b) => (b ? ui.Button({ key: b.key, label: b.label, onPress: b.press }) : null);
  if (item.kind === 'switch') return ui.line(`  ${item.text}  `, button(item.button));
  return ui.line(
    '  ',
    ...(item.activity ? [ui.activity(item.activity), ui.dim(' · ')] : []),
    item.tier ? ui.bars(item.tier) : ui.dim(item.notRouted.terminal),
    ` ${item.text}`,
    item.route && (!Number.isFinite(columns) || columns >= INSIGHT_ROUTE) ? ui.dim(` · ${item.route}`) : null,
    '  ',
    button(item.button),
  );
}

// The cache writes: each cause with its replies, tokens and cost, then each model's read share and hit rate.
function cacheLines(ui, cache, columns) {
  if (!cache) return [];
  const { causes, models } = cache;
  const head = causes.header;
  const modelHead = models.header;
  // A narrow pane cuts into the cause column, and puts each model's figures under its name.
  const causeWidth = Number.isFinite(columns) ? Math.max(0, Math.min(CACHE_NAME, columns - 4 - 8 - 9 - 9)) : CACHE_NAME;
  const stacked = Number.isFinite(columns) && columns < 4 + CACHE_NAME + 8 + 9 + 9 + 9;
  const modelWidth = stacked ? 0 : CACHE_NAME;
  return [
    ui.text(' '),
    ui.line(ui.head(cache.head), ui.dim(` · ${cache.hint.terminal}`)),
    ui.dim(
      `    ${head.cause.padEnd(causeWidth)}${head.replies.padStart(8)}${head.tokens.padStart(9)}${head.cost.padStart(9)}`,
    ),
    ...causes.rows.map((row) => {
      const text = (value) => (row.tone === 'muted' ? ui.dim(value) : ui.text(value, { color: ui.color(row.tone) }));
      return ui.line(
        '    ',
        ui.cell(causeWidth, row.tone === 'muted' ? ui.dim(row.label) : ui.text(row.label)),
        text(row.replies.padStart(8)),
        text(row.tokens.padStart(9)),
        text(row.cost.padStart(9)),
      );
    }),
    ui.dim(`  ${cache.total.terminal}`),
    ui.text(' '),
    ui.dim(
      `    ${(stacked ? '' : modelHead.model).padEnd(modelWidth)}${modelHead.replies.padStart(8)}${modelHead.read.padStart(9)}${modelHead.hit.padStart(9)}${modelHead.writes.padStart(9)}`,
    ),
    ...models.rows.flatMap((row) => {
      const figures = `${row.replies.padStart(8)}${row.read.padStart(9)}${row.hit.padStart(9)}${row.writes.padStart(9)}`;
      return stacked
        ? [ui.text(`  ${row.name}`), ui.line('    ', figures)]
        : [ui.line('    ', ui.cell(CACHE_NAME, row.name), figures)];
    }),
    ...dimLines(ui, `  ${models.hint.terminal}`, columns),
  ];
}

const squareParts = (ui, squares) => squares.runs.map((run) => colored(ui, run.tone, run.text));

// The names go under the strip where both do not fit on one row.
const split = (summary, columns) => {
  const namesWidth = summary.names.reduce((n, { text }, i) => n + (i ? 3 : 0) + text.length, 0);
  return Number.isFinite(columns) && 2 + summary.strip.width + 2 + namesWidth > columns;
};

function agentLines(ui, agents, columns) {
  const out = [ui.line(ui.head(agents.head), ui.dim(agents.scope))];
  const undated = agents.undated ? [ui.dim(`  ${agents.undated.text}`)] : [];
  if (agents.empty)
    return [
      ...out,
      ui.dim(`  ${agents.empty.text}`),
      ...undated,
      ...(agents.older ? [ui.dim(`  ${agents.older}`)] : []),
    ];
  const { summary } = agents;
  const narrow = Number.isFinite(columns) && columns < AGENT_ROW;
  // Without the cost column a still narrower pane cuts into the type column.
  const typeWidth = narrow ? Math.max(10, Math.min(AGENT_TYPE, columns - (AGENT_ROW - AGENT_TYPE - 9))) : AGENT_TYPE;
  const strip = squareParts(ui, summary.strip);
  const names = summary.names.flatMap((one, i) => [i ? ui.dim(' · ') : null, colored(ui, one.tone, one.text)]);
  out.push(
    ...(split(summary, columns)
      ? [ui.line('  ', ...strip), ui.line('  ', ...names)]
      : [ui.line('  ', ...strip, '  ', ...names)]),
  );
  // Where a row would wrap, its last part goes on a line of its own: Ink would break it mid-word.
  const fits = (...texts) => !Number.isFinite(columns) || 2 + texts.join('').length <= columns;
  const { moved, kept, total, verdict } = summary;
  out.push(
    ...(fits(total, ' · ', moved.terminal, ' · ', kept.terminal)
      ? [ui.line(`  ${total}`, ui.dim(' · '), moved.terminal, ui.dim(' · '), kept.terminal)]
      : [ui.line(`  ${total}`, ui.dim(' · '), moved.terminal), ui.line(`  ${kept.terminal}`)]),
  );
  if (verdict?.priced) {
    const head = ui.text(verdict.text, { weight: 'semibold', color: ui.color(verdict.tone) });
    out.push(
      ...(fits(verdict.text, verdict.versus, verdict.on)
        ? [ui.line('  ', head, verdict.versus, ui.dim(verdict.on))]
        : [ui.line('  ', head, verdict.versus), ui.dim(`  ${verdict.on.trim()}`)]),
    );
  } else if (verdict) out.push(ui.dim(`  ${verdict.text}`));
  if (agents.trend)
    out.push(
      ui.line(
        `  ${agents.trend.label} `,
        ui.text(ui.blocks(agents.trend.values.slice(-TREND_DAYS)), { weight: 'semibold' }),
        ui.dim(`  ${agents.trend.peak.terminal}`),
      ),
    );
  out.push(...undated);
  const cost = (one) => (one.tone === 'muted' ? ui.dim(one.text.padStart(9)) : one.text.padStart(9));
  const pick = (one) => (one.dash ? ui.dim(one.text.padStart(9)) : differenceText(ui, one, 11));
  for (const group of agents.groups) {
    out.push(
      ui.text(' '),
      ui.line(ui.text(`  ${group.head}`, { weight: 'semibold' }), ui.dim(` · ${group.hint.terminal}`)),
    );
    if (group.header)
      out.push(
        ui.dim(
          `    ${group.header.type.padEnd(typeWidth)}${group.header.agents.padEnd(AGENT_SQUARES + 3)}${narrow ? '' : group.header.cost.padStart(9)}${group.header.pick.padStart(9)}`,
        ),
      );
    for (const row of group.rows) {
      out.push(
        ui.line(
          '  ',
          ui.Button({ key: row.key, label: row.open ? '▾' : '▸', plain: true, onPress: row.toggle }),
          ' ',
          ui.cell(typeWidth, clipped(row.name.terminal, typeWidth)),
          ui.cell(
            AGENT_SQUARES,
            ui.line(...squareParts(ui, row.squares), row.squares.rest ? ui.dim(row.squares.rest) : null),
          ),
          row.agents.padStart(3),
          narrow ? null : cost(row.cost),
          row.pick ? pick(row.pick) : null,
          row.why && !narrow ? ui.dim(`  ${row.why.terminal}`) : null,
        ),
      );
      for (const child of row.children)
        out.push(
          ui.line(
            '      ',
            ui.cell(17, colored(ui, child.tone, child.text)),
            ui.cell(15, ui.dim(child.detail)),
            narrow ? null : cost(child.cost),
            child.pick ? pick(child.pick) : null,
          ),
        );
      if (row.notes) out.push(...dimLines(ui, `      ${row.notes.text}`, columns));
    }
  }
  out.push(ui.text(' '), ...agents.legend.flatMap((one) => dimLines(ui, `  ${one.text}`, columns)));
  return out;
}

function deleteLine(ui, del) {
  if (!del.confirming)
    return ui.Button({ key: del.ask.key, label: del.ask.label, dimColor: true, onPress: del.ask.press });
  return ui.line(
    ui.text(`${del.question}  `, { color: ui.color('warning') }),
    ui.Button({ key: del.yes.key, label: del.yes.label, variant: 'primary', onPress: del.yes.press }),
    ' ',
    ui.Button({ key: del.no.key, label: del.no.label, onPress: del.no.press }),
  );
}
