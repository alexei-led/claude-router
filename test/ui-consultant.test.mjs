import assert from 'node:assert/strict';
import test from 'node:test';
import { renderBand, renderRouteLine } from '../lib/band.mjs';
import { DEFAULTS } from '../lib/config.mjs';
import { savingsLine } from '../lib/display.mjs';
import { renderPanel } from '../lib/panel.mjs';
import { bandSegments, fitSegments, routeAdviceOf, routeLineSegments, sessionSegments } from '../lib/ui/model/band.mjs';
import { decisionsOf } from '../lib/ui/model/decisions.mjs';
import { frameOf } from '../lib/ui/model/frame.mjs';
import { nowOf } from '../lib/ui/model/now.mjs';
import { policyOf } from '../lib/ui/model/policy.mjs';
import { usageOf } from '../lib/ui/model/usage.mjs';
import { dayKey } from '../lib/usage.mjs';
import { byKey, ELEMENTS, find, recorder, texts, unique } from './harness.mjs';
import { NOW, SESSION } from './usage-fixtures.mjs';

const OFF = DEFAULTS;
const ON = { ...OFF, consultant: { ...OFF.consultant, enabled: true } };
const SONNET = 'claude-sonnet-5-5';
const OPUS = 'claude-opus-5-5';
const TURN = 'turn-1';
const VIEW = {
  mode: 'auto',
  phase: 'ready',
  nativeModel: SONNET,
  consultant: { ...ON.consultant, pair: { fromModel: SONNET, toModel: OPUS, effort: 'xhigh', tier: 'high' } },
};
const ctx = (config, view, actions = recorder().actions) => ({
  config,
  view,
  actions,
  usage: null,
  modelOptions: Object.keys(config.models),
  now: NOW,
  columns: 96,
  surface: 'terminal',
  pluginId: 'router',
});

test('Policy shows Consultant off without naming a pair', () => {
  const consultant = policyOf(ctx(OFF, {})).consultant;
  assert.equal(consultant.selected, 'off');
  assert.equal(consultant.pair, null);
  const { actions, calls } = recorder();
  policyOf(ctx(OFF, {}, actions)).consultant.setPower('on');
  assert.deepEqual(calls, [['consultantPower', 'on']]);
});

test('Policy names the pair without promising the previewed effort when effort is inherited', () => {
  const config = { ...ON, consultant: { ...ON.consultant, switchWhen: { count: 3, minutes: 60 } } };
  const { consultant } = policyOf(ctx(config, VIEW));
  assert.deepEqual(consultant.pair, {
    terminal: 'on a move to high: Sonnet 5.5 asks Opus 5.5 at the route’s effort',
    graphical: 'On a move to high: Sonnet 5.5 asks Opus 5.5 at the route’s effort',
  });
  assert.equal(consultant.fields.switchWhen.control.text, 'from the file');
  assert.match(consultant.switchHelp.terminal, /3 consultations within 60 min/);
});

test('Policy names an explicit effort as capped by the adviser', () => {
  const config = { ...ON, consultant: { ...ON.consultant, effort: 'max' } };
  const { consultant } = policyOf(ctx(config, VIEW));
  assert.equal(consultant.pair.terminal, 'on a move to high: Sonnet 5.5 asks Opus 5.5 · xhigh');
});

test('changing Ask on is marked on Policy and goes into the existing Save bar', () => {
  const { actions, calls } = recorder();
  const input = ctx(ON, { ...VIEW, consultantDraft: { when: ['failure'] } }, actions);
  const { when } = policyOf(input).consultant.fields;
  assert.equal(when.changed, true);
  assert.equal(when.control.text, 'repeated failures');
  when.control.pick('both');
  assert.deepEqual(calls, [['tune', 'consultant.when', ['hard', 'failure']]]);
  const frame = frameOf(input, 'policy');
  assert.equal(frame.unsaved.policy, true);
  assert.equal(frame.bar.count, 1);
  assert.deepEqual(
    frame.bar.rows.map(({ key, before, after }) => [key, before, after]),
    [['consultant.when', 'hard prompts and repeated failures', 'repeated failures']],
  );
});

