// Rehearse dispatch only. No generated answer, task grade or price observation comes from this fixture.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULTS } from '../../lib/config.mjs';
import { orderFor } from '../../scripts/preflight-effort-trial.mjs';
import { jevResponse } from '../../test/helpers.mjs';
import { checkoutProof } from './checkout-proof.mjs';
import { checkpointCases } from './checkpoint-cases.mjs';
import { trialArms } from './effort-trial.mjs';
import { createTrialLimits } from './trial-limits.mjs';

const opus = DEFAULTS.models.opus.id;
const haiku = DEFAULTS.models.haiku.id;
const classifier = DEFAULTS.classifiers.jev.model;
const seed = 'router-public-checkpoints-v1';
const advice = {
  counter: ['medium', 'code', 'reason'],
  'parse-limit': ['medium', 'explore', 'reason'],
  retry: ['high', 'code', 'reason'],
  report: ['medium', 'code', 'produce'],
};

export function rehearsalCells() {
  const arms = trialArms('goal-first');
  return checkpointCases.flatMap(({ id }) =>
    [1, 2].flatMap((repeat) => orderFor(arms, seed, id, repeat).map((arm) => ({ id, repeat, arm }))),
  );
}

export function rehearsalCase({ id, arm }) {
  const fixed = arm === 'fixed';
  const single = arm === 'effort-only';
  const auto = ['classic', 'effort-first', 'goal-first'].includes(arm);
  const [tier, activity, phase] = advice[id];
  const effort = fixed ? 'xhigh' : 'medium';
  const model = id === 'retry' && !fixed && !single ? haiku : opus;
  const expected = fixed || id === 'retry' || (arm === 'goal-first' && id === 'counter') ? 'xhigh' : 'medium';
  const profile = {
    routingEngine: auto ? 'auto' : 'table',
    autoPolicy: auto ? arm : 'classic',
    mode: 'balanced',
    subagentRouting: 'off',
    activityRouting: single ? 'off' : 'on',
    policy: { reviewEveryRequests: 0, upgradeVotes: 1, downgradeVotes: 1 },
    ...(single ? { routes: { micro: { model: 'opus', effort: 'low' }, low: { model: 'opus', effort: 'low' } } } : {}),
  };
  return {
    fixed,
    profile,
    model,
    effort,
    expected,
    tier,
    answer: jevResponse(tier, { [tier]: 1 }, 0, { [activity]: 1 }, phase),
  };
}

// The loopback server emits exactly 900 input and 8 output units per main reply.
// Classifier units and all rates below are synthetic guard tests, not vendor prices.
export function rehearsalGuard(start, fixed) {
  const guard = createTrialLimits({
    maxRequests: fixed ? 2 : 3,
    maxClassifierCalls: fixed ? 0 : 1,
    maxInput: 1900,
    maxOutput: 26,
    maxMicroUsd: 16000,
    deadlineMs: start + 30000,
    models: { [opus]: { input: 8, output: 20 }, [classifier]: { input: 1, output: 1 } },
  });
  let requests = 0;
  return (kind, model, now) => {
    const advice = kind === 'classifier';
    assert.equal(kind, !fixed && !requests ? 'classifier' : 'main', 'request order');
    assert.equal(model, advice ? classifier : opus, 'unexpected model');
    guard.admit({ kind, model, input: advice ? 100 : 900, output: advice ? 10 : 8, now });
    requests++;
  };
}

