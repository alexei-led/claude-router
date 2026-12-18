import { assessCandidates } from './auto-engine.mjs';
import { restoreSavedPin } from './auto-route.mjs';
import { EFFORTS } from './config.mjs';
import { bindEffort } from './effort-override.mjs';
import { heldAsSeen, heldIds } from './failover.mjs';
import { economicConfig, historyCompatible, isModelAllowed, isSameModel } from './route.mjs';

// Before Auto has initialized, successive one-turn choices must restore the original manual route,
// not the effort temporarily served by the previous choice.
const restoration = (loop, binding) => ({
  beforeEffort: loop.decision?.beforeEffort ?? { model: binding.id, effort: binding.from },
  ...(loop.decision?.beforeEffortExternal ? { beforeEffortExternal: true } : {}),
});

const refusal = (loop, input, binding) => ({
  ...loop,
  hasRoutedDecision: true,
  turnId: input.facts.turnKey,
  suspended: false,
  decision: {
    tier: null,
    activity: null,
    floorActivity: null,
    route: null,
    model: input.engineModel ?? input.nativeModel,
    effort: input.facts.effort ?? null,
    reason: 'effort-unavailable',
    pinned: true,
    effortOverride: binding,
    ...restoration(loop, binding),
    requestedPin: null,
    comparison: null,
    goal: null,
    taskPhase: null,
  },
});

export function effortRoute(config, loop, input) {
  const binding = input.effortOverride;
  if (!binding) return loop;
  if (loop.turnId === input.facts.turnKey && loop.decision?.reason === 'effort-unavailable') return loop;
  const currentLoop = loop.turnId !== input.facts.turnKey ? restoreSavedPin(loop) : loop;
  const direction = EFFORTS.indexOf(binding.effort) > EFFORTS.indexOf(binding.from) ? 'up' : 'down';
  const checked = bindEffort(config, { model: binding.id, effort: binding.from }, direction);
  if (!checked || checked.model !== binding.model || checked.effort !== binding.effort || checked.id !== binding.id)
    return refusal(currentLoop, input, binding);
  const projected = economicConfig(config, currentLoop);
  const spec = projected.models[checked.model];
  const requestedSpec = config.models[checked.model];
  if (
    !spec ||
    !requestedSpec ||
    !historyCompatible(projected, input.nativeModel, spec.id) ||
    !isModelAllowed(requestedSpec.id, input.availableModels, input.nativeModel)
  )
    return refusal(currentLoop, input, binding);
  const heldNow = input.held ?? heldIds(config, currentLoop.held, input.accountHolds ?? {}, input.now);
  const held = heldAsSeen(heldNow, currentLoop.resolutions);
  const physical = currentLoop.lastRequest?.model ?? input.engineModel ?? input.nativeModel;
  const incumbentModel = Object.keys(projected.models).find(
    (key) => isSameModel(projected.models[key].id, physical) || isSameModel(physical, projected.models[key].id),
  );
  if (!incumbentModel && input.contextKnown === false) return refusal(currentLoop, input, binding);
  const candidate = assessCandidates({
    config: projected,
    facts: {
      ...input.facts,
      ineligible: (currentLoop.ineligible ?? []).map((id) => currentLoop.resolutions?.[id] ?? id),
    },
    now: input.now,
    incumbent: { model: incumbentModel ?? checked.model, effort: checked.from },
    contextKnown: input.contextKnown,
    nativeModel: input.nativeModel,
    availableModels: undefined,
    held,
    activity: input.activity ?? null,
    mode: config.routingMode?.mode ?? config.mode,
    autoRestrictions: config.routingEngine === 'auto',
  }).find(({ route }) => route.model === checked.model && route.effort === checked.effort);
  if (!candidate?.eligible) return refusal(currentLoop, input, binding);
  return {
    ...currentLoop,
    hasRoutedDecision: true,
    turnId: input.facts.turnKey,
    suspended: false,
    decision: {
      tier: null,
      activity: null,
      floorActivity: null,
      route: { model: checked.model, effort: checked.effort },
      model: config.models[checked.model].id,
      effort: checked.effort,
      reason: direction === 'up' ? 'effort-up' : 'effort-down',
      pinned: true,
      effortOverride: checked,
      ...restoration(currentLoop, checked),
      requestedPin: null,
      comparison: null,
      goal: null,
      taskPhase: null,
    },
  };
}