test('an allow-list model restriction does not offer an unavailable Consultant model', () => {
  const { consultant } = policyOf({ ...ctx(ON, VIEW), modelOptions: ['opus'] });
  const options = consultant.fields.model.control.options;
  assert.deepEqual(
    options.map(({ value }) => value),
    ['target', 'model:opus'],
  );
});

const waiting = { id: 'request-1', model: OPUS, effort: 'xhigh', trigger: 'hard', startedAt: NOW - 34_000 };
const segments = (segmentsOf) => segmentsOf.flatMap((one) => one.parts);

test('the waiting band shows the trigger and elapsed time and can skip even when narrow', () => {
  const { actions, calls } = recorder();
  const waitingBand = bandSegments(ON, { ...VIEW, consulting: waiting }, null, actions, NOW);
  const words = segments(waitingBand)
    .map((one) => one.text ?? '')
    .join('');
  assert.match(words, /◆ consulting Opus 5\.5 · xhigh.*hard prompt · 34 s/);
  const skip = segments(fitSegments(waitingBand, 34)).find((one) => one.button?.label === 'Skip')?.button;
  assert.equal(skip.key, 'consultant-skip');
  skip.onPress();
  assert.deepEqual(calls, [['consultantSkip']]);
});

test('Esc stops the prompt on terminal; graphical waiting bands offer Skip without an Esc hint', () => {
  const { actions } = recorder();
  const view = { ...VIEW, consulting: waiting };
  const draw = (surface) => renderBand(ELEMENTS, ON, view, null, { columns: 112, now: NOW, surface }, actions);
  assert.match(texts(draw('terminal')).join(' '), /esc stops the prompt/);
  for (const surface of ['desktop', 'mobile']) {
    const band = draw(surface);
    assert.equal(byKey(band, 'consultant-skip').props.label, 'Skip');
    assert.doesNotMatch(texts(band).join(' '), /esc/i);
  }
});

const line = { model: SONNET, effort: 'xhigh', tier: 'medium', reason: 'upgrade', activity: 'code', turnId: TURN };
const start = {
  kind: 'start',
  turnId: TURN,
  at: NOW - 71_000,
  route: `${SONNET}@xhigh`,
  tier: 'medium',
  activity: 'code',
};
const advice = {
  id: 'advice-1',
  trigger: 'hard',
  text: 'Check the import path.\nDo not assume success.',
  model: OPUS,
  at: NOW,
};
const rowOf = (outcome, followup) => ({
  kind: 'consult',
  id: advice.id,
  turnId: TURN,
  at: NOW,
  trigger: 'hard',
  model: OPUS,
  effort: 'xhigh',
  usd: outcome === 'advice' ? 0.34 : 0,
  ms: outcome === 'advice' ? 71_000 : 0,
  avoidedUsd: followup === 'held' ? 2.52 : 0,
  outcome,
  followup,
});
const outcomes = [
  ['advice', null, 'advice received'],
  ['advice', 'held', 'no stronger model ran'],
  ['advice', 'switched', 'switched after advice'],
  ['advice', 'unseen', 'follow-up not observed'],
  ['skipped:cheaper', null, 'switch cheaper than advice'],
  ['skipped:frequent', null, 'advice costs over a switch or reached the limit'],
  ['skipped:budget', null, 'not enough budget for advice'],
  ['skipped:user', null, 'skipped by you'],
  ['skipped:unavailable', null, 'consultant unavailable'],
  ['failed:timeout', null, 'consultant timed out'],
  ['failed:error', null, 'consultant could not answer'],
  ['failed:empty', null, 'consultant returned no advice'],
  ['failed:stopped', null, 'consultation stopped while waiting'],
  ['failed:unattached', null, 'advice did not reach the prompt'],
];
for (const [outcome, followup, expected] of outcomes)
  test(`Now and the route line name ${followup ?? outcome}`, () => {
    const row = rowOf(outcome, followup);
    const { actions } = recorder();
    const { turns } = decisionsOf(ON, [start, row], { advice: { [advice.id]: advice } }, actions);
    const [note] = turns[0].notes;
    assert.equal(note.lead, '◆');
    assert.ok(note.text.includes(expected));
    assert.equal(note.action?.label ?? null, outcome === 'advice' ? 'Advice' : null);
    const parts = segments(routeLineSegments(ON, { ...line, consult: row }));
    const words = parts.map((part) => part.text ?? '').join('');
    assert.ok(words.includes(expected));
    assert.doesNotMatch(words, /avoided|\$2\.52/);
    assert.doesNotMatch(note.text, /avoided|\$2\.52/);
    if (followup === 'held') {
      assert.match(words, /◆ advice from Opus 5\.5 ≈\$0\.34 · no stronger model ran/);
      assert.match(note.text, /71 s · ≈\$0\.34/);
    }
  });

