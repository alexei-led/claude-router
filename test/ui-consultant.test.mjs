import assert from 'node:assert/strict';
import test from 'node:test';
import { renderBand, renderRouteLine } from '../lib/band.mjs';
import { DEFAULTS } from '../lib/config.mjs';
import { savingsLine } from '../lib/display.mjs';
import { renderPanel } from '../lib/panel.mjs';
import { lineId } from '../lib/route-line.mjs';
import { bandSegments, fitSegments, routeAdviceOf, routeLineSegments, sessionSegments } from '../lib/ui/model/band.mjs';
import { decisionsOf } from '../lib/ui/model/decisions.mjs';
import { frameOf } from '../lib/ui/model/frame.mjs';
import { nowOf } from '../lib/ui/model/now.mjs';
import { policyOf } from '../lib/ui/model/policy.mjs';
import { usageOf } from '../lib/ui/model/usage.mjs';
import { dayKey } from '../lib/usage.mjs';
import {
  byKey,
  CONFIG,
  controls,
  drain,
  ELEMENTS,
  find,
  harness,
  JEV_KEY,
  recorder,
  step,
  texts,
  unique,
} from './harness.mjs';
import { jevResponse, user } from './helpers.mjs';
import { NOW, SESSION } from './usage-fixtures.mjs';

const OFF = DEFAULTS;
const ON = { ...OFF, consultant: { ...OFF.consultant, enabled: true } };
const SONNET = 'claude-sonnet-5-6';
const OPUS = 'claude-opus-5-6';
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

