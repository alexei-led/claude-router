// Configs and records the golden, pane and graphical tests share.
import { DEFAULTS, loadConfig } from '../lib/config.mjs';
import { emptySubagentStore, recordAgent, spawnRecord } from '../lib/subagents.mjs';
import { emptyUsage, recordUsage } from '../lib/usage.mjs';
import { at, NOW, reply } from './usage-fixtures.mjs';

export const KEYS_SET = { jev: null, clef: null, 'clef-flash': null, 'clef-omni': null };
export const TABS = ['now', 'routes', 'policy', 'classifier', 'usage'];
// One model at different efforts: the session and Usage show the effort mix, not a saving.
export const EFFORT_ONLY = {
  ...DEFAULTS,
  activityRouting: 'off',
  routes: Object.fromEntries(
    Object.entries(DEFAULTS.routes).map(([tier, route]) => [tier, { model: 'opus', effort: route.effort }]),
  ),
};
// Haiku bills credits, the rest the plan: the mixed wording.
export const MIXED_BILLING = {
  ...DEFAULTS,
  models: Object.fromEntries(
    Object.entries(DEFAULTS.models).map(([key, model]) => [
      key,
      { ...model, billing: key === 'haiku' ? 'credits' : 'plan' },
    ]),
  ),
};
// The savings totals kept from before the usage records, which All adds.
export const LEGACY = {
  version: 1,
  since: 1,
  replies: 400,
  routedUsd: 41.18,
  yoursUsd: 52.6,
  cheaperUsd: -14.9,
  strongerUsd: 0,
  switchUsd: 3.48,
};
// One reply so far: the early-session note.
export const EARLY = recordUsage(emptyUsage(), [reply(at(2026, 10, 13, 10), 'code')], { now: at(2026, 10, 13, 10) });
// A live reply whose cache rebuild cost more than the cheaper model saved.
export const LOST = { ...reply(at(2026, 10, 13, 10), 'code'), sums: [1, 1, 0.5, -0.1, 0, 0.6, 0, 0, 0] };

// Subagent records: `[day, type or pass:reason, model, core model]` per agent, one flush each.
function agentStore(agents) {
  let store = emptySubagentStore();
  for (const [day, kind, model, core] of agents) {
    const pass = kind.startsWith('pass:') ? kind.slice(5) : null;
    const agent = {
      ...spawnRecord({
        sessionId: 's1',
        spawn: { subagentType: pass ? 'x' : kind },
        pass,
        choice: pass ? null : 'haiku',
        routedModel: model,
        coreModel: core,
        move: model === core || pass ? null : model.includes('opus') ? 'up' : 'down',
      }),
      requests: 2,
      pricedRequests: 2,
      actualUsd: model.includes('opus') ? 0.5 : 0.1,
      otherUsd: pass ? 0 : model === core ? 0.1 : core.includes('opus') ? 0.5 : 0.2,
    };
    store = recordAgent(store, agent, at(2026, 10, day));
  }
  return store;
}
export const AGENTS = agentStore([
  [9, 'Explore', 'claude-haiku-5-5', 'claude-opus-5-6'],
  [11, 'Explore', 'claude-haiku-5-5', 'claude-opus-5-6'],
  [13, 'Explore', 'claude-haiku-5-5', 'claude-opus-5-6'],
  [13, 'dev-flow:reviewer', 'claude-opus-5-6', 'claude-sonnet-5-6'],
  [13, 'dev-flow:reviewer', 'claude-sonnet-5-6', 'claude-sonnet-5-6'],
  [13, 'dev-flow:reviewer', 'claude-haiku-5-5', 'claude-sonnet-5-6'],
  [13, 'pass:workflow', 'claude-opus-5-6', null],
]);

// A model on its own account with a fallback chain from each plan model.
export const GLM = {
  id: 'glm-5.4[1m]',
  input: 1,
  output: 2,
  cacheRead: 0.1,
  contextWindow: 1_000_000,
  billing: 'credits',
  efforts: ['high', 'max'],
  account: 'zai',
};
export const CHAINED = loadConfig({
  userFile: { models: { glm: GLM }, fallbacks: { opus: ['glm@max', 'sonnet'], sonnet: ['glm@high'] } },
});
// The Claude plan's 5h window used up, back in three hours.
export const PLAN_HELD = {
  kind: 'window',
  window: 'five_hour',
  error: 'rate_limit',
  since: NOW,
  until: NOW + 3 * 3600e3,
  streak: 1,
};