for (const surface of ['terminal', 'desktop'])
  test(`${surface} exposes the same actions and unchecked text in Now and the route line`, () => {
    const { actions, calls } = recorder();
    const consulting = { ...VIEW, consulting: waiting };
    const band = renderBand(ELEMENTS, ON, consulting, null, { surface, columns: 80, now: NOW }, actions);
    byKey(band, 'consultant-skip').props.onPress();
    const opts = { surface, columns: 96, now: NOW };
    const policy = unique(renderPanel(ELEMENTS, ON, { ...VIEW, tab: 'policy' }, null, actions, opts));
    byKey(policy, 'consultant-power').props.onPress();
    const row = rowOf('advice', 'held');
    const view = { ...VIEW, decisionRows: [start, row], advice: { [advice.id]: advice } };
    const toggleKey = `consultant-advice:${advice.id}`;
    const panelOf = (extra) => unique(renderPanel(ELEMENTS, ON, { ...view, ...extra }, null, actions, opts));
    const closed = panelOf({});
    const adviceLines = advice.text.split('\n');
    assert.ok(!adviceLines.some((line) => texts(closed).includes(line)));
    byKey(closed, toggleKey).props.onPress();
    const open = panelOf({ adviceOpen: [advice.id] });
    assert.ok(adviceLines.every((line) => texts(open).includes(line)));
    assert.ok(texts(open).some((text) => text.includes('unchecked')));
    byKey(open, toggleKey).props.onPress();
    const route = { ...line, consult: row, advice };
    const routeOpts = { ...opts, consultantAdvice: actions.consultantAdvice };
    const routeClosed = renderRouteLine(ELEMENTS, ON, route, routeOpts);
    for (const tree of [closed, routeClosed]) assert.doesNotMatch(texts(tree).join(' '), /avoided|\$2\.52/);
    byKey(routeClosed, toggleKey).props.onPress();
    const routeOpen = unique(renderRouteLine(ELEMENTS, ON, { ...route, adviceOpen: true }, routeOpts));
    assert.ok(adviceLines.every((line) => texts(routeOpen).includes(line)));
    assert.equal(byKey(routeOpen, toggleKey).props.label, 'Close');
    assert.deepEqual(calls, [
      ['consultantSkip'],
      ['consultantPower', 'off'],
      ...Array.from({ length: 3 }, () => ['consultantAdvice', advice.id]),
    ]);
  });

const markdown = [
  '## Review ##',
  '* **Check** `cache_key` and _rerun_ the test.',
  '- Keep **`a_b * c`** unchanged.',
  '',
  '```js',
  '  const x = "**literal**";',
  '  # literal code',
  '```',
  'Finish\u0007.',
].join('\n');
const adviceDrawings = (elements, surface) => {
  const { actions } = recorder();
  const row = rowOf('advice', 'held');
  const marked = { ...advice, text: markdown };
  const view = { ...VIEW, decisionRows: [start, row], advice: { [advice.id]: marked }, adviceOpen: [advice.id] };
  const opts = { surface, columns: 112, now: NOW, consultantAdvice: actions.consultantAdvice };
  return [
    renderPanel(elements, ON, view, null, actions, opts),
    renderRouteLine(elements, ON, { ...line, consult: row, advice: marked, adviceOpen: true }, opts),
  ];
};

