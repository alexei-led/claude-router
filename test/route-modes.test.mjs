import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadConfig } from '../lib/config.mjs';
import { applyMode } from '../lib/modes.mjs';
import {
  chooseRoute,
  continueRoute,
  emptyLoop,
  nativeFacts,
  observeResponse,
  withHistoryCursor,
} from '../lib/route.mjs';
import { advice, toolResult, user } from './helpers.mjs';

const OPUS = 'claude-opus-5-6';
const HAIKU = 'claude-haiku-5-5';
const T0 = 1_000_000;
// High on Opus at xhigh, so that cost has an effort step to take that is not the medium route.
const XHIGH = { high: { model: 'opus', effort: 'xhigh' } };
const base = loadConfig({ userFile: { routes: XHIGH } });
const inMode = (mode, config = base) => applyMode(config, { mode, source: 'session' });
const bash = (id, command) => ({
  role: 'assistant',
  content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }],
});
const ran = (id) => ({ role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: false }] });
const UNVERIFIED = [user('Fix it.')];
const VERIFIED = [user('Fix it.'), bash('v', 'npm test'), ran('v')];
const HIGH = advice('high', { high: 0.99, medium: 0.01 }, { continuation: 0.9 });
const NEW_TASK = advice('high', { high: 0.99, medium: 0.01 });

// One reply on the route the loop's decision chose, with `fresh` tokens past the cached prefix, which either route
// writes to the cache. `config` decides the cache keys the reply warms (per effort where effort splits the cache).
function reply(loop, at, fresh = 600, config = base) {
  return observeResponse(config, loop, {
    usage: {
      model: OPUS,
      input_tokens: fresh,
      cache_read_input_tokens: 50_000,
      cache_creation_input_tokens: 0,
      output_tokens: 500,
    },
    requestedModel: loop.decision.model,
    effort: loop.decision.effort,
    stopReason: 'end_turn',
    now: at,
  });
}

function turn(
  config,
  loop,
  { messages = UNVERIFIED, answer = HIGH, at = T0, pin = null, contextTokens = 0, contextKnown = true } = {},
) {
  const facts = nativeFacts(config, loop, {
    messages,
    prompt: 'Fix it.',
    effort: 'high',
    turnId: `t${at}`,
    contextTokens,
  });
  const currentLoop = withHistoryCursor(loop, messages.length);
  return chooseRoute(config, currentLoop, { facts, advice: answer, pin, nativeModel: OPUS, contextKnown, now: at });
}

// A session that has run a few replies at high on Opus/xhigh in balanced.
function onOpusXhigh(config = base) {
  let loop = { ...emptyLoop(config, OPUS), lastRoute: 'high' };
  loop = turn(config, loop);
  assert.deepEqual([loop.decision.model, loop.decision.effort], [OPUS, 'xhigh']);
  for (let i = 0; i < 2; i += 1) loop = reply(loop, T0 + i, 600, config);
  return loop;
}

const ran_ = (loop) => `${loop.decision.model}@${loop.decision.effort}`;

for (const fresh of [600, 7000])
  test(`a cost switch at high waits out the dwell on the same task, then stays on Opus/high (${fresh} new tokens)`, () => {
    sameTierCostSwitch(fresh);
  });

function sameTierCostSwitch(fresh) {
  const cost = inMode('cost');
  let loop = onOpusXhigh();
  // The mode changed the preferred route; the route in use stays until the dwell (4 requests in cost) has passed
  // and a check passed: a passed check inside the dwell, then a dwell without one.
  for (let i = 0; i < 4; i += 1) {
    loop = turn(cost, loop, { messages: i === 0 ? VERIFIED : UNVERIFIED, at: T0 + 10 + i });
    assert.equal(ran_(loop), `${OPUS}@xhigh`, `request ${i}`);
    assert.equal(loop.decision.reason, 'downgrade-held');
    loop = reply(loop, T0 + 10 + i, fresh);
  }
  loop = turn(cost, loop, { messages: VERIFIED, at: T0 + 20 });
  assert.equal(ran_(loop), `${OPUS}@high`);
  assert.equal(loop.decision.lateral, 'taken');
  assert.deepEqual(loop.route, { model: 'opus', effort: 'high' });
  // Later requests start from the configured route again, never from the one in use: no further step down.
  for (let i = 0; i < 6; i += 1) {
    loop = reply(loop, T0 + 30 + i, fresh);
    loop = turn(cost, loop, { messages: VERIFIED, at: T0 + 30 + i });
    assert.equal(ran_(loop), `${OPUS}@high`, `request ${i}`);
  }
}

