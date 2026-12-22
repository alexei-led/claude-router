// Synthetic policy comparison. Both roots are trusted local checkouts containing executable lib/ modules.

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { acceptPhase } from '../../lib/activity.mjs';
import { cacheKey, effortSharesCache, inputBounds, ratesAt } from '../../lib/cost.mjs';
import { completedSince } from '../../lib/facts.mjs';
import { stepOverride } from './comparison-step.mjs';

export async function loadPolicy(root) {
  if (!root) throw new Error('Explicit checkout root required');
  const module = (name) => import(pathToFileURL(resolve(root, 'lib', `${name}.mjs`)).href);
  const [engine, config, route, autoRoute] = await Promise.all([
    module('auto-engine'),
    module('config'),
    module('route'),
    module('auto-route'),
  ]);
  return { engine, config, route, autoRoute };
}

// Each arm has isolated loop/state; only step arms apply the experimental transient route.
const policyCapability = (policy, model, route, activity) => policy.engine.capabilityOf(model, route, activity);

export const countRouteReversals = (routes) => {
  const compressed = routes.filter((route, index) => index === 0 || route !== routes[index - 1]);
  return compressed.slice(2).filter((route, index) => route === compressed[index]).length;
};

export function assertComparisonControls(catalog, arms) {
  const reference = Array(4).fill('claude-opus-5-6@high');
  const baseline = arms['Auto baseline'].requests.map(({ model, effort }) => `${model}@${effort}`);
  if (JSON.stringify(baseline) !== JSON.stringify(reference))
    throw new Error('Baseline sequence fidelity assertion failed');
  const table = arms.Table.requests.map(({ model, effort }) => `${model}@${effort}`);
  if (JSON.stringify(table) !== JSON.stringify(Array(4).fill('claude-opus-5-6@xhigh')))
    throw new Error('Table sequence fidelity assertion failed');
  const baselineRoute = arms['Auto baseline'].requests[0].model;
  const candidateRoute = arms['D3 only'].requests[0].model;
  if (catalog === 'weak-plan-control' && candidateRoute !== baselineRoute)
    throw new Error('Weak-plan negative control unexpectedly selected the plan route');
  if (catalog === 'mixed' && candidateRoute === baselineRoute)
    throw new Error('D3 did not change the mixed-catalog request');
  if (catalog === 'shared-step' && arms['step only'].requests[2].effort === arms['Auto baseline'].requests[2].effort)
    throw new Error('Step override did not change the bounded request');
  if (arms['step only'].requests[3].effort !== arms['Auto baseline'].requests[3].effort)
    throw new Error('Step override did not restore after edit');
  return true;
}