const withMarkdown = { ...ELEMENTS, Markdown: (props) => ({ type: 'Markdown', props }) };
for (const surface of ['terminal', 'desktop'])
  test(`${surface} plain-text advice keeps bullets and code lines without exposing markup`, () => {
    for (const tree of adviceDrawings(surface === 'terminal' ? withMarkdown : ELEMENTS, surface)) {
      const words = texts(tree);
      for (const line of [
        'Review',
        '* Check cache_key and rerun the test.',
        '- Keep a_b * c unchanged.',
        '  const x = "**literal**";',
        '  # literal code',
        'Finish.',
      ])
        assert.ok(words.includes(line), line);
      assert.equal(find(tree, (node) => node.type === 'Markdown').length, 0);
      assert.ok(!words.includes('## Review ##'));
      assert.ok(!words.includes('```js'));
      assert.ok(!words.includes('```'));
    }
  });

test('desktop advice sends sanitized text to the Markdown element in Now and Placed', () => {
  for (const tree of adviceDrawings(withMarkdown, 'desktop')) {
    const blocks = find(tree, (node) => node.type === 'Markdown');
    assert.deepEqual(
      blocks.map(({ props }) => props),
      [{ text: markdown.replace('\u0007', '') }],
    );
  }
});

test('two consultations in one turn keep separate advice buttons and bodies', () => {
  const hard = rowOf('advice', 'held');
  const failure = { ...hard, id: 'advice-2', trigger: 'failure' };
  const rows = [start, hard, failure];
  const { actions, calls } = recorder();
  const open = decisionsOf(
    ON,
    rows,
    {
      advice: {
        [hard.id]: advice,
        [failure.id]: { ...advice, id: failure.id, text: 'Retest the failed command.' },
      },
      adviceOpen: [failure.id],
    },
    actions,
  );
  const [hardNote, failureNote] = open.turns[0].notes;
  assert.equal(hardNote.action.key, `consultant-advice:${hard.id}`);
  assert.equal(failureNote.action, null);
  assert.deepEqual(open.advicePanels[0].lines, ['Retest the failed command.']);
  hardNote.action.onPress();
  open.advicePanels[0].close.onPress();
  assert.deepEqual(calls, [
    ['consultantAdvice', hard.id],
    ['consultantAdvice', failure.id],
  ]);
});

test('a review and end arriving after a different start stay with their turn ID', () => {
  const { turns } = decisionsOf(ON, [
    start,
    { ...start, turnId: 'later', at: NOW, activity: 'read' },
    { ...start, kind: 'review', at: NOW + 5_000, route: `${OPUS}@xhigh` },
    rowOf('advice', 'switched'),
    { kind: 'end', turnId: TURN, at: NOW + 16_000, requests: 3 },
  ]);
  assert.deepEqual(
    turns.map(({ route, calls }) => [route, calls]),
    [
      ['Opus 5.5 · xhigh', '3 req'],
      ['Sonnet 5.5 · xhigh', '…'],
    ],
  );
  assert.equal(turns[0].notes[0].lead, '◆');
});

test('a resumed consultation can show its outcome but no button without in-memory advice', () => {
  const row = rowOf('advice', 'held');
  const { actions } = recorder();
  const decisions = decisionsOf(ON, [start, row], { adviceOpen: [advice.id] }, actions);
  assert.equal(decisions.turns[0].notes[0].action, null);
  assert.deepEqual(decisions.advicePanels, []);
  assert.equal(routeAdviceOf(ON, { ...line, consult: row, adviceOpen: true }), null);
});

test('Usage for an enabled consultant without records has no cost row', () => {
  const model = usageOf(ctx(ON, { ...VIEW, usageSession: SESSION }));
  assert.equal(model.consultant.empty, 'No consultations this session.');
  assert.ok(!model.summary.rows.some((row) => row.label.startsWith('consultant')));
});

const cell = (readings) => ({
  asked: 1,
  advice: 1,
  held: 0,
  switched: 0,
  failed: 0,
  usd: 0,
  avoidedUsd: 0,
  ms: 0,
  skipped: {},
  ...readings,
});
const CONSULT_SESSION = {
  days: {
    [dayKey(NOW)]: {
      [`hard|${OPUS}@xhigh`]: cell({ held: 1, usd: 0.34, avoidedUsd: 2.52, ms: 71_000, skipped: { cheaper: 1 } }),
      [`failure|${OPUS}@xhigh`]: cell({ asked: 2, switched: 1, usd: 0.4, ms: 80_000, skipped: { user: 1 } }),
    },
  },
};