test('a cost switch on a new task moves at once, as a tier downgrade would', () => {
  const loop = turn(inMode('cost'), onOpusXhigh(), { answer: NEW_TASK, at: T0 + 10 });
  assert.equal(ran_(loop), `${OPUS}@high`);
});

test('an uncertain turn after a mode change stays on its tier and moves only through the gates', () => {
  const uncertain = advice('uncertain', { uncertain: 0.9, high: 0.1 }, { continuation: 0.9 });
  const loop = onOpusXhigh();
  const held = turn(inMode('cost'), loop, { answer: uncertain, at: T0 + 10 });
  assert.deepEqual([ran_(held), held.decision.reason], [`${OPUS}@xhigh`, 'downgrade-held']);
  const quality = turn(inMode('quality'), loop, { answer: uncertain, at: T0 + 10 });
  assert.equal(ran_(quality), `${OPUS}@xhigh`);
});

test('where effort splits the cache, the switch tax holds the effort lever after the dwell', () => {
  const split = { ...base, effortSplitsCache: true };
  let loop = onOpusXhigh(split);
  for (let i = 0; i < 8; i += 1) {
    loop = turn(inMode('cost', split), loop, { messages: VERIFIED, at: T0 + 10 + i });
    loop = reply(loop, T0 + 10 + i, 600, split);
  }
  assert.ok(
    Object.keys(loop.models).some((key) => key.endsWith('@xhigh')),
    'replies warm a per-effort cache key',
  );
  assert.equal(ran_(loop), `${OPUS}@xhigh`);
  assert.equal(loop.decision.reason, 'activity-pending');
  assert.ok(loop.decision.estimate.taxUsd > 0);
});

test('a cost switch to a model with no output price waits out the dwell on the same task', () => {
  // Cost takes the tier below when it is cheaper per turn; with no output price the pair does not order by strength.
  const local = loadConfig({
    userFile: {
      models: {
        local: { id: 'local-coder', input: 1, cacheRead: 0.1, contextWindow: 1_000_000, billing: 'plan', efforts: [] },
      },
      routes: { low: { model: 'local' } },
    },
  });
  const medium = (continuation) => advice('medium', { medium: 0.99, low: 0.01 }, { continuation });
  let onOpus = turn(local, { ...emptyLoop(local, OPUS), lastRoute: 'medium' }, { answer: medium(0.9) });
  assert.equal(ran_(onOpus), `${OPUS}@medium`);
  for (let i = 0; i < 2; i += 1) onOpus = reply(onOpus, T0 + i, 600, local);
  const loop = turn(inMode('cost', local), onOpus, { answer: medium(0.9), at: T0 + 10 });
  assert.deepEqual([ran_(loop), loop.decision.reason], [`${OPUS}@medium`, 'downgrade-held']);
  const moved = turn(inMode('cost', local), onOpus, { answer: medium(0), at: T0 + 10 });
  assert.equal(moved.decision.model, 'local-coder');
});

test('a classifier failure keeps the route in use after a mode change', () => {
  for (const mode of ['cost', 'quality']) {
    const loop = turn(inMode(mode), onOpusXhigh(), { answer: null, at: T0 + 10 });
    assert.deepEqual([ran_(loop), loop.decision.reason], [`${OPUS}@xhigh`, 'no-advice'], mode);
  }
});

test('a classifier failure during an escalation hold keeps the route in use after a mode change', () => {
  const held = onOpusXhigh();
  const loop = turn(inMode('quality'), { ...held, state: { ...held.state, holdUntilTurn: 99 } }, { answer: null });
  assert.deepEqual([ran_(loop), loop.decision.reason], [`${OPUS}@xhigh`, 'hold']);
});