test('Policy names no pair while off, and the pair without promising an inherited effort', () => {
  const off = policyOf(ctx(OFF, {})).consultant;
  assert.equal(off.selected, 'off');
  assert.equal(off.pair, null);
  const { actions, calls } = recorder();
  policyOf(ctx(OFF, {}, actions)).consultant.setPower('on');
  assert.deepEqual(calls, [['consultantPower', 'on']]);
  const config = { ...ON, consultant: { ...ON.consultant, switchWhen: { count: 3, minutes: 60 } } };
  const { consultant } = policyOf(ctx(config, VIEW));
  assert.deepEqual(consultant.pair, {
    terminal: 'on a move to high: Sonnet 5.6 asks Opus 5.6 at the route’s effort',
    graphical: 'On a move to high: Sonnet 5.6 asks Opus 5.6 at the route’s effort',
  });
  assert.equal(consultant.fields.switchWhen.control.text, 'from the file');
  assert.match(consultant.switchHelp.terminal, /3 consultations within 60 min/);
  const capped = policyOf(ctx({ ...ON, consultant: { ...ON.consultant, effort: 'max' } }, VIEW)).consultant;
  assert.equal(capped.pair.terminal, 'on a move to high: Sonnet 5.6 asks Opus 5.6 · xhigh');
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
  assert.match(words, /◆ consulting Opus 5\.6 · xhigh.*hard prompt · 34 s/);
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
test('Now and the route line name every consultation outcome', () => {
  for (const [outcome, followup, expected] of outcomes) {
    const at = followup ?? outcome;
    const row = rowOf(outcome, followup);
    const { actions } = recorder();
    const { turns } = decisionsOf(ON, [start, row], { advice: { [advice.id]: advice } }, actions);
    const [note] = turns[0].notes;
    assert.equal(note.lead, '◆', at);
    assert.ok(note.text.includes(expected), `${at}: ${note.text}`);
    assert.equal(note.action?.label ?? null, outcome === 'advice' ? 'Advice' : null, at);
    const words = segments(routeLineSegments(ON, { ...line, consult: row }))
      .map((part) => part.text ?? '')
      .join('');
    assert.ok(words.includes(expected), `${at}: ${words}`);
    assert.doesNotMatch(words, /avoided|\$2\.52/);
    assert.doesNotMatch(note.text, /avoided|\$2\.52/);
    if (followup === 'held') {
      assert.match(words, /◆ advice from Opus 5\.6 ≈\$0\.34 · no stronger model ran/);
      assert.match(note.text, /71 s · ≈\$0\.34/);
    }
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
      ['Opus 5.6 · xhigh', '3 req'],
      ['Sonnet 5.6 · xhigh', '…'],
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

test('Usage shows consultation cost and outcomes per trigger, added to the total but not the unrouted baseline', () => {
  const view = { ...VIEW, tab: 'usage', usageSession: SESSION, consultSession: CONSULT_SESSION };
  const { consultant, summary } = usageOf(ctx(ON, view));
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
  assert.deepEqual([cost.label, cost.amount, cost.diff.text], ['consultant · 3', '≈$0.74', '+$0.74']);
  assert.match(cost.base, /\$0\.00/);
  assert.deepEqual([summary.total.amount, summary.total.diff.text, summary.total.base], ['≈$5.04', '−$3.96', '≈$9.00']);
  const words = texts(
    renderPanel(ELEMENTS, ON, view, null, recorder().actions, { surface: 'desktop', columns: 112, now: NOW }),
  );
  for (const one of ['Consultant · 3', '≈$5.04', '−$3.96']) assert.ok(words.includes(one), one);
  const bare = usageOf(ctx(ON, { ...VIEW, usageSession: SESSION }));
  assert.equal(bare.consultant.empty, 'No consultations this session.');
  assert.ok(!bare.summary.rows.some((row) => row.label.startsWith('consultant')));
});

test('Usage suppresses avoided cost and net even with an older ledger, on both surfaces', () => {
  for (const surface of ['terminal', 'desktop']) {
    const view = { ...VIEW, tab: 'usage', consultSession: CONSULT_SESSION };
    const pane = renderPanel(ELEMENTS, ON, view, null, recorder().actions, { surface, columns: 112, now: NOW });
    const words = texts(pane).join(' ');
    assert.match(words, /advice ≈\$0\.74/);
    assert.match(words, /avg \d+ s/);
    assert.doesNotMatch(words, /avoid(ed|ance)|\bnet\b|\$2\.52/i);
  }
});

test('Usage distinguishes a stopped consultation from advice that did not reach the prompt', () => {
  const stopped = cell({ asked: 4, advice: 0, failed: 4, failures: { stopped: 1, unattached: 2 } });
  const view = {
    ...VIEW,
    tab: 'usage',
    consultSession: { days: { [dayKey(NOW)]: { [`hard|${OPUS}@xhigh`]: stopped } } },
  };
  for (const surface of ['terminal', 'desktop']) {
    const pane = renderPanel(ELEMENTS, ON, view, null, recorder().actions, { surface, columns: 112, now: NOW });
    const words = texts(pane).join('\n');
    assert.match(words, /4 failed/);
    assert.match(
      words,
      /failed: consultation stopped while waiting 1 · advice did not reach the prompt 2 · reason not recorded 1/,
    );
  }
});

test('only calls enter the asked total; a cancellation before the call is neither asked nor the pending one', () => {
  const counted = (readings) => {
    const consultSession = { days: { [dayKey(NOW)]: { [`hard|${OPUS}@xhigh`]: cell(readings) } } };
    const { consultant } = usageOf(ctx(ON, { ...VIEW, consultSession }));
    return { ...consultant, counts: consultant.counts.map((item) => item.text) };
  };
  const skipped = { user: 1, cheaper: 1, frequent: 1, budget: 1, unavailable: 1 };
  const all = counted({ asked: 6, advice: 4, held: 1, switched: 1, failed: 1, unseen: 1, skipped });
  assert.deepEqual(all.counts, [
    '6 asked',
    '1 held',
    '1 switched after advice',
    '1 failed',
    '1 stopped by you',
    '1 follow-up not observed',
    '1 pending',
    '4 skipped',
  ]);
  assert.equal(all.triggers[0].unseen, '1');
  assert.doesNotMatch(all.skipped, /by you/);
  const early = counted({ asked: 1, advice: 1, skipped: { user: 1 } });
  assert.deepEqual(early.counts, ['1 asked', '0 held', '0 switched after advice', '1 pending', '1 skipped']);
  assert.equal(early.skipped, 'skipped: stopped before asking 1');
});

test('a session with only a failed call or a preflight skip shows zero cost, not the empty state, everywhere', () => {
  for (const readings of [
    { advice: 0, failed: 1 },
    { asked: 0, advice: 0, skipped: { cheaper: 1 } },
  ]) {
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
  }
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

const HARD_TURN = 'hard-turn';
// The pane and the band callbacks as the real hooks bind them.
const ADVICE = 'Check that the import path clears the cache.';
const COLUMNS = 96;

async function warmConsultant(complete) {
  const h = harness(JEV_KEY);
  h.model(SONNET);
  h.usage({ context: { tokens: 150_000 }, rateLimits: [] });
  h.files.set(
    CONFIG,
    JSON.stringify({
      routingEngine: 'table',
      policy: { upgradeVotes: 1, upgradeBase: 0.5, upgradeSlope: 0, reviewEveryRequests: 0 },
      consultant: { enabled: true, switchWhen: 'never', timeoutSeconds: 7 },
      routes: { micro: { model: 'sonnet', effort: 'low' }, low: { model: 'sonnet', effort: 'high' } },
    }),
  );
  let tier = 'low';
  h.http(async () => ({
    ok: true,
    status: 200,
    headers: {},
    text: JSON.stringify(jevResponse(tier, { [tier]: 1 }, 0, { code: 1 }, 'produce')),
  }));
  h.$.model = { complete };
  await h.event('session.start', { cwd: '/fixture/project', surface: 'terminal', isInteractive: true });
  const messages = [user('Warm-up task')];
  h.messages(async () => messages);
  const reply = (turnId) =>
    drain(
      h.step({ ...step, turnId, model: SONNET, effort: 'low' }, (req) => ({
        usage: {
          model: req.model,
          input_tokens: 100,
          cache_read_input_tokens: 149_900,
          cache_creation_input_tokens: 0,
          output_tokens: 200,
        },
      })),
    );
  await h.event('turn.start', { turnId: 'warm', text: 'Warm-up task' });
  await reply('warm');
  await h.event('turn.complete', { turnId: 'warm', isAborted: false });
  const submit = async () => {
    tier = 'high';
    let received;
    await h.submit({ text: 'Do the hard work', origin: { kind: 'composer' } }, async (event) => {
      received = event;
      messages.push(user(event.text));
      await h.event('turn.start', { turnId: HARD_TURN, text: event.text });
    });
    await reply(HARD_TURN);
    await h.event('turn.complete', { turnId: HARD_TURN, isAborted: false });
    return received;
  };
  return { h, submit };
}

for (const outcome of ['advice', 'skip', 'failure', 'newer prompt']) {
  test(`the waiting row updates and stops ticking after ${outcome}`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 21) });
    const started = Promise.withResolvers();
    const answered = Promise.withResolvers();
    t.after(() => answered.resolve({ isAnswered: false }));
    const { h, submit } = await warmConsultant((_request, { signal }) => {
      signal.addEventListener('abort', () => answered.resolve({ isAnswered: false }), { once: true });
      started.resolve();
      return answered.promise;
    });
    const submitted = submit();
    await Promise.race([started.promise, submitted.then(() => assert.fail('the consultation did not start'))]);
    const band = h.mountComponent(
      'AbovePrompt',
      { bodyColumns: COLUMNS },
      { surface: 'terminal', next: async () => null },
    );
    const elapsed = async () => /hard prompt ·\s*(\d+ s)/.exec(texts(await band()).join(' '))?.[1];
    assert.equal(await elapsed(), '0 s');

    let storeCalls = 0;
    for (const [name, call] of Object.entries(h.$.store)) {
      h.$.store[name] = (...args) => {
        storeCalls++;
        return call(...args);
      };
    }
    for (const seconds of [1, 2]) {
      t.mock.timers.tick(1_000);
      const before = storeCalls;
      await h.advanceClock(1_000);
      assert.equal(storeCalls, before, 'refreshing the band must not touch the store');
      assert.equal(await elapsed(), `${seconds} s`);
    }

    if (outcome === 'skip') await byKey(await band(), 'consultant-skip').props.onPress();
    else if (outcome === 'newer prompt') await h.submit({ text: 'A different prompt', origin: { kind: 'composer' } });
    else if (outcome === 'failure') answered.resolve({ isAnswered: false, reason: 'api-error' });
    else answered.resolve({ isAnswered: true, text: ADVICE, usage: { input_tokens: 2_000, output_tokens: 6_600 } });

    const received = await submitted;
    assert.equal(h.requests.at(-1).model, outcome === 'advice' ? SONNET : OPUS);
    if (outcome === 'advice') assert.ok(received.context.at(-1).includes(ADVICE));
    else assert.deepEqual(received.context ?? [], []);
    if (outcome === 'skip' || outcome === 'newer prompt')
      assert.ok(texts(await h.render()).some((line) => line.includes('skipped by you')));
    assert.equal(await elapsed(), undefined);
    t.mock.timers.tick(2_000);
    assert.equal(await h.advanceClock(2_000), 0);
  });
}

test('a completed Table consultation opens the same advice in Now and on the placed route line', async () => {
  const { h, submit } = await warmConsultant(async () => ({
    isAnswered: true,
    text: ADVICE,
    usage: { input_tokens: 2_000, output_tokens: 6_600 },
  }));
  await submit();
  const placed = h.mountComponent(
    'Placed',
    { plugin: h.$.plugin.name, id: lineId(HARD_TURN) },
    { surface: 'desktop', viewport: { columns: COLUMNS } },
  );
  const now = await h.render();
  const advice = controls(now).find(({ key }) => key?.startsWith('consultant-advice:'));
  assert.ok(advice);
  const { key } = advice;
  assert.notEqual(key, `consultant-advice:${HARD_TURN}`);
  assert.ok(!texts(now).includes(ADVICE));
  await byKey(await placed(), key).props.onPress();
  assert.ok(texts(await placed()).includes(ADVICE));
  const open = await h.render();
  assert.ok(texts(open).includes(ADVICE));
  await byKey(open, key).props.onPress();
  assert.ok(!texts(await placed()).includes(ADVICE));
});