for (const surface of ['terminal', 'desktop'])
  test(`${surface} shows the Consultant section only when on or the selected period has records`, () => {
    const draw = (config, view) =>
      renderPanel(
        ELEMENTS,
        config,
        { ...VIEW, tab: 'usage', consultant: undefined, ...view },
        null,
        recorder().actions,
        {
          surface,
          columns: 112,
          now: NOW,
        },
      );
    const title = surface === 'terminal' ? 'CONSULTANT (experimental)' : 'Consultant (experimental)';
    assert.ok(!texts(draw(OFF, {})).includes(title));
    const policy = draw(OFF, { tab: 'policy' });
    assert.equal(byKey(policy, 'consultant-power').type, 'Button');
    assert.ok(texts(policy).includes('experimental'));
    assert.ok(texts(draw(ON, {})).includes('No consultations this session.'));
    const consultStore = {
      days: {
        [dayKey(NOW - 86_400_000)]: {
          [`hard|${OPUS}@xhigh`]: cell({ asked: 0, advice: 0, skipped: { cheaper: 1 } }),
        },
      },
    };
    assert.ok(!texts(draw(OFF, { usagePeriod: 'today', consultStore })).includes(title));
    const history = texts(draw(OFF, { usagePeriod: 'all', consultStore }));
    assert.ok(history.includes(title));
    assert.ok(history.includes('consultant off'));
    assert.ok(history.includes('skipped: switch cheaper than advice 1'));
  });

test('Usage shows consultation cost and outcomes with a row for each trigger', () => {
  const model = usageOf(ctx(ON, { ...VIEW, usageSession: SESSION, consultSession: CONSULT_SESSION }));
  const { consultant, summary } = model;
  assert.equal(consultant.empty, null);
  assert.deepEqual(
    consultant.counts.map((reading) => reading.text),
    ['3 asked', '1 held', '1 switched after advice', '1 stopped by you', '1 skipped'],
  );
  assert.deepEqual(
    consultant.triggers.map(({ label, asked, cost }) => [label, asked, cost]),
    [
      ['Hard prompt', '1', '≈$0.34'],
      ['Repeated failure', '2', '≈$0.40'],
    ],
  );
  assert.equal(consultant.skipped, 'skipped: switch cheaper than advice 1');
  const cost = summary.rows.at(-1);
  assert.equal(cost.label, 'consultant · 3');
  assert.equal(cost.amount, '≈$0.74');
  assert.equal(cost.diff.text, '+$0.74');
  assert.match(cost.base, /\$0\.00/);
});

for (const surface of ['terminal', 'desktop'])
  test(`${surface} Usage suppresses avoided cost and net even with an older ledger`, () => {
    const view = { ...VIEW, tab: 'usage', consultSession: CONSULT_SESSION };
    const pane = renderPanel(ELEMENTS, ON, view, null, recorder().actions, { surface, columns: 112, now: NOW });
    const words = texts(pane).join(' ');
    assert.match(words, /advice ≈\$0\.74/);
    assert.match(words, /avg \d+ s/);
    assert.doesNotMatch(words, /avoid(ed|ance)|\bnet\b|\$2\.52/i);
  });

for (const surface of ['terminal', 'desktop'])
  test(`${surface} Usage distinguishes a stopped consultation from advice that did not reach the prompt`, () => {
    const consultSession = {
      days: {
        [dayKey(NOW)]: {
          [`hard|${OPUS}@xhigh`]: cell({ asked: 4, advice: 0, failed: 4, failures: { stopped: 1, unattached: 2 } }),
        },
      },
    };
    const view = { ...VIEW, tab: 'usage', consultSession };
    const pane = renderPanel(ELEMENTS, ON, view, null, recorder().actions, { surface, columns: 112, now: NOW });
    const words = texts(pane).join('\n');
    assert.match(words, /4 failed/);
    assert.match(
      words,
      /failed: consultation stopped while waiting 1 · advice did not reach the prompt 2 · reason not recorded 1/,
    );
  });