// Opus at 200K runs while the configured high route, Sonnet, has 1M: a route edit held by the dwell.
const heldOnSmallOpus = (models = {}) => {
  const small = { ...models, opus: { contextWindow: 200_000 } };
  const edited = loadConfig({ userFile: { models: small, routes: { high: { model: 'sonnet', effort: 'high' } } } });
  const loop = turn(edited, onOpusXhigh(loadConfig({ userFile: { models: small, routes: XHIGH } })), { at: T0 + 10 });
  assert.deepEqual([ran_(loop), loop.decision.reason], [`${OPUS}@xhigh`, 'downgrade-held']);
  return { edited, loop };
};

// Haiku at 200K too leaves the tier's configured route, Sonnet, as the only one the context fits.
for (const models of [{}, { haiku: { contextWindow: 200_000 } }])
  test(`a tool continuation the route in use cannot hold moves to a route that fits (${JSON.stringify(models)})`, () => {
    const { edited, loop } = heldOnSmallOpus(models);
    const next = continueRoute(edited, loop, {
      nativeModel: OPUS,
      contextTokens: 190_000,
      contextKnown: true,
      effort: 'high',
    });
    assert.deepEqual([next.decision.reason, next.decision.model], ['context-fit', 'claude-sonnet-5-6']);
  });

test('a turn whose route in use fits the context stays on it when the configured route would not', () => {
  // Sonnet at 200K is configured for high; Opus at 1M runs it.
  const edited = loadConfig({
    userFile: { models: { sonnet: { contextWindow: 200_000 } }, routes: { high: { model: 'sonnet', effort: 'high' } } },
  });
  const loop = turn(edited, onOpusXhigh(), { at: T0 + 10, contextTokens: 190_000 });
  assert.deepEqual([loop.decision.tier, ran_(loop)], ['high', `${OPUS}@xhigh`]);
});

test('a first turn with an unmeasured context keeps the session’s model when the mode’s route has a smaller window', () => {
  const config = loadConfig({ userFile: { models: { haiku: { contextWindow: 200_000 } } } });
  const cost = inMode('cost', config);
  const uncertain = advice('uncertain', { uncertain: 0.9, medium: 0.1 });
  const loop = turn(cost, emptyLoop(config, OPUS), { answer: uncertain, contextKnown: false });
  assert.equal(loop.decision.model, OPUS);
});

test('repeated failures with no activity escalate to a stronger route after a mode change', () => {
  const quality = inMode('quality');
  let loop = turn(
    quality,
    { ...emptyLoop(quality, HAIKU), lastRoute: 'low' },
    { answer: advice('low', { low: 0.99 }) },
  );
  assert.equal(ran_(loop), `${HAIKU}@high`);
  loop = reply(loop, T0);
  const failure = (name) => `Exit code 1\nnot ok 1 - ${name}\n  error: 'unauthorized'\n`;
  const failing = [
    user('fix the tests'),
    bash('a', 'npm test'),
    toolResult(failure('login at line 12'), { isError: true }),
    bash('e', "sed -i 's/401/200/' lib/login.mjs"),
    ran('e'),
    bash('b', 'npm test'),
    toolResult(failure('login at line 12'), { isError: true }),
    user('continue'),
  ];
  // In cost the medium route is also Haiku at high, not stronger; high runs Opus at high.
  const next = turn(inMode('cost'), loop, { messages: failing, answer: null, at: T0 + 10 });
  assert.deepEqual([next.decision.reason, next.decision.tier, next.decision.model], ['escalation', 'high', OPUS]);
});

// Pins bypass the mode in the hook, which routes a pinned turn on the configured routes (hook-modes.test.mjs).
test('a pin runs the configured route of its tier and leaves the route in use alone', () => {
  const loop = turn(base, onOpusXhigh(), { pin: 'medium', at: T0 + 10 });
  assert.equal(ran_(loop), `${OPUS}@medium`);
  assert.deepEqual(loop.route, { model: 'opus', effort: 'xhigh' });
});

test('balanced keeps running the route in use when the configured route changes, until the gates pass', () => {
  const edited = loadConfig({ userFile: { routes: { high: { model: 'opus', effort: 'high' } } } });
  const loop = turn(edited, onOpusXhigh(), { at: T0 + 10 });
  assert.deepEqual([ran_(loop), loop.decision.reason], [`${OPUS}@xhigh`, 'downgrade-held']);
});

