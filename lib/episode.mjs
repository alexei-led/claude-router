// Only the confirmed main-reply path may change the working model. An unconfirmed
// proposal (including a pinned or externally substituted route) cannot open an excursion.
import { EFFORTS, TIERS } from './config.mjs';
import { nextContextTokens } from './cost.mjs';
import { episodeCost } from './episode-cost.mjs';
import { canonicalModel } from './providers.mjs';

const level = (n) => Number.isFinite(n) && n >= 0 && n <= 3 && Number.isInteger(n * 2);
const valid = (e, requests) =>
  e &&
  Number.isSafeInteger(requests) &&
  requests > 0 &&
  e.requests === requests &&
  typeof e.home === 'string' &&
  !!e.home &&
  typeof e.served === 'string' &&
  !!e.served &&
  Number.isSafeInteger(e.homeOutput) &&
  e.homeOutput >= 0 &&
  (e.home === e.served ? e.peak === null : level(e.peak));

export function recordEpisode(previous, { model, requests, outputTokens, step }) {
  if (
    !step ||
    step.pinned ||
    !level(step.demand) ||
    typeof model !== 'string' ||
    !model ||
    !Number.isSafeInteger(outputTokens) ||
    outputTokens < 0
  )
    return null;
  const served = canonicalModel(model);
  const base = { home: served, served, requests, homeOutput: outputTokens, peak: null };
  if (!valid(previous, requests - 1) || served === previous.home) return base;
  if (served !== previous.served) {
    if (!['upgrade', 'escalation', 'escalation-unknown'].includes(step.reason)) return base;
    return { home: previous.home, homeOutput: previous.homeOutput, served, requests, peak: step.demand };
  }
  // A second hard user request makes this sustained work. Tool requests and reviews
  // do not independently establish that the new working model should stick.
  if (step.first && TIERS.indexOf(step.choice) >= previous.peak && step.demand >= previous.peak) return base;
  return { home: previous.home, homeOutput: previous.homeOutput, served, requests, peak: previous.peak };
}

function canReturn(input, demand, normal) {
  const { config, facts, advice } = input;
  const e = facts.episode;
  if (
    !valid(e, facts.requests) ||
    !level(e.peak) ||
    e.home === e.served ||
    demand.raw >= e.peak ||
    // A rebound can still be below the peak. Never let it authorize a return as an upgrade.
    demand.level > demand.state.routedDemand ||
    normal.outcome !== 'meets-demand' ||
    ![null, 'effort-first'].includes(normal.reason) ||
    input.startup ||
    input.pin ||
    input.keyword ||
    input.wireHold ||
    input.changeCause ||
    input.incumbentOrigin ||
    input.contextKnown !== true ||
    facts.historyMeasured !== true ||
    facts.progress ||
    facts.midTurn ||
    facts.failure ||
    facts.verified !== true ||
    !facts.downAllowed ||
    !facts.dwellAllowed ||
    demand.headroom ||
    demand.escalated ||
    demand.state.turn <= demand.state.holdUntilTurn
  )
    return false;
  const index = TIERS.indexOf(advice?.choice);
  const votes = demand.state.votes.slice(-config.policy.downgradeVotes);
  return (
    index >= 0 &&
    index <= demand.raw &&
    advice.probabilities?.[advice.choice] >= config.policy.downgradeMass &&
    votes.length === config.policy.downgradeVotes &&
    votes.every((v) => v <= demand.raw)
  );
}

// Re-rank only an already adequate same-model choice. Never relax dwell, a
// checkpoint, a payment preference or a mandatory upgrade for an optional return.
export function episodeTarget(input, demand, candidates, normal) {
  if (!canReturn(input, demand, normal)) return normal;
  const { config, facts, now } = input;
  const e = facts.episode;
  const current = candidates.find((c) => c.incumbent);
  const stay = candidates.find((c) => c.route === normal.route);
  if (
    !current?.eligible ||
    !stay?.eligible ||
    current.capability === null ||
    canonicalModel(current.capabilityModel.id) !== e.served ||
    canonicalModel(stay.capabilityModel.id) !== e.served ||
    canonicalModel(facts.lastRequest?.model) !== e.served ||
    current.capability < normal.requirement
  )
    return normal;
  const choices = candidates.filter(
    (c) =>
      c.eligible &&
      c.selectable &&
      c.billing === current.billing &&
      canonicalModel(c.capabilityModel.id) === e.home &&
      c.capability !== null &&
      c.capability >= normal.requirement,
  );
  const back = choices.sort(
    (a, b) =>
      a.estimate.maxUsd - b.estimate.maxUsd || EFFORTS.indexOf(a.route.effort) - EFFORTS.indexOf(b.route.effort),
  )[0];
  if (
    !back ||
    nextContextTokens(facts) >=
      0.75 * Math.min(current.capabilityModel.contextWindow, back.capabilityModel.contextWindow)
  )
    return normal;
  const outputTokens = Math.min(facts.lastRequest.outputTokens, e.homeOutput);
  const horizon = config.policy.downgradeHorizonTurns;
  for (const reference of new Set([current, stay])) {
    const result = episodeCost(config, { from: reference.route, to: back.route, facts, now, horizon, outputTokens });
    if (result.status !== 'favorable') return normal;
  }
  return { ...normal, route: back.route, capability: back.capability, estimate: back.estimate, reason: 'episode' };
}