test('only calls enter the asked total; pending and unseen follow-ups are distinct', () => {
  const consultSession = {
    days: {
      [dayKey(NOW)]: {
        [`hard|${OPUS}@xhigh`]: cell({
          asked: 6,
          advice: 4,
          held: 1,
          switched: 1,
          failed: 1,
          unseen: 1,
          skipped: { user: 1, cheaper: 1, frequent: 1, budget: 1, unavailable: 1 },
        }),
      },
    },
  };
  const view = { ...VIEW, consultSession };
  const { consultant } = usageOf(ctx(ON, view));
  assert.deepEqual(
    consultant.counts.map((item) => item.text),
    [
      '6 asked',
      '1 held',
      '1 switched after advice',
      '1 failed',
      '1 stopped by you',
      '1 follow-up not observed',
      '1 pending',
      '4 skipped',
    ],
  );
  assert.equal(consultant.triggers[0].unseen, '1');
  assert.doesNotMatch(consultant.skipped, /by you/);
});

test('an older cancellation before the call does not hide unrelated pending advice', () => {
  const consultSession = {
    days: {
      [dayKey(NOW)]: {
        [`hard|${OPUS}@xhigh`]: cell({ asked: 1, advice: 1, skipped: { user: 1 } }),
      },
    },
  };
  const { consultant } = usageOf(ctx(ON, { ...VIEW, consultSession }));
  assert.deepEqual(
    consultant.counts.map(({ text }) => text),
    ['1 asked', '0 held', '0 switched after advice', '1 pending', '1 skipped'],
  );
  assert.equal(consultant.skipped, 'skipped: stopped before asking 1');
});

test('the Usage pane adds advice to the total and unrouted comparison, not to the unrouted baseline', () => {
  const view = { ...VIEW, tab: 'usage', usageSession: SESSION, consultSession: CONSULT_SESSION };
  const { summary } = usageOf(ctx(ON, view));
  assert.equal(summary.total.amount, '≈$5.04');
  assert.equal(summary.total.diff.text, '−$3.96');
  assert.equal(summary.total.base, '≈$9.00');
  const words = texts(
    renderPanel(ELEMENTS, ON, view, null, recorder().actions, { surface: 'desktop', columns: 112, now: NOW }),
  );
  assert.ok(words.includes('Consultant · 3'));
  assert.ok(words.includes('≈$5.04'));
  assert.ok(words.includes('−$3.96'));
});

for (const [label, readings] of [
  ['a failed call', { advice: 0, failed: 1 }],
  ['a preflight skip', { asked: 0, advice: 0, skipped: { cheaper: 1 } }],
])
  test(`a session with only ${label} shows zero cost instead of the empty state everywhere`, () => {
    const consultSession = { days: { [dayKey(NOW)]: { [`hard|${OPUS}@xhigh`]: cell(readings) } } };
    const view = { ...VIEW, consultSession };
    const context = ctx(ON, view);
    const usage = usageOf(context);
    assert.equal(usage.consultant.empty, null);
    assert.equal(usage.summary.empty, null);
    assert.equal(usage.summary.rows.find(({ label }) => label.startsWith('consultant')).amount, '≈$0.00');
    const { session } = nowOf(context);
    assert.equal(session.empty, null);
    assert.equal(session.parts.find((part) => part.name === 'advice').amount, '≈$0.00');
    const band = segments(sessionSegments(ON, view, null, NOW))
      .map((part) => part.text)
      .join('');
    assert.match(band, /session ≈\$0\.00/);
    assert.doesNotMatch(band, /no replies yet/);
    assert.match(savingsLine(ON, view, null, NOW), /Session: ≈\$0\.00.*consultant \$0\.00/);
  });

test('the Now pane explains why the route was kept when the consultant advised', () => {
  const view = { ...VIEW, phase: 'routed', reason: 'consulted', tier: 'medium', selectedModel: SONNET, effort: 'high' };
  const words = texts(renderPanel(ELEMENTS, ON, view, null, recorder().actions, { columns: 112, now: NOW }));
  assert.ok(words.some((text) => text.includes('kept this model and asked a consultant')));
  const reasons = segments(routeLineSegments(ON, { ...line, reason: 'consulted' }))
    .map((part) => part.text)
    .join('');
  assert.match(reasons, /= consultant advised/);
});
