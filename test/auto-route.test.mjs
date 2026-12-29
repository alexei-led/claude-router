// The activity column that Auto, shadow and the replay share, and the route evidence each proposal reports.
import assert from 'node:assert/strict';
import test from 'node:test';
import { adviceActivity, autoRoute, takeAutoAdvice } from '../lib/auto-route.mjs';
import { loadConfig } from '../lib/config.mjs';
import { emptyLoop } from '../lib/route.mjs';
import { routeEvidence } from '../lib/route-evidence.mjs';

const config = (activityRouting) => loadConfig({ userFile: { activityRouting } });
const answer = (choice, mass) => ({ type: 'choice', choice, confidence: mass, probabilities: { [choice]: mass } });
const advice = (activity, mass, phase = null) => ({
  activity: answer(activity, mass),
  ...(phase ? { phase: answer(phase, mass) } : {}),
});

test('the routing activity, not the accepted goal, is the column the decision uses', () => {
  const cfg = config('on');
  const verify = advice('code', 1, 'verify');
  assert.equal(adviceActivity(cfg, verify), 'ops');
  const state = {};
  takeAutoAdvice(cfg, state, verify);
  assert.equal(state.activity, 'ops');
  assert.equal(adviceActivity(cfg, advice('ops', 1, 'produce')), 'code');
});

test('activity routing off leaves the default capability column', () => {
  const cfg = config('off');
  assert.equal(adviceActivity(cfg, advice('code', 1)), null);
  const state = {};
  takeAutoAdvice(cfg, state, advice('code', 1));
  assert.equal(state.activity, undefined);
});

const candidate = (model, extra = {}) => ({
  route: { model, effort: null },
  billing: 'plan',
  capability: 2,
  eligible: true,
  reasons: [],
  incumbent: false,
  ...extra,
});

test('evidence retains target, incumbent and blocked routes within a bounded list', () => {
  const candidates = Array.from({ length: 20 }, (_, i) => candidate(`m${i}`));
  candidates[18] = candidate('m18', { eligible: false, reasons: ['cash-cap'], secret: 'do not copy' });
  candidates[19] = candidate('m19', { incumbent: true });
  const result = routeEvidence(
    candidates,
    { route: { model: 'm17', effort: null }, requirement: 2 },
    { dwellAllowed: false, downAllowed: false, planPressure: true, prompt: 'private' },
  );
  assert.ok(result.candidates.length < candidates.length);
  assert.equal(result.omitted, candidates.length - result.candidates.length);
  assert.ok(result.candidates.some((c) => c.model === 'm17' && c.target));
  assert.ok(result.candidates.some((c) => c.model === 'm19' && c.incumbent));
  assert.ok(result.candidates.some((c) => c.model === 'm18' && c.reasons.includes('cash-cap')));
  assert.equal(result.checkpoint, 'waiting');
  assert.equal(result.dwellAllowed, false);
  assert.equal(result.planPressure, true);
  assert.doesNotMatch(JSON.stringify(result), /private|secret|do not copy/);
});

test('open checkpoint follows the actual downAllowed input', () => {
  const result = routeEvidence([], { route: null }, { dwellAllowed: true, downAllowed: true, planPressure: false });
  assert.equal(result.checkpoint, 'open');
  assert.equal(result.omitted, 0);
  const waiting = { dwellAllowed: true, downAllowed: false, planPressure: false };
  assert.equal(routeEvidence([], { route: null }, waiting).checkpoint, 'waiting');
  assert.equal(routeEvidence([], { route: null }, waiting, true).checkpoint, 'skipped, cache expired');
});

test('evidence says the dwell was skipped when a full account is left', () => {
  const candidates = [
    candidate('m0', { incumbent: true, billing: 'plan', account: 'plan' }),
    candidate('m1', { billing: 'plan', account: 'second' }),
  ];
  const facts = { dwellAllowed: false, downAllowed: false, checkpointed: true, planFull: ['plan'] };
  const result = routeEvidence(candidates, { route: { model: 'm1', effort: null }, requirement: 2 }, facts);
  assert.deepEqual([result.dwellSkipped, result.checkpoint], [true, 'open']);
});

test('auto reports each proposal without persisting its evidence', () => {
  const config = { ...loadConfig({}), routingEngine: 'auto' };
  const nativeModel = Object.values(config.models)[0].id;
  const seen = [];
  const input = {
    nativeModel,
    now: 0,
    advice: null,
    pin: null,
    facts: { turnKey: 'one', contextTokens: 1000, models: {}, effort: null, downAllowed: false, planPressure: true },
    onEvidence: (e) => seen.push(e),
  };
  const first = autoRoute(config, emptyLoop(config, nativeModel), input);
  autoRoute(config, first, input, { continuation: true });
  assert.equal(seen.length, 2);
  assert.equal(seen[1].checkpoint, 'waiting');
  assert.equal(seen[1].planPressure, true);
  assert.ok(seen[1].candidates.length > 0);
  assert.equal(JSON.stringify(first).includes('checkpoint'), false);
});