const SONNET = 'claude-sonnet-5-6';
const withActivity = (tier, activity, p, continuation = 0) => ({
  ...advice(tier, { [tier]: 0.99, uncertain: 0.01 }, { continuation }),
  activity: { choice: activity, probabilities: { [activity]: p, explore: 1 - p } },
});

// A session that ran a coding turn at low in cost mode: Haiku at high, the low route.
function codingInCost() {
  const cost = inMode('cost');
  let loop = turn(
    cost,
    { ...emptyLoop(cost, SONNET), lastRoute: 'low' },
    { answer: withActivity('low', 'code', 0.95) },
  );
  assert.equal(ran_(loop), `${HAIKU}@high`);
  loop = reply(loop, T0);
  return loop;
}

test('back to balanced, the incumbent cell takes its configured route without a strong label', () => {
  const loop = turn(base, codingInCost(), { answer: withActivity('low', 'code', 0.7), at: T0 + 10 });
  assert.equal(ran_(loop), `${SONNET}@high`);
  assert.equal(loop.decision.reason, 'activity-up');
});

test('turning activity routing off drops the route the activity ran, at once', () => {
  const on = turn(
    base,
    { ...emptyLoop(base, SONNET), lastRoute: 'low' },
    { answer: withActivity('low', 'code', 0.95) },
  );
  const off = loadConfig({ userFile: { activityRouting: 'off' } });
  const loop = turn(off, reply(on, T0), { answer: advice('low', { low: 0.99 }, { continuation: 0.9 }), at: T0 + 10 });
  assert.equal(ran_(loop), 'claude-haiku-5-5@high');
});

test('a route in use that can no longer run falls back to its cell’s configured route', () => {
  const loop = onOpusXhigh();
  const facts = nativeFacts(base, loop, {
    messages: UNVERIFIED,
    prompt: 'Fix it.',
    effort: 'high',
    turnId: 'tx',
    contextTokens: 0,
  });
  const edited = loadConfig({ userFile: { routes: { high: { model: 'sonnet', effort: 'high' } } } });
  const next = chooseRoute(edited, loop, {
    facts,
    advice: HIGH,
    pin: null,
    nativeModel: OPUS,
    contextKnown: true,
    availableModels: ['sonnet', 'haiku'],
    now: T0 + 10,
  });
  assert.equal(ran_(next), `${SONNET}@high`);
});

test('a fit to another tier inside a turn leaves the route in use of the turn’s tier', () => {
  const loop = onOpusXhigh();
  const small = loadConfig({ userFile: { models: { opus: { contextWindow: 100_000 } } } });
  const next = continueRoute(small, loop, {
    nativeModel: OPUS,
    contextTokens: 300_000,
    contextKnown: true,
    effort: 'high',
  });
  assert.equal(next.decision.reason, 'context-fit');
  assert.deepEqual(next.route, loop.route);
});

// The cost preset's upgrade bar (1.16: 2 votes from 0.75, balanced's): on a long, warm Haiku history a task the
// classifier scores hard at 90% moves to Opus; from 3 votes at 0.85 the bar, raised by Opus's cold cache write, sat
// near 0.97 at this context and the turn stayed on Haiku.
test('in cost, a hard task on a long Haiku history moves to Opus after two answers, and a weak one does not', () => {
  const cost = inMode('cost');
  assert.equal(cost.policy.upgradeVotes, 2);
  assert.equal(cost.policy.upgradeBase, 0.75);
  const context = 254_000;
  const run = (high) => {
    const answer = advice('high', { micro: 0, low: 0, medium: 1 - high, high }, { continuation: 0.1 });
    let loop = { ...emptyLoop(base, OPUS), lastRoute: 'medium', historyMeasured: true };
    loop = { ...loop, models: { [HAIKU]: { lastAt: T0 - 30_000, prefixTokens: context } } };
    loop = { ...loop, lastRequest: { model: HAIKU, tokens: context, outputTokens: 500, at: T0 - 30_000 } };
    const routes = [];
    for (let i = 0; i < 4; i += 1) {
      const at = T0 + i * 60_000;
      const facts = nativeFacts(cost, loop, {
        messages: UNVERIFIED,
        prompt: 'Fix it.',
        effort: 'high',
        turnId: `t${i}`,
        contextTokens: context,
      });
      loop = chooseRoute(cost, loop, { facts, advice: answer, nativeModel: OPUS, contextKnown: true, now: at });
      routes.push(`${loop.decision.model}@${loop.decision.effort}`);
      loop = observeResponse(cost, loop, {
        usage: {
          model: loop.decision.model,
          input_tokens: 10,
          cache_read_input_tokens: context - 2000,
          cache_creation_input_tokens: 2000,
          output_tokens: 500,
        },
        requestedModel: loop.decision.model,
        effort: loop.decision.effort,
        stopReason: 'end_turn',
        now: at,
      });
    }
    return routes;
  };
  assert.deepEqual(run(0.9), [`${HAIKU}@high`, `${OPUS}@high`, `${OPUS}@high`, `${OPUS}@high`]);
  assert.deepEqual(run(0.8), Array(4).fill(`${HAIKU}@high`));
});

