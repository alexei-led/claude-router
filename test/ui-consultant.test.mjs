import assert from 'node:assert/strict';
import test from 'node:test';
import { renderBand, renderRouteLine } from '../lib/band.mjs';
import { DEFAULTS } from '../lib/config.mjs';
import { renderPanel } from '../lib/panel.mjs';
import { bandSegments, fitSegments, routeAdviceOf, routeLineSegments } from '../lib/ui/model/band.mjs';
import { decisionsOf } from '../lib/ui/model/decisions.mjs';
import { frameOf } from '../lib/ui/model/frame.mjs';
import { policyOf } from '../lib/ui/model/policy.mjs';
import { usageOf } from '../lib/ui/model/usage.mjs';
import { dayKey } from '../lib/usage.mjs';
import { byKey, ELEMENTS, recorder, texts, unique } from './harness.mjs';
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
  consultant: { ...ON.consultant, pair: { fromModel: SONNET, toModel: OPUS, effort: 'xhigh' } },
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
  assert.deepEqual(calls, [['consultantPower']]);
});

test('Policy on names the resolved pair, and a configured count remains from the file', () => {
  const config = { ...ON, consultant: { ...ON.consultant, switchWhen: { count: 3, minutes: 60 } } };
  const { consultant } = policyOf(ctx(config, VIEW));
  assert.equal(consultant.pair.terminal, 'now: Sonnet 5.5 asks Opus 5.5 · xhigh');
  assert.equal(consultant.fields.switchWhen.control.text, 'from the file');
  assert.match(consultant.switchHelp.terminal, /3 consultations within 60 min/);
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
  ['advice', 'held', 'kept the model'],
  ['advice', 'switched', 'advice did not help · switched'],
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
    const { turns } = decisionsOf(ON, [start, row], { advice: { [TURN]: advice } }, actions);
    const [note] = turns[0].notes;
    assert.equal(note.lead, '◆');
    assert.ok(note.text.includes(expected));
    assert.equal(note.action?.label ?? null, outcome === 'advice' ? 'Advice' : null);
    const parts = segments(routeLineSegments(ON, { ...line, consult: row }));
    const words = parts.map((part) => part.text ?? '').join('');
    assert.ok(words.includes(expected));
    if (followup === 'held') {
      assert.match(words, /◆ advice from Opus 5\.5 ≈\$0\.34 · kept the model · switch ≈\$2\.52 avoided/);
      assert.match(note.text, /71 s · ≈\$0\.34/);
    } else assert.doesNotMatch(words, /avoided/);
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
    const view = { ...VIEW, decisionRows: [start, row], advice: { [TURN]: advice } };
    const toggleKey = `consultant-advice:${TURN}`;
    const panelOf = (extra) => unique(renderPanel(ELEMENTS, ON, { ...view, ...extra }, null, actions, opts));
    const closed = panelOf({});
    const adviceLines = advice.text.split('\n');
    assert.ok(!adviceLines.some((line) => texts(closed).includes(line)));
    byKey(closed, toggleKey).props.onPress();
    const open = panelOf({ adviceOpen: [TURN] });
    assert.ok(adviceLines.every((line) => texts(open).includes(line)));
    assert.ok(texts(open).some((text) => text.includes('unchecked')));
    byKey(open, toggleKey).props.onPress();
    const route = { ...line, consult: row, advice };
    const routeOpts = { ...opts, consultantAdvice: actions.consultantAdvice };
    const routeClosed = renderRouteLine(ELEMENTS, ON, route, routeOpts);
    byKey(routeClosed, toggleKey).props.onPress();
    const routeOpen = unique(renderRouteLine(ELEMENTS, ON, { ...route, adviceOpen: true }, routeOpts));
    assert.ok(adviceLines.every((line) => texts(routeOpen).includes(line)));
    assert.equal(byKey(routeOpen, toggleKey).props.label, 'Close');
    assert.deepEqual(calls, [
      ['consultantSkip'],
      ['consultantPower'],
      ...Array.from({ length: 3 }, () => ['consultantAdvice', TURN]),
    ]);
  });

test('a resumed consultation can show its outcome but no button without in-memory advice', () => {
  const row = rowOf('advice', 'held');
  const { actions } = recorder();
  const decisions = decisionsOf(ON, [start, row], { adviceOpen: [TURN] }, actions);
  assert.equal(decisions.turns[0].notes[0].action, null);
  assert.deepEqual(decisions.advicePanels, []);
  assert.equal(routeAdviceOf(ON, { ...line, consult: row, adviceOpen: true }), null);
});

test('Usage for a period without consultations shows a zero state and no cost row', () => {
  const model = usageOf(ctx(OFF, { ...VIEW, consultant: OFF.consultant, usageSession: SESSION }));
  assert.equal(model.consultant.empty, 'No consultations this session.');
  assert.equal(model.consultant.status, 'consultant off');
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
      [`failure|${OPUS}@xhigh`]: cell({ switched: 1, usd: 0.4, ms: 68_000, skipped: { user: 1 } }),
    },
  },
};

test('Usage shows consultation cost separately from estimated avoided writes, with a row for each trigger', () => {
  const model = usageOf(ctx(ON, { ...VIEW, usageSession: SESSION, consultSession: CONSULT_SESSION }));
  const { consultant, summary } = model;
  assert.equal(consultant.empty, null);
  assert.deepEqual(
    consultant.counts.map((reading) => reading.text),
    ['2 asked', '1 kept the model', '1 switched anyway', '2 skipped'],
  );
  assert.deepEqual(
    consultant.triggers.map(({ label, asked, advice, avoided }) => [label, asked, advice, avoided]),
    [
      ['Hard prompt', '1', '≈$0.34', '≈$2.52'],
      ['Repeated failure', '1', '≈$0.40', '—'],
    ],
  );
  assert.match(consultant.skipped, /switch cheaper than advice 1 · skipped by you 1/);
  const cost = summary.rows.at(-1);
  assert.equal(cost.label, 'consultant · 2');
  assert.equal(cost.amount, '≈$0.74');
  assert.equal(cost.diff.text, '+$0.74');
  assert.match(cost.base, /\$0\.00/);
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

test('the Usage pane adds advice to the total and unrouted comparison, not to the unrouted baseline', () => {
  const view = { ...VIEW, tab: 'usage', usageSession: SESSION, consultSession: CONSULT_SESSION };
  const { summary } = usageOf(ctx(ON, view));
  assert.equal(summary.total.amount, '≈$5.04');
  assert.equal(summary.total.diff.text, '−$3.96');
  assert.equal(summary.total.base, '≈$9.00');
  const words = texts(
    renderPanel(ELEMENTS, ON, view, null, recorder().actions, { surface: 'desktop', columns: 112, now: NOW }),
  );
  assert.ok(words.includes('Consultant · 2'));
  assert.ok(words.includes('≈$5.04'));
  assert.ok(words.includes('−$3.96'));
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