export async function rehearse({ root, url, plugin, commit, session }) {
  const proof = checkoutProof(plugin, commit);
  const rows = [];
  const ids = new Set();
  const until = Date.now() + 300000;
  const cells = rehearsalCells();
  let version;
  for (const cell of cells) {
    assert.ok(Date.now() + 30000 <= until, 'rehearsal deadline');
    const { arm, id } = cell;
    const spec = rehearsalCase(cell);
    const task = checkpointCases.find((t) => t.id === id);
    const dir = join(root, `cell-${rows.length}`);
    const config = join(dir, 'home', '.claude');
    await mkdir(config, { recursive: true });
    const file = join(dir, 'solution.go');
    await writeFile(file, task.starter);
    const profile = { ...spec.profile, classifiers: { jev: { endpoint: `${url}/advice`, keyOption: null } } };
    await writeFile(join(config, 'router.json'), JSON.stringify(profile));
    const active = {
      requests: [],
      file,
      advice: [spec.tier],
      answer: spec.answer,
      adviceCalls: 0,
      admit: rehearsalGuard(Date.now(), spec.fixed),
    };
    const events = [];
    const results = await session(dir, active, {
      model: spec.model,
      effort: spec.effort,
      settings: {},
      events,
      prompts: [...(spec.fixed ? ['/router off'] : []), '/router', task.prompt, '/router decisions', '/router report'],
    });
    assert.ok(!active.refused, 'unexpected or over-budget exchange');
    const init = events.find((e) => e.type === 'system' && e.subtype === 'init');
    const routers = init?.plugins?.filter((p) => p.name === 'router');
    assert.equal(routers?.length, 1, 'router plugin identity');
    assert.equal(routers[0].version, proof.releaseVersion, 'plugin version');
    assert.ok((await realpath(routers[0].path)) === (await realpath(plugin)), 'checkout path');
    assert.equal(init.plugins.filter((p) => p.path?.startsWith('/')).length, 1, 'extra installed plugin');
    assert.deepEqual(init.tools, ['Read']);
    assert.equal(init.mcp_servers.length, 0);
    assert.ok(init.session_id && !ids.has(init.session_id), 'fresh session');
    ids.add(init.session_id);
    version ??= init.claude_code_version;
    assert.ok(version && version === init.claude_code_version, 'client drift');
    assert.equal(results.length, spec.fixed ? 5 : 4);
    assert.ok(
      results.every((r) => !r.is_error && r.session_id === init.session_id),
      'session result',
    );
    const [status, reply, decision, report] = results.slice(-4).map((r) => r.result);
    assert.ok(
      status.includes(`Engine: ${profile.routingEngine}`) && status.includes(spec.fixed ? 'routing off' : 'routing on'),
      'wrong engine',
    );
    assert.equal(reply.trim(), 'OK');
    assert.equal(active.adviceCalls, spec.fixed ? 0 : 1);
    assert.deepEqual(
      active.requests.map((r) => [r.model, r.effort, r.afterTool]),
      [
        [opus, spec.expected, false],
        [opus, spec.expected, true],
      ],
    );
    const messages = events
      .filter((e) => e.type === 'assistant' && e.message?.model !== '<synthetic>')
      .map((e) => e.message);
    const replies = new Map(messages.map((message) => [message.id, message.model]));
    const reads = messages.flatMap((m) => m.content.filter((c) => c.type === 'tool_use'));
    assert.ok(reads.length === 1 && reads[0].name === 'Read' && reads[0].input.file_path === file, 'unexpected tool');
    assert.ok(
      results.every((r) => !r.permission_denials?.length),
      'denied tool',
    );
    assert.deepEqual([...replies.values()], [opus, opus]);
    if (spec.fixed) assert.match(decision, /No routing decisions/);
    else {
      assert.ok(
        decision.includes(`asked ${spec.tier}`) && decision.includes(`${opus}@${spec.expected}`),
        'wrong start',
      );
      assert.equal(decision.includes('→ target'), profile.routingEngine === 'auto');
      assert.equal(decision.includes('goal-first · demand'), arm === 'goal-first');
      assert.equal(decision.includes('effort-first · demand'), arm === 'effort-first');
      assert.match(report, /Recent decisions: 2 of 2 replies priced/);
    }
    const [{ model, effort }] = active.requests;
    rows.push({ ...cell, model, effort, requests: active.requests.length, classifierCalls: active.adviceCalls });
  }
  assert.deepEqual(checkoutProof(plugin, commit), proof);
  return {
    scope: 'scripted loopback dispatch only',
    ...proof,
    version,
    seed,
    fixtureSha256: createHash('sha256').update(JSON.stringify({ checkpointCases, advice, cells })).digest('hex'),
    rows,
  };
}
