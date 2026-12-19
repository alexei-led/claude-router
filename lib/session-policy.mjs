// Session policy never bypasses Auto eligibility, recovery, payment choices or host effort holds.
import { episodePolicy, sessionPolicy } from './config.mjs';
import { canonicalModel } from './providers.mjs';

const START = {
  cost: ['claude-haiku-5-5', 'high'],
  balanced: ['claude-sonnet-5-5', 'low'],
  quality: ['claude-sonnet-5-5', 'high'],
};

// Check the request as well as any catalog interpretations of a short alias. A custom
// gateway may carry Claude IDs too. Unrelated providers do not inherit a Claude ladder.
export function withinSessionCeiling(config, mode, ids, effort) {
  if (!sessionPolicy(config) || mode !== 'cost') return true;
  return ids.every((id) => {
    const name = canonicalModel(id);
    if (typeof name !== 'string') return true;
    // Bedrock foundation-model and geographic inference-profile IDs. This is
    // only a ceiling check; the deployment ID remains distinct for routing and ratings.
    const model = name.replace(/^(?:(?:us|eu|apac|global)\.)?anthropic\.(?=claude-)/i, '');
    if (/^(?:anthropic\/)?(?:claude-)?(?:opus|fable)(?:-|$)/i.test(model)) return false;
    return (
      !/^(?:anthropic\/)?(?:claude-)?(?:sonnet|haiku)(?:-|$)/i.test(model) ||
      (effort !== 'max' && !Number.isFinite(effort))
    );
  });
}

export function discoveryTarget(input, pool, mode, demand) {
  if (
    !input?.startup ||
    !sessionPolicy(input.config) ||
    demand > 1 ||
    input.changeCause ||
    input.incumbentOrigin ||
    input.wireHold
  )
    return null;
  const { facts, advice } = input;
  if (
    facts.historyMeasured !== false ||
    facts.requests !== 0 ||
    facts.progress ||
    facts.midTurn ||
    facts.failure ||
    !['micro', 'low'].includes(advice?.choice)
  )
    return null;
  // Do not impose the Claude startup ladder on a mixed gateway.
  if (!Object.values(input.config.models).every((spec) => /^claude-(haiku|sonnet|opus|fable)-/.test(spec.id)))
    return null;
  // Only explicit Claude IDs, never user aliases or gateway roles, can select a launch preference.
  const [model, effort] = START[mode];
  const fit = pool.find((c) => canonicalModel(c.capabilityModel?.id) === model && c.route.effort === effort);
  if (!fit) return null;
  const p = advice.probabilities;
  const bar = input.config.policy.upgradeBase;
  if (p?.[advice.choice] >= bar) return fit;
  // Pool the two easy labels only when the route also meets the harder one's full mode margin.
  const margin = mode === 'quality' ? 0.5 : mode === 'cost' ? -input.config.autoTuning.costDiscount : 0;
  const mass = p?.micro + p?.low;
  return episodePolicy(input.config) && fit.capability >= 1 + margin && mass >= bar && mass <= 1.001 ? fit : null;
}

// A real response to the fitted first pair, not the existence of saved votes, opens this window.
export function fastCorrection(config, facts) {
  return (
    sessionPolicy(config) &&
    facts.discovery === true &&
    facts.historyMeasured === true &&
    Number.isSafeInteger(facts.requests) &&
    facts.requests >= 1 &&
    facts.requests <= 3 &&
    !facts.midTurn &&
    !facts.progress &&
    !facts.failure
  );
}

export function sessionRefuses(config, mode, decision) {
  return (
    sessionPolicy(config) &&
    mode === 'cost' &&
    (decision?.reason === 'effort-unavailable' ||
      ((decision?.pinned || decision?.keyword) &&
        decision.auto?.outcome !== 'meets-demand' &&
        !decision.effortOverride))
  );
}