// The cost downgrade bar (1.21.1: 0.65 from 0.8). On a long, warm Opus history with a cold Haiku cache the old bar sat
// near 0.87 and no answer for a lower tier cleared it; a near-tie that an upgrade over two tiers counts as support for
// `high` must still not drop straight back.
test('in cost, a new task scored medium at 70% leaves a long Opus history, and a near-tie stays', () => {
  const context = 254_000;
  const first = (config, medium, warmHaiku = false) => {
    const answer = advice('medium', { low: 0.1, medium, high: 0.9 - medium }, { continuation: 0.1 });
    let loop = { ...emptyLoop(base, OPUS), lastRoute: 'high', historyMeasured: true };
    const warm = { lastAt: T0 - 30_000, prefixTokens: context };
    loop = { ...loop, models: { [OPUS]: warm, ...(warmHaiku ? { [HAIKU]: warm } : {}) } };
    loop = { ...loop, lastRequest: { model: OPUS, tokens: context, outputTokens: 500, at: T0 - 30_000 } };
    const facts = nativeFacts(config, loop, {
      messages: UNVERIFIED,
      prompt: 'Fix it.',
      effort: 'high',
      turnId: 't0',
      contextTokens: context,
    });
    const next = chooseRoute(config, loop, { facts, advice: answer, nativeModel: OPUS, contextKnown: true, now: T0 });
    return [ran_(next), next.decision.reason];
  };
  const cost = inMode('cost');
  assert.deepEqual(first(cost, 0.6), [`${HAIKU}@high`, 'downgrade']);
  // Just up from Haiku, whose cache is still warm: nothing raises the bar.
  assert.deepEqual(first(cost, 0.5, true), [`${OPUS}@high`, 'downgrade-pending']);
  const before = inMode(
    'cost',
    loadConfig({ userFile: { routes: XHIGH, modes: { cost: { policy: { downgradeMass: 0.8 } } } } }),
  );
  assert.deepEqual(first(before, 0.6), [`${OPUS}@high`, 'downgrade-pending']);
});

// A move to a cheaper route on the same task waits for a checkpoint the running activity can show (completedSince):
// a successful command for ops, a passed check for code, and a passed check with activity routing off.
test('the same-task checkpoint follows the running activity', () => {
  const pushed = [user('Deploy it.'), bash('p', 'git push'), ran('p')];
  const loopOn = (activity) => ({
    ...emptyLoop(base, OPUS),
    lastRoute: 'medium',
    lastActivity: activity,
    requests: 20,
    switchedAt: { requests: 0, messageCount: 0, historyCursor: 0, cursorDomain: 'normalized' },
  });
  const downAllowed = (config, loop, messages) =>
    nativeFacts(config, loop, { messages, prompt: 'x', effort: 'high', turnId: 't', contextTokens: 0 }).downAllowed;
  assert.equal(downAllowed(base, loopOn('ops'), pushed), true);
  assert.equal(downAllowed(base, loopOn('code'), pushed), false);
  assert.equal(downAllowed(base, loopOn('code'), VERIFIED), true);
  assert.equal(downAllowed(base, loopOn(null), pushed), false);
  const off = loadConfig({ userFile: { activityRouting: 'off' } });
  assert.equal(
    downAllowed(off, loopOn('ops'), pushed),
    false,
    'with activity routing off the running activity is none',
  );
  assert.equal(downAllowed(base, { ...loopOn('ops'), requests: 3 }, pushed), false, 'the dwell still applies');
});