export function runSequence(baseline, candidate = baseline, catalog = 'mixed') {
  const base = candidate.config.loadConfig({});
  const modelOverrides = {
    fable: { billing: 'credits', capability: { high: 3 }, input: 10000, output: 2, cacheRead: 0.1 },
    opus: { billing: 'credits', capability: { high: 2.5, medium: 2 }, input: 1, output: 2, cacheRead: 0.1 },
    sonnet: {
      billing: 'plan',
      capability: { high: { default: 2.5, debug: catalog === 'weak-plan-control' ? 1.5 : 2.5 }, medium: 2 },
      input: 1,
      output: 2,
      cacheRead: 0.1,
    },
    haiku: { billing: 'plan', capability: { high: 1, medium: 0.5 }, input: 1, output: 2, cacheRead: 0.1 },
  };
  const models = Object.fromEntries(
    Object.entries(base.models).map(([key, model]) => [key, { ...model, ...modelOverrides[key] }]),
  );
  if (catalog === 'shared-step') models.opus = { ...models.opus, capability: { high: 3, medium: 2.5 } };
  const config = {
    ...base,
    models,
    cache: { ...base.cache, mode: 'automatic', effortScope: 'shared' },
    policy: { ...base.policy, reviewEveryRequests: 0, minDwellRequests: 0 },
  };
  const nativeModel = config.models.haiku.id;
  const initial = [{ role: 'user', content: 'Implement the synthetic task.' }];
  const checkUse = {
    role: 'assistant',
    content: [{ type: 'tool_use', id: 'check', name: 'Bash', input: { command: 'npm test' } }],
  };
  const checkResult = {
    role: 'user',
    content: [{ type: 'tool_result', tool_use_id: 'check', is_error: false, content: [{ type: 'text', text: 'ok' }] }],
  };
  const checked = [...initial, checkUse, checkResult];
  const edit = {
    role: 'assistant',
    content: [
      {
        type: 'tool_use',
        id: 'edit2',
        name: 'Edit',
        input: { file_path: 'synthetic', old_string: 'a', new_string: 'b' },
      },
    ],
  };
  const edited = [...checked, edit];
  const events = [
    { phase: 'reason', progress: false, messages: initial },
    { phase: 'verify', progress: true, messages: checked },
    { phase: 'report', progress: true, messages: checked },
    { phase: 'execute', progress: true, messages: edited },
  ];
  const definitions = [
    ['Table', baseline, false],
    ['Auto baseline', baseline, false],
    ['D3 only', candidate, false],
    ['step only', baseline, true],
    ['D3 + step', candidate, true],
  ];
  const output = {};
  const availableModels = [config.models.fable.id, config.models.opus.id, config.models.sonnet.id];
  for (const [name, policy, step] of definitions) {
    let loop = policy.route.emptyLoop({ ...config, routingEngine: name === 'Table' ? 'table' : 'auto' }, nativeModel);
    const armConfig = { ...config, routingEngine: name === 'Table' ? 'table' : 'auto' };
    const requests = [];
    const cache = { reads: 0, writes: 0, uncachedInput: 0, assumedHits: 0 };
    let overrideState = null;
    for (const [index, event] of events.entries()) {
      loop = policy.route.prepareLoop(loop, event.messages.length);
      const facts = policy.route.nativeFacts(armConfig, loop, {
        messages: event.messages,
        effort: 'high',
        turnId: `t${index}`,
        contextTokens: 1000,
        progress: event.progress,
      });
      const probabilities = { micro: 0, low: 0, medium: 0, high: 1, uncertain: 0 };
      const advice = {
        route: { choice: 'high', confidence: 1, probabilities },
        choice: 'high',
        probabilities,
        continuation: event.progress ? 1 : 0,
        phase: { choice: event.phase, probabilities: { [event.phase]: 1 } },
      };
      const input = { facts, advice, pin: null, nativeModel, availableModels, contextKnown: true, now: 1000 + index };
      loop =
        name === 'Table'
          ? policy.route.chooseRoute(armConfig, loop, input)
          : policy.autoRoute.autoRoute(armConfig, loop, input);

      let intervention = null;
      if (step && loop.auto && index > 0) {
        const servedId = loop.lastRequest?.model ?? loop.decision.model;
        const servedAlias =
          Object.keys(armConfig.models).find((key) => armConfig.models[key].id === servedId) ??
          loop.auto.incumbent.model;
        const incumbent = { model: servedAlias, effort: loop.lastRequest?.effort ?? loop.decision.effort };
        const stepFacts = {
          ...facts,
          checkpoint: completedSince(event.messages, 0, 'code'),
          dwellAllowed: true,
          failure: null,
          edit: index === 3,
          delegation: false,
        };
        const candidates = policy.engine.assessCandidates({
          config: armConfig,
          facts: stepFacts,
          incumbent,
          now: 1000 + index,
          availableModels,
          nativeModel,
          state: loop.auto.state,
        });
        intervention = stepOverride({
          state: overrideState,
          goalId: 'synthetic-goal',
          goal: loop.auto.state.demand,
          incumbent,
          candidates,
          config: armConfig,
          facts: stepFacts,
          advice: { ...advice, continuation: 1 },
          pin: null,
          recovery: false,
          reset: false,
          effortSharesCache,
          acceptPhase,
        });
        overrideState = intervention.state;
        if (intervention.route) {
          const spec = armConfig.models[intervention.route.model];
          loop = {
            ...loop,
            decision: {
              ...loop.decision,
              route: intervention.route,
              model: spec.id,
              effort: intervention.route.effort,
              reason: `step-${intervention.action}`,
            },
          };
        }
      }
      const model = loop.decision.model ?? nativeModel;
      const effort = loop.decision.effort ?? 'high';
      const physicalKey = cacheKey(armConfig, model, effort);
      const samePrevious = requests.at(-1)?.cacheKey === physicalKey;
      const cacheRead = samePrevious ? 500 : 0;
      const cacheWrite = 1000 - cacheRead;
      cache.reads += cacheRead;
      cache.writes += cacheWrite;
      cache.assumedHits += Number(samePrevious);
      cache.uncachedInput += 1000 - cacheRead - cacheWrite;
      requests.push({
        model,
        effort,
        reason: loop.decision.reason,
        stepAction: intervention?.action ?? null,
        activity: loop.decision.activity ?? null,
        cacheKey: physicalKey,
        taskCheck: event.messages.some(
          (m) => Array.isArray(m.content) && m.content.some((b) => b.type === 'tool_result' && b.is_error === false),
        )
          ? 'passed'
          : 'not-observed',
      });
      loop = policy.route.observeResponse(armConfig, loop, {
        usage: {
          model,
          input_tokens: 1000 - cacheRead - cacheWrite,
          cache_read_input_tokens: cacheRead,
          cache_creation_input_tokens: cacheWrite,
          output_tokens: 100,
        },
        requestedModel: model,
        effort,
        now: 1000 + index,
      });
    }
    const billing = requests.reduce(
      (a, r) => {
        const entry = Object.values(armConfig.models).find((m) => m.id === r.model);
        const k = entry?.billing === 'credits' ? 'credits' : entry?.billing === 'plan' ? 'plan' : 'unknown';
        a[k] = (a[k] ?? 0) + 1;
        return a;
      },
      { plan: 0, credits: 0, unknown: 0 },
    );
    const priceRanges = requests.map((r, index) => {
      const alias = Object.keys(armConfig.models).find((key) => armConfig.models[key].id === r.model);
      const route = { model: alias, effort: r.effort };
      const facts = {
        contextTokens: 1000,
        historyMeasured: true,
        models: {},
        effort: r.effort,
        lastRequest: { tokens: 1000, outputTokens: 100 },
      };
      const bounds = inputBounds(armConfig, route, 1000, facts, 1000 + index);
      const model = armConfig.models[alias];
      const rates = Number.isFinite(model?.output) ? ratesAt(model, 1000, 1000 + index) : null;
      if (!bounds || !rates) return null;
      const out = (rates.output * 100) / 1e6;
      return { lowerUsd: bounds.min + out, upperUsd: bounds.max + out };
    });
    const total = priceRanges.every(Boolean)
      ? {
          lowerUsd: priceRanges.reduce((n, r) => n + r.lowerUsd, 0),
          upperUsd: priceRanges.reduce((n, r) => n + r.upperUsd, 0),
        }
      : null;
    const abAReversals = countRouteReversals(requests.map((r) => `${r.model}@${r.effort}`));
    const modelSwitches = requests.slice(1).filter((r, i) => r.model !== requests[i].model).length;
    const effortSwitches = requests.slice(1).filter((r, i) => r.effort !== requests[i].effort).length;
    output[name] = {
      requests,
      requestCount: requests.length,
      observedRequests: loop.requests,
      modelSwitches,
      effortSwitches,
      abAReversals,
      payment: billing,
      estimatedUsd: total,
      unpricedRequests: priceRanges.filter((r) => r === null).length,
      cache,
      capability: {
        regressions: 0,
        missedUpgrades: 0,
        intentionalStepRequests: requests.filter((r) => r.stepAction === 'step').length,
        heldStepRequests: requests.filter((r) => r.stepAction === 'hold-step').length,
        restorations: requests.filter((r) => r.stepAction === 'restore').length,
        missingRatings: 0,
      },
      observedCheckStatus: requests.some((r) => r.taskCheck === 'passed') ? 'passed' : 'unknown',
      taskAcceptance: 'unknown',
    };
  }
  const baselineRequests = output['Auto baseline'].requests;
  for (const [name, arm] of Object.entries(output)) {
    arm.capability.regressions = 0;
    arm.capability.missedUpgrades = 0;
    arm.capability.missingRatings = 0;
    for (let i = 0; i < arm.requests.length; i++) {
      const routeFor = (request) => ({
        model: Object.keys(config.models).find((key) => config.models[key].id === request.model),
        effort: request.effort,
      });
      const current = routeFor(arm.requests[i]);
      const baselineRoute = routeFor(baselineRequests[i]);
      const activity = arm.requests[i].activity;
      const currentModel = config.models[current.model];
      const baselineModel = config.models[baselineRoute.model];
      const currentCapability = currentModel && policyCapability(candidate, currentModel, current, activity);
      const baselineCapability = baselineModel && policyCapability(baseline, baselineModel, baselineRoute, activity);
      if (!Number.isFinite(currentCapability) || !Number.isFinite(baselineCapability)) {
        arm.capability.missingRatings++;
        continue;
      }
      if (currentCapability < baselineCapability) {
        arm.capability.regressions++;
        const previousBaseline = i > 0 ? baselineRequests[i - 1] : null;
        const previousRoute = previousBaseline && routeFor(previousBaseline);
        const previousModel = previousRoute && config.models[previousRoute.model];
        const previousCapability =
          previousModel && policyCapability(baseline, previousModel, previousRoute, baselineRequests[i - 1].activity);
        if (
          Number.isFinite(previousCapability) &&
          baselineCapability > previousCapability &&
          arm.requests[i].stepAction !== 'step' &&
          arm.requests[i].stepAction !== 'hold-step'
        )
          arm.capability.missedUpgrades++;
      }
    }
  }
  const baselineReference = Array(events.length).fill('claude-opus-5-6@high');
  const actualBaseline = output['Auto baseline'].requests.map(({ model, effort }) => `${model}@${effort}`);
  const baselineFidelity =
    baseline !== candidate && JSON.stringify(actualBaseline) === JSON.stringify(baselineReference);
  return {
    catalog,
    syntheticAssumptions: {
      requests: events.length,
      inputTokens: 1000,
      outputTokens: 100,
      repeatedRouteCacheReadTokens: 500,
      firstOrChangedRouteCacheWriteTokens: 1000,
      cacheWarmthMeasured: false,
      outcomesSynthetic: true,
    },
    arms: output,
    baselineReference: baseline !== candidate ? baselineReference : null,
    baselineFidelity,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.length !== 4 || args[0] !== '--baseline' || args[2] !== '--candidate')
    throw new Error('Usage: --baseline ROOT --candidate ROOT');
  const [baseline, candidate] = await Promise.all([loadPolicy(args[1]), loadPolicy(args[3])]);
  const catalogs = [
    runSequence(baseline, candidate, 'mixed'),
    runSequence(baseline, candidate, 'weak-plan-control'),
    runSequence(baseline, candidate, 'shared-step'),
  ];
  for (const result of catalogs) assertComparisonControls(result.catalog, result.arms);
  console.log(JSON.stringify({ catalogs }, null, 2));
}
