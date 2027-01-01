// Defaults, user overrides and validation. Pure: callers pass env and the parsed user file.

import { listPrice } from './prices.mjs';
import { canonicalModel, executionDefaults, ordinaryMax, PRESET_TOP, providerName } from './providers.mjs';
import { redactSecrets } from './redact.mjs';

export const TIERS = ['micro', 'low', 'medium', 'high'];
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
// What kind of work a turn does, named by what it produces. Closed: the classifier question is built for this set.
export const ACTIVITIES = ['code', 'debug', 'explore', 'plan', 'review', 'ops', 'docs'];
export const ACTIVITY_VALUES = [...ACTIVITIES, 'uncertain'];
// `off` asks nothing new and routes as 1.5; `on`, the default since 1.7, applies overrides.
export const ACTIVITY_MODES = ['off', 'on'];
// `subagentRouting` takes the same modes: `off` asks and records nothing, `on` applies the decision at agent.spawn.
export const SUBAGENT_MODES = ACTIVITY_MODES;
// Both modes took `shadow` until 1.10.1. A file that still sets it is read as not setting the key, and a write from the
// pane drops it.
const MODE_KEYS = ['activityRouting', 'subagentRouting'];
const withoutShadow = (file) =>
  Object.fromEntries(Object.entries(file).filter(([key, value]) => !(value === 'shadow' && MODE_KEYS.includes(key))));
// A `subagents.types` value that asks the classifier instead of naming a model.
export const CLASSIFY = 'classify';
// The routing mode trades cost against answer quality (lib/modes.mjs). Not the session's auto|manual mode.
export const ROUTING_MODES = ['cost', 'balanced', 'quality'];
export const ROUTING_ENGINES = ['table', 'shadow', 'auto'];
// These policies share the same dispatch, effort holds and ordinary decision rules.
export const SESSION_POLICIES = ['session', 'episode'];
export const EFFORT_POLICIES = ['effort-first', 'goal-first', ...SESSION_POLICIES];
export const sessionPolicy = (config) =>
  config?.routingEngine === 'auto' && SESSION_POLICIES.includes(config.autoPolicy);
export const episodePolicy = (config) => config?.routingEngine === 'auto' && config.autoPolicy === 'episode';
export const effortFirst = (config) => config.routingEngine === 'auto' && EFFORT_POLICIES.includes(config.autoPolicy);
export const AUTO_TUNING_CHOICES = {
  costDiscount: [0, 0.5, 1],
  balancedCreditGap: [0.5, 1, 1.5],
  qualityHeadroom: [0, 0.5],
};
// The pane's classifier deadlines. The largest also bounds what a project's local router file may set.
export const DEADLINE_CHOICES_MS = [500, 1000, 1500, 3000, 5000];
// The modes that patch the policy; `balanced` is the base policy itself.
const PATCHED_MODES = ['cost', 'quality'];
const SONNET_HIGH = { model: 'sonnet', effort: 'high' };
const VALAR_DECISIONS_ENDPOINT = 'https://api.valarhq.ai/v1/decisions';
// Anthropic finds an old cache entry only within 20 blocks of the breakpoint; a tool step adds about 3.
export const RETURN_RULES = ['apply', 'shadow', 'off'];
const EXPLICIT_LOOKBACK = 6;

export const CONSULT_TRIGGERS = ['hard', 'failure'];
// Stage 4: the mean output (including reasoning) of the Opus 5.5 xhigh advice calls.
// See docs/reports/consultant-stage4.md. Actual consultations replace this prior with their median.
export const CONSULT_REPLY_PRIOR = 6_600;

export const DEFAULTS = {
  routingEngine: 'table',
  autoPolicy: 'classic',
  consultant: {
    enabled: false,
    when: CONSULT_TRIGGERS,
    model: /** @type {string|null} */ (null),
    effort: /** @type {string|null} */ (null),
    switchWhen: /** @type {'cost'|'never'|{count: number, minutes: number}} */ ('cost'),
    timeoutSeconds: 120,
  },
  autoTuning: { costDiscount: 0.5, balancedCreditGap: 1, qualityHeadroom: 0.5 },
  baselineTier: 'low',
  // Haiku 5.5 is the worker at `low` and `micro`: at high effort it scored above Sonnet 5.5 at low, and at xhigh near
  // Sonnet at medium, for a fraction of the cost per attempt (Anthropic's OSWorld 2.1 effort chart: computer use, not
  // coding). Opus 5.5 at medium matched or beat Sonnet 5.5 at xhigh at 25-50% lower cost per task on Terminal-Bench
  // 4.0, FrontierCode v1.1 and CursorBench 4.0 (anthropic.com/claude-sonnet-5-5). Those are the last measured numbers;
  // Opus 5.6 and Sonnet 5.6 keep the same slots and prices and carry the 5.5 ratings (lib/evidence.mjs), not new ones.
  // `high` is Opus 5.6 at high, and `quality` runs it at xhigh. In a small own test on 2026-12-28 (four Go steps, 12 runs
  // per effort) Opus passed 12 of 12 at high for $0.35 a task and 11 of 12 at xhigh for $0.50. Router never picks a
  // Claude or GPT model's `max` by itself: it costs about three times as much as xhigh and takes two to three times as
  // long, for a few benchmark points. These are routing defaults, not a claim of equal model quality.
  routes: {
    high: { model: 'opus', effort: 'high' },
    medium: { model: 'opus', effort: 'medium' },
    low: { model: 'haiku', effort: 'high' },
    micro: { model: 'haiku', effort: 'medium' },
  },
  // Sparse per-field overrides of `routes` by activity; a missing activity, tier or field inherits the tier's route.
  // Coding is where Haiku is weakest (Terminal-Bench 4.0: Haiku 5.5 39.2%, Sonnet 5.5 70.6%), so `low` work that
  // edits, debugs, plans or reviews runs on Sonnet. At `high`, not `medium`: on FrontierCode Main Sonnet scored ~49%
  // at high and ~37% at medium, below Haiku at high (~42%). Command runs at `medium` lasted 6-11 requests at the
  // median in one developer's replay, long enough for Haiku to repay its cache write (~4 requests from Opus at ~350K
  // context). Haiku trails on multi-step tool work (OSWorld 2.1: ~61% at high, Opus ~79% at medium), so `high` ops
  // stays on Opus, and repeated tool errors still escalate. Moving explore and docs saved nothing in the replay, and
  // Haiku trails on research (HLE with tools 50.1% vs Opus 63.0%), so they keep the base routes. Two cells, one more cache (Sonnet at high) than the base routes.
  activityRouting: 'on',
  activities: {
    code: { low: SONNET_HIGH },
    debug: { low: SONNET_HIGH },
    plan: { low: SONNET_HIGH },
    review: { low: SONNET_HIGH },
    ops: { medium: { model: 'haiku', effort: 'high' } },
  },
  // Subagents get one model at agent.spawn, never between their steps. An agent whose definition names no model, says
  // `inherit`, or sets `modelRouting: auto` gets `light`, `standard` or `heavy` from the classifier; a pinned one keeps
  // its model. `types` overrides by agent type: a models key, `classify`, or null to never route it. A key without a
  // colon matches only the built-in of that name, whose definition is not readable, so only the listed built-ins route.
  // A workflow `agent()` is always `workflow-subagent`, whatever its own type says; its own `agent({ model })` stands.
  // A listed type is routed even if it pins a model.
  subagentRouting: 'on',
  // Names of models that choose the real model themselves, such as a gateway's router; `*` ends a prefix. While one is
  // selected routing is off, and no `models` entry may name one.
  selfRouted: [],
  // While a tool of the main conversation outruns its prompt cache, one $.model.fork per lifetime reads it
  // (lib/keep-warm.mjs).
  keepWarm: 'on',
  subagents: {
    types: { Explore: 'haiku', Plan: CLASSIFY, 'general-purpose': CLASSIFY, 'workflow-subagent': CLASSIFY },
    light: 'haiku',
    standard: 'sonnet',
    heavy: 'opus',
    // The classifier's probability of `high` a task needs to run on `heavy`.
    heavyMass: 0.8,
  },
  // `id` selects the native model. List prices (USD per million tokens) come from prices.mjs, which the price check
  // keeps in step with each vendor's page. `cacheRead` is absolute, not a multiplier (Opus 5.6 and Sonnet 5.6 read at
  // 0.05x input, Haiku 5.5 at the standard 0.1x). `longContext` multiplies every rate of a request whose prompt
  // (input, cache read and cache write) is over `above` tokens; `offPeak` multiplies them outside the peak hours.
  // `output` feeds the downgrade tax.
  // `efforts` lists what the model accepts; an empty list means no effort field and no adaptive thinking. A change
  // must also change test/fixtures/effort-support.json, from a new probe against the real API.
  // Fable 5.2 is listed for routes you set; no default route runs it, and Auto picks it only for such a route. At twice Opus 5.6's token price it costs less
  // per task only against Opus at its top efforts: Fable at high matched Opus 5.5 at max on FrontierCode 2.0 (45.3% vs
  // 45.5%) at ~52% of the cost per task (Anthropic's system card). Opus 5.6 stays the default.
  models: {
    fable: {
      id: 'claude-fable-5-2',
      capability: {},
      strength: 4,
      ...listPrice('claude-fable-5-2'),
      contextWindow: 1_000_000,
      billing: 'plan',
      efforts: EFFORTS,
    },
    opus: {
      id: 'claude-opus-5-6',
      // Lead-approved user-derived policy from DEFAULTS balanced base routes and PR #79 methodology, not benchmark or quality.
      capability: {
        medium: 2, // built-in base route medium
        high: 3, // built-in base route high
        xhigh: 3, // the top of the scale, where `quality` runs base route high
      },
      strength: 3,
      ...listPrice('claude-opus-5-6'),
      contextWindow: 1_000_000,
      billing: 'plan',
      efforts: EFFORTS,
    },
    sonnet: {
      id: 'claude-sonnet-5-6',
      capability: {},
      strength: 2,
      ...listPrice('claude-sonnet-5-6'),
      contextWindow: 1_000_000,
      billing: 'plan',
      efforts: EFFORTS,
    },
    haiku: {
      id: 'claude-haiku-5-5',
      // Lead-approved user-derived policy from DEFAULTS balanced base routes and PR #79 methodology, not benchmark or quality.
      capability: {
        medium: 0, // built-in base route micro
        high: 1, // built-in base route low
      },
      strength: 1,
      ...listPrice('claude-haiku-5-5'),
      contextWindow: 1_000_000,
      billing: 'plan',
      efforts: EFFORTS,
    },
  },
  cache: {
    mode: 'explicit',
    effortScope: 'auto',
    writeMultiplier: { '5m': 1.25, '1h': 2 },
    ttlMs: { '5m': 300_000, '1h': 3_600_000 },
    warmMarginMs: 30_000,
    // An explicit cache is found again only if the breakpoint is at most 20 blocks from the cached entry (Anthropic's
    // lookback window); a tool step adds about 3, so after more than 6 requests on other models the old entry is lost
    // within its lifetime. Measured on real sessions: a return after <=6 requests read the old cache 118 times of 125,
    // after 7+ requests under an hour 9 of 84. Automatic caches (DeepSeek, Valar) have no such limit.
    lookbackRequests: EXPLICIT_LOOKBACK,
    // How long an automatic cache lasts when the provider keeps it on its own: the prior for "still warm", which the
    // hit rates Router learns from the replies then correct. Explicit caches live as long as the session's `ttlMs`.
    lifetimeMs: 3_600_000,
  },
  policy: {
    upgradeVotes: 2,
    upgradeBase: 0.75,
    upgradeSlope: 0.15,
    upgradePivotUsd: 0.5, // tax at which half the slope applies: $0.20 of tax raises the bar to ~0.79, $4 to ~0.88
    jumpConfidence: 0.95,
    downgradeVotes: 2,
    downgradeMass: 0.9,
    downgradeSlope: 0.08, // a cold candidate raises the bar toward ~0.98, same shape as the upgrade bar
    downgradePivotUsd: 0.5,
    downgradeHorizonTurns: 5, // turns whose output and read savings offset a downgrade's cache write
    continuationMass: 0.7,
    escalationHoldTurns: 2,
    // Inside a turn the classifier is asked again every this many requests, in the background; 0 turns it off. The
    // answer applies at a later step, so a step never waits for it. Not tuned yet.
    reviewEveryRequests: 4,
    // A move to a cheaper route on the same task waits this many requests after the last model change, and for a
    // verification command (tests, build, lint) that passed since then. Not tuned yet.
    minDwellRequests: 8,
    // Ceiling on a cold cache write to a `credits` model. No default model bills credits, so this is
    // inert until a user adds one in router.json; a Claude Code turn starts near 100k tokens.
    cashCapUsd: 2,
    // An activity applies only above this probability; below it a new task goes back to the base route. Not tuned on any
    // classifier yet: the probe results record whether the label was right, not its probability.
    activityMass: 0.6,
    // Whether a switch counts the way back: leaving a warm explicit cache costs the late rewrite that a return after its
    // lookback would pay, and a return in the last requests of the lookback is credited the write it saves. `apply` uses
    // it, `shadow` decides both ways and records the difference, `off` ignores it.
    returnRule: 'shadow',
  },
  // `cost` uses a cheaper route where the turn allows it, `quality` a stronger one; `balanced` routes as 1.14. The
  // routes stay as configured: the mode moves a tier's route one step (lib/modes.mjs). Each mode's `policy` replaces
  // those fields of `policy` while it is active. The values started as codex-router's presets. 1.16 sets cost's upgrade
  // bar to balanced's (2 votes from 0.75): from 3 votes at 0.85 the bar, raised by the cache write of a cold stronger
  // model, sat at 0.92 from 60k tokens and 0.97 at 254k, so a cost turn on Haiku kept a task the classifier scored
  // hard at 90%. Cost still moves down sooner. 1.21.1 lowers cost's downgrade bar: in 578 recorded cost decisions
  // (one developer, Clef and Jev, ~430k-token contexts) the classifier chose `high` on 33% of answers but the router ran
  // `high` on 58%, because none of the 136 answers for a lower tier cleared the ~0.87 bar a cold cheaper cache set.
  // 0.65, not 0.6: an upgrade counts all mass above the incumbent, so a near-tie that moved two tiers up must not drop
  // straight back to a warm cheaper cache.
  // Not tuned on outcomes yet.
  mode: 'balanced',
  modes: {
    cost: {
      policy: {
        upgradeVotes: 2,
        upgradeBase: 0.75,
        jumpConfidence: 0.98,
        downgradeVotes: 1,
        downgradeMass: 0.65,
        minDwellRequests: 4,
        escalationHoldTurns: 1,
      },
    },
    quality: {
      policy: {
        upgradeVotes: 1,
        upgradeBase: 0.6,
        jumpConfidence: 0.9,
        downgradeVotes: 3,
        downgradeMass: 0.95,
        minDwellRequests: 16,
        escalationHoldTurns: 4,
      },
    },
  },
  // The active entry of `classifiers`. `api` names the wire protocol (CLASSIFIER_APIS); a user entry without one speaks
  // `system-one`. `keyOption` names the plugin option that holds the bearer key, or null for no key (a local server);
  // a `{name}` in `endpoint` is filled from the plugin option of that name. Both must be in CLASSIFIER_OPTIONS.
  // Cloudflare wraps the System One answer in `result`; the parser reads both shapes.
  classifier: 'jev',
  classifiers: {
    jev: {
      label: 'Jev',
      api: 'system-one',
      endpoint: 'https://api.typesafe.ai/v1/systemone',
      model: 'jev-1.16.0',
      keyOption: 'typesafe_api_key',
      timeoutMs: 1500,
    },
    clef: {
      label: 'Clef 2',
      api: 'system-one',
      endpoint: 'https://api.cloudflare.com/client/v4/accounts/{cloudflare_account_id}/ai/run/@cf/cloudflare/clef-2',
      model: 'clef-2',
      keyOption: 'cloudflare_api_token',
      timeoutMs: 3000,
    },
    'clef-flash': {
      label: 'Clef Flash',
      api: 'system-one',
      endpoint:
        'https://api.cloudflare.com/client/v4/accounts/{cloudflare_account_id}/ai/run/@cf/cloudflare/clef-flash',
      model: 'clef-flash',
      keyOption: 'cloudflare_api_token',
      timeoutMs: 3000,
    },
    'clef-omni': {
      label: 'Clef Omni',
      api: 'system-one',
      endpoint: 'https://api.cloudflare.com/client/v4/accounts/{cloudflare_account_id}/ai/run/@cf/cloudflare/clef-omni',
      model: 'clef-omni',
      keyOption: 'cloudflare_api_token',
      timeoutMs: 3000,
    },
    openai: {
      label: 'OpenAI',
      api: 'openai-decisions',
      endpoint: 'https://api.openai.com/v1/decisions',
      model: 'gpt-6-luna',
      keyOption: 'openai_api_key',
      timeoutMs: 3000,
    },
    'valar-joey': {
      label: 'Valar Joey',
      api: 'system-one',
      endpoint: VALAR_DECISIONS_ENDPOINT,
      model: 'joey-1',
      keyOption: 'valar_api_key',
      timeoutMs: 3000,
    },
    'valar-elephant': {
      label: 'Valar Elephant',
      api: 'system-one',
      endpoint: VALAR_DECISIONS_ENDPOINT,
      model: 'elephant-1',
      keyOption: 'valar_api_key',
      timeoutMs: 3000,
    },
    // Ollama runs on this machine: no key, and the prompt text stays local. `model` is any tag you have pulled.
    // Its first token is read with `think: false`; thinking models otherwise spend it on reasoning text.
    ollama: {
      label: 'Ollama',
      api: 'ollama',
      endpoint: 'http://127.0.0.1:11434/api/chat',
      model: 'qwen3.5:9b',
      keyOption: null,
      timeoutMs: 5000,
    },
  },
  context: { recentTurns: 6, maxTextChars: 1200, redactSecrets: true, sendNamedFile: false },
  // Stand-ins for a model that is held out: an ordered list per source models key, each entry a models key or
  // `key@effort`. A list is not followed through its targets' own lists.
  fallbacks: {},
  // Named routing patches on top of this profile, which a session can switch between (lib/setups.mjs). Only the
  // profile file holds them.
  setups: /** @type {Record<string, object>} */ ({}),
  // Per account: `reset: { monthly: 1-28, tz }`, the day a calendar limit ends (midnight in `tz`). Accounts group the
  // models that share one quota (models.*.account); see accountOf.
  accounts: {},
};

// A setup's name; `profile` is what `/router use` takes to go back to no setup.
export const NO_SETUP = 'profile';
export const SETUP_NAME_RULE = '1 to 24 of a-z, 0-9 and -, starting with a letter; profile is reserved';
export const isSetupName = (name) => /^[a-z][a-z0-9-]{0,23}$/.test(name) && name !== NO_SETUP;

// Keys a route, a model or a classifier entry may carry. The other closed sections take their key sets from DEFAULTS.
const ROUTE_KEYS = ['model', 'effort'];
const MODEL_KEYS = [
  'id',
  'input',
  'output',
  'cacheRead',
  'longContext',
  'offPeak',
  'contextWindow',
  'billing',
  'efforts',
  'strength',
  'capability',
  'imageInput',
  'account',
  'requiresOwnHistory',
  'autoUse',
  'cache',
];
const CLASSIFIER_KEYS = ['label', 'api', 'endpoint', 'model', 'keyOption', 'timeoutMs'];
// The wire protocols a classifier can speak. Each has an adapter in classifier-apis.mjs; a test keeps the two in step.
export const CLASSIFIER_APIS = ['system-one', 'openai-decisions', 'ollama'];
// The plugin options a classifier can read, the userConfig fields of plugin.json, with what each holds as the pane
// names it. The engine lets a Mod read only declared options and literally named environment variables, so a
// classifier cannot name a setting of its own.
export const CLASSIFIER_OPTIONS = {
  typesafe_api_key: 'API key',
  cloudflare_api_token: 'API token',
  cloudflare_account_id: 'account ID',
  openai_api_key: 'API key',
  valar_api_key: 'API key',
};
const OPTION_NAMES = Object.keys(CLASSIFIER_OPTIONS);
// A JSON file can hold these as own keys; merged into a plain object they reach the prototype chain.
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
// The account every model on the Claude plan shares by default: one plan quota blocks all of them.
export const PLAN_ACCOUNT = 'plan';
export const RESET_KEYS = ['monthly', 'tz'];
const ACCOUNT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const MIGRATION_HINT =
  'run node scripts/migrate-config.mjs /path/to/router.json from the router plugin directory';

// Why routing is unavailable, in words the notice can show: they name a file and a setting, never a value.
export class ConfigError extends Error {}

// A message can hold a key, which is the file's own text: mask one that looks like a secret, and control characters.
export const maskProblem = (message) => redactSecrets(message).replace(/[\p{Cc}\p{Cf}]/gu, '?');
const MAX_PROBLEM_CHARS = 200;
const UNKNOWN_KEY = ' is not a known key';
// JSON.parse quotes the file in its message, so only the position it states at the very end is read from it.
function jsonPosition(message, text) {
  const at = / JSON at position (\d+)(?: \(line \d+ column \d+\))?$/.exec(message)?.[1];
  if (at === undefined) return '';
  const lines = text.slice(0, Number(at)).split('\n');
  return ` at line ${lines.length}, column ${lines[lines.length - 1].length + 1}`;
}

// The failure of parsing or loading the router file `file` holding `text`. A plain Error is this module's own message,
// which names a setting; any other kind can quote a value, so its message is left out.
export function configError(error, file, text) {
  const invalid = `invalid router configuration in ${file}`;
  if (error instanceof SyntaxError)
    return new ConfigError(`${invalid}: not valid JSON${jsonPosition(error.message, text ?? '')}`);
  if (error?.constructor !== Error) return new ConfigError(invalid);
  if (error.message.endsWith(MIGRATION_HINT))
    return new ConfigError(`${file} needs migration; run the plugin scripts/migrate-config.mjs with its path`);
  const problem = maskProblem(error.message.replace(/^router\.json /, 'the file '));
  // A long key is cut, never the words that say what is wrong with it.
  if (!problem.endsWith(UNKNOWN_KEY)) return new ConfigError(`${invalid}: ${problem.slice(0, MAX_PROBLEM_CHARS)}`);
  const key = problem.slice(0, -UNKNOWN_KEY.length).slice(0, MAX_PROBLEM_CHARS);
  return new ConfigError(`${invalid}: ${key}${UNKNOWN_KEY}; the installed plugin may be older than the file`);
}

export const defaultsFor = (provider = 'anthropic') => executionDefaults(providerName(provider), DEFAULTS);

/** @param {{ userFile?: { cache?: { mode?: string }, models?: Record<string, { id?: string, capability?: object, efforts?: string[] }> } | null, provider?: string }} [options] */
export function loadConfig({ userFile = null, provider = 'anthropic' } = {}) {
  provider = providerName(provider);
  if (userFile !== null) checkShape(userFile);
  const defaults = defaultsFor(provider);
  const merged = merge(structuredClone(defaults), withoutShadow(userFile ?? {}));
  if (userFile?.cache?.mode && userFile.cache.mode !== defaults.cache.mode)
    merged.cache = mergedCache(defaults.cache, userFile.cache);
  // Model-specific judgments must not follow a different model under the same alias.
  for (const [alias, patch] of Object.entries(userFile?.models ?? {})) {
    const model = merged.models[alias];
    const changed = patch.id && canonicalModel(patch.id) !== canonicalModel(defaults.models[alias]?.id);
    if (changed && !Object.hasOwn(patch, 'strength')) delete model.strength;
    if (Object.hasOwn(patch, 'capability')) model.capability = { ...patch.capability };
    else if (changed) delete model.capability;
    else if (patch.efforts && model.capability && Array.isArray(patch.efforts)) {
      const { efforts } = patch;
      model.capability = Object.fromEntries(
        Object.entries(model.capability).filter(([effort]) =>
          efforts.length ? efforts.includes(effort) : effort === 'default',
        ),
      );
    }
  }
  // A user entry without `api` speaks the System One protocol that every entry spoke before 1.5.
  const config = {
    ...merged,
    provider,
    classifiers: Object.fromEntries(
      Object.entries(merged.classifiers).map(([id, entry]) => [id, { api: 'system-one', ...entry }]),
    ),
  };
  validateConfig(config);
  return config;
}

// Whether the model `id` is one `selfRouted` names.
export function isSelfRouted(patterns, id) {
  const name = canonicalModel(id);
  return (
    typeof name === 'string' &&
    patterns.some((one) => (one.endsWith('*') ? name.startsWith(one.slice(0, -1)) : name === canonicalModel(one)))
  );
}

function validateSelfRouted({ selfRouted, models }) {
  if (!Array.isArray(selfRouted) || !selfRouted.every((one) => typeof one === 'string' && /^[^*\s]+\*?$/.test(one)))
    throw new Error('selfRouted must list model names, each with * only at its end');
  for (const [alias, model] of Object.entries(models))
    if (isSelfRouted(selfRouted, model.id)) throw new Error(`models.${alias}.id is listed in selfRouted`);
}

// The account whose quota the model under `alias` spends: its own setting, else the plan for a plan model, else itself.
export function accountOf(config, alias) {
  const model = Object.hasOwn(config.models, alias) ? config.models[alias] : undefined;
  return model?.account ?? (model?.billing === 'plan' ? PLAN_ACCOUNT : alias);
}

export function activeClassifier(config) {
  return config.classifiers[config.classifier];
}

// The `{name}` placeholders of an endpoint, in order.
export function endpointSettings(endpoint) {
  return [...endpoint.matchAll(/\{([a-z][a-z0-9_]*)\}/g)].map((match) => match[1]);
}

export const sameRoute = (a, b) => a.model === b.model && (a.effort ?? null) === (b.effort ?? null);

// A route draft carries `base`, the routes and baseline it was made from. A tier counts as edited when it differs
// from its base; everything else follows `current`, so a change saved elsewhere meanwhile is neither shown stale
// nor written back.
export function effectiveRoutes(draft, current) {
  const { base } = draft;
  return {
    routes: Object.fromEntries(
      TIERS.map((tier) => [
        tier,
        sameRoute(draft.routes[tier], base.routes[tier]) ? current.routes[tier] : draft.routes[tier],
      ]),
    ),
    baselineTier: draft.baselineTier === base.baselineTier ? current.baselineTier : draft.baselineTier,
  };
}

// A missing activity field inherits from the tier. A null cell explicitly uses the tier even over a lower-layer cell.
export const sameCell = (a, b) => (a && b ? a.model === b.model && a.effort === b.effort : a === b);
const cellOf = (activities, activity, tier) => (activity ? activities?.[activity]?.[tier] : undefined);

// The activity side of a route draft, with the effectiveRoutes rule: a cell or the mode counts as edited when it
// differs from the draft's `base`; everything else follows `current`. A draft built without `activities` or
// `activityRouting` edits none. A null cell is a removed override.
export function effectiveActivities(draft, current) {
  const { base } = draft;
  const activityRouting =
    draft.activityRouting === undefined || draft.activityRouting === base.activityRouting
      ? current.activityRouting
      : draft.activityRouting;
  if (!draft.activities) return { activities: current.activities, activityRouting };
  const activities = {};
  for (const activity of ACTIVITIES) {
    for (const tier of TIERS) {
      const edited = cellOf(draft.activities, activity, tier);
      const cell = sameCell(edited, cellOf(base.activities, activity, tier))
        ? cellOf(current.activities, activity, tier)
        : edited;
      if (cell !== undefined) activities[activity] = { ...activities[activity], [tier]: cell };
    }
  }
  return { activities, activityRouting };
}

// Whether `model` takes a route's effort: each model has a level for a preset's top one.
const takesEffort = (model, effort) => effort === PRESET_TOP || Boolean(model?.efforts.includes(effort));

// The route draft after a pane edit of a tier's own route: `kind` is 'model' (value: alias) or 'effort' (value: effort
// or null). A model change keeps the effort when the new model accepts it. A level picked where a preset's top effort
// already runs it is a change: it is the person's now, and stays on the next model.
export function editTier(draft, current, tier, kind, value) {
  const route = effectiveRoutes(draft, current).routes[tier];
  const picked =
    kind === 'model'
      ? { model: value, effort: takesEffort(current.models[value], route.effort) ? route.effort : null }
      : { model: route.model, effort: value };
  return { ...draft, routes: { ...draft.routes, [tier]: picked } };
}

// The route draft after a pane edit of cell (activity, tier): `kind` is 'model' (value: alias), 'effort' (value:
// effort or null), 'add' or 'remove'. A model change keeps the effort when the new model accepts it, as for routes.
// An added cell starts from the built-in override, so re-adding a removed default restores it, else from the base
// route, which the pane flags as having no effect until edited. An edit that lands on the route the saved cell already
// gives is the saved cell, so a partial cell is not rewritten with the fields it inherits.
/** @param {string | null} [value] */
export function editActivity(draft, current, activity, tier, kind, value = null) {
  const config = { ...current, ...effectiveRoutes(draft, current), ...effectiveActivities(draft, current) };
  const route = writtenRoute(config, tier, activity);
  const previous = cellOf(config.activities, activity, tier);
  const fields = previous === null ? route : previous;
  let cell = {
    model: () => ({
      ...fields,
      model: value,
      ...(route.effort && (value === null || !takesEffort(config.models[value], route.effort)) ? { effort: null } : {}),
    }),
    effort: () => ({ ...fields, effort: value }),
    add: () => ({
      ...(cellOf(defaultsFor(current.provider).activities, activity, tier) ?? writtenRoute(config, tier)),
    }),
    remove: () => null,
  }[kind]();
  const saved = cellOf(draft.base.activities, activity, tier);
  const at = (c) => writtenRoute({ ...config, activities: { [activity]: { [tier]: c } } }, tier, activity);
  if (cell && saved && sameRoute(at(cell), at(saved))) cell = { ...saved };
  const activities = draft.activities ?? draft.base.activities;
  return { ...draft, activities: { ...activities, [activity]: { ...activities[activity], [tier]: cell } } };
}

// The pane's policy controls and the router.json fields they stand for. The classifier deadline saves on its own.
/** @type {Record<string, [string, string]>} */
const TUNING_FIELDS = {
  downgradeVotes: ['policy', 'downgradeVotes'],
  horizon: ['policy', 'downgradeHorizonTurns'],
  cashCapUsd: ['policy', 'cashCapUsd'],
  activityMass: ['policy', 'activityMass'],
};

export function tuningOf(config) {
  return Object.fromEntries(
    Object.entries(TUNING_FIELDS).map(([key, [section, field]]) => [key, config[section][field]]),
  );
}

export function rank(tier) {
  return TIERS.indexOf(tier);
}

// The route the settings give a tier for an activity: the tier's route with that activity's sparse override on top. A
// null activity (off, uncertain, failed) gives the tier's route. Its effort can be a preset's top one, so only code that
// compares or edits settings reads it; everything else reads resolveRoute.
/** @param {string | null} [activity] */
export function writtenRoute(config, tier, activity = null) {
  const route = { ...config.routes[tier], ...cellOf(config.activities, activity, tier) };
  return { model: route.model, effort: route.effort ?? null };
}

// `route` with the effort it runs at. A preset's top effort is the highest level its model lists, below `max` where
// Router may not pick `max` itself, unless the model lists nothing else.
export function asRun(config, route) {
  if (route.effort !== PRESET_TOP) return route;
  const model = config.models[route.model];
  const listed = EFFORTS.filter((effort) => model.efforts.includes(effort));
  const top = listed.findLast((effort) => effort !== 'max' || ordinaryMax(model.id));
  return { ...route, effort: top ?? listed[0] ?? null };
}

// The (model, effort) a tier runs on for an activity.
/** @param {string | null} [activity] */
export const resolveRoute = (config, tier, activity = null) => asRun(config, writtenRoute(config, tier, activity));

// The model entry a route runs on.
export const routeSpec = (config, route) => config.models[route.model];

// The oldest Claude Code the router runs on: the build its failover was checked on live (StopFailure's
// last_assistant_message, a second turn.step request, $.prompt.submit from turn.complete).
export const MIN_CLAUDE_CODE = '2.1.332';

// Whether a Claude Code version, a release or a prerelease build, is at least `from`. An unreadable version is not.
export function versionAtLeast(/** @type {string | undefined | null} */ version, /** @type {string} */ from) {
  const parse = (/** @type {string} */ v) => /^(\d+)\.(\d+)\.(\d+)(?:$|-)/.exec(v)?.slice(1).map(Number);
  const have = parse(version ?? '');
  const need = parse(from) ?? [];
  if (!have) return false;
  for (let i = 0; i < 3; i += 1) if (have[i] !== need[i]) return (have[i] ?? 0) > (need[i] ?? 0);
  return true;
}

// Whether a Claude Code version runs the router: at or above MIN_CLAUDE_CODE.
export const supportedVersion = (version) => versionAtLeast(version, MIN_CLAUDE_CODE);

function merge(base, override) {
  if (Array.isArray(base) || typeof base !== 'object' || base === null) return override;
  const out = { ...base };
  for (const [key, value] of Object.entries(override)) {
    out[key] =
      Object.hasOwn(base, key) && typeof value === 'object' && value !== null && !Array.isArray(value)
        ? merge(base[key], value)
        : value;
  }
  return out;
}

// The lookback an explicit cache has, and that an automatic one lacks (null): a cache the settings switch to the other
// mode keeps the profile's number only if they set one.
const lookbackFor = (mode) => (mode === 'explicit' ? EXPLICIT_LOOKBACK : null);
function mergedCache(base, own) {
  const cache = merge(base, own);
  if (own.mode && own.mode !== base.mode && !Object.hasOwn(own, 'lookbackRequests'))
    cache.lookbackRequests = lookbackFor(own.mode);
  return cache;
}

// A model entry's cache policy: its own `cache` fields over the profile's.
export const modelCache = (config, model) => (model?.cache ? mergedCache(config.cache, model.cache) : config.cache);

// The 0.8 gateway layout: these keys only existed there.
export const isGatewayLayout = (file) =>
  Object.hasOwn(file, 'gateway') ||
  Object.hasOwn(file, 'log') ||
  Object.values(file.models ?? {}).some(
    (model) => model && (Object.hasOwn(model, 'features') || Object.hasOwn(model, 'maxOutput')),
  );

// The raw file, before the merge: only known keys, and every section an object. Messages name the path, never the
// value. An open map (model aliases, cache TTL labels) takes any key but the forbidden ones.
function checkShape(file) {
  if (file && typeof file === 'object' && isGatewayLayout(file))
    throw new Error(`router.json uses gateway settings; ${MIGRATION_HINT}`);
  if (file && typeof file === 'object' && Object.hasOwn(file, 'jev'))
    throw new Error(`router.json uses the 1.1 jev section; ${MIGRATION_HINT}`);
  checkObject(file, 'router.json', Object.keys(DEFAULTS));
  const { routes, activities, models, cache, policy, modes, classifiers, context, subagents, fallbacks, accounts } =
    file;
  if (routes !== undefined) {
    checkObject(routes, 'routes', TIERS);
    for (const [tier, route] of Object.entries(routes)) {
      checkObject(route, `routes.${tier}`, ROUTE_KEYS);
      refusePresetTop(route, `routes.${tier}`);
    }
  }
  if (activities !== undefined) {
    checkObject(activities, 'activities', ACTIVITIES);
    for (const [activity, tiers] of Object.entries(activities)) {
      checkObject(tiers, `activities.${activity}`, TIERS);
      for (const [tier, route] of Object.entries(tiers)) {
        checkObject(route, `activities.${activity}.${tier}`, ROUTE_KEYS);
        refusePresetTop(route, `activities.${activity}.${tier}`);
      }
    }
  }
  if (models !== undefined) {
    checkObject(models, 'models');
    for (const [alias, model] of Object.entries(models)) {
      checkObject(model, `models.${alias}`, MODEL_KEYS);
      if (model.capability !== undefined)
        checkObject(model.capability, `models.${alias}.capability`, [...EFFORTS, 'default']);
      // null removes a built-in surcharge.
      if (model.longContext != null)
        checkObject(model.longContext, `models.${alias}.longContext`, ['above', 'multiplier']);
      if (model.offPeak != null)
        checkObject(model.offPeak, `models.${alias}.offPeak`, ['multiplier', 'peakDays', 'peakHoursUtc']);
      checkCacheShape(model.cache, `models.${alias}.cache`);
    }
  }
  checkCacheShape(cache, 'cache');
  if (file.autoTuning !== undefined) checkObject(file.autoTuning, 'autoTuning', Object.keys(DEFAULTS.autoTuning));
  if (policy !== undefined) checkObject(policy, 'policy', Object.keys(DEFAULTS.policy));
  if (modes !== undefined) {
    checkObject(modes, 'modes', PATCHED_MODES);
    for (const [mode, entry] of Object.entries(modes)) {
      checkObject(entry, `modes.${mode}`, ['policy']);
      if (entry.policy !== undefined) checkObject(entry.policy, `modes.${mode}.policy`, Object.keys(DEFAULTS.policy));
    }
  }
  if (classifiers !== undefined) {
    checkObject(classifiers, 'classifiers');
    for (const [id, entry] of Object.entries(classifiers)) checkObject(entry, `classifiers.${id}`, CLASSIFIER_KEYS);
  }
  if (context !== undefined) checkObject(context, 'context', Object.keys(DEFAULTS.context));
  if (file.consultant !== undefined) {
    checkObject(file.consultant, 'consultant', Object.keys(DEFAULTS.consultant));
    const { switchWhen } = file.consultant;
    if (switchWhen !== undefined && typeof switchWhen !== 'string')
      checkObject(switchWhen, 'consultant.switchWhen', ['count', 'minutes']);
  }
  if (subagents !== undefined) {
    checkObject(subagents, 'subagents', Object.keys(DEFAULTS.subagents));
    if (subagents.types !== undefined) checkObject(subagents.types, 'subagents.types');
  }
  if (file.setups !== undefined) {
    checkObject(file.setups, 'setups');
    for (const [name, patch] of Object.entries(file.setups)) {
      if (!isSetupName(name)) throw new Error(`setups.${name} is not a setup name: ${SETUP_NAME_RULE}`);
      checkObject(patch, `setups.${name}`);
    }
  }
  if (fallbacks !== undefined) checkObject(fallbacks, 'fallbacks');
  if (accounts !== undefined) {
    checkObject(accounts, 'accounts');
    for (const [name, account] of Object.entries(accounts)) {
      checkObject(account, `accounts.${name}`, ['reset']);
      if (account.reset !== undefined) checkObject(account.reset, `accounts.${name}.reset`, RESET_KEYS);
    }
  }
}

function checkCacheShape(cache, at) {
  if (cache === undefined) return;
  checkObject(cache, at, Object.keys(DEFAULTS.cache));
  for (const map of ['writeMultiplier', 'ttlMs']) if (cache[map] !== undefined) checkObject(cache[map], `${at}.${map}`);
}

// `allowed` null: an open map.
/** @param {string[] | null} [allowed] */
function checkObject(value, path, allowed = null) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${path} must be an object`);
  for (const key of Object.keys(value)) {
    const at = path === 'router.json' ? key : `${path}.${key}`;
    if (FORBIDDEN_KEYS.has(key)) throw new Error(`${at} is not allowed`);
    if (allowed && !allowed.includes(key)) throw new Error(`${at} is not a known key`);
  }
}

const isNumber = (value, min, { above = false, integer = false } = {}) =>
  Number.isFinite(value) && (above ? value > min : value >= min) && (!integer || Number.isInteger(value));
const isCapabilityLevel = (value) => isNumber(value, 0) && value <= 3 && Number.isInteger(value * 2);
// A capability value is a number, or an activity map that names a level per activity. `default` covers the activity
// column a model does not declare, and every activity, when a route has no activity.
const CAPABILITY_ACTIVITIES = [...ACTIVITIES, 'default'];

const effortError = (at) => new Error(`${at}.effort must be one of ${EFFORTS.join(', ')} or null`);
const isRouteEffort = (effort) => effort == null || effort === PRESET_TOP || EFFORTS.includes(effort);

// A merged config and the pane's stored overrides may hold a preset's top effort; a file a person writes may not.
export function refusePresetTop(route, at) {
  if (route?.effort === PRESET_TOP) throw effortError(at);
}

function validateActivityCells(config) {
  for (const [activity, tiers] of Object.entries(config.activities)) {
    for (const [tier, cell] of Object.entries(tiers)) {
      if (cell === null) continue; // Project-only explicit use-tier cell; profile shape validation refuses null.
      const { model, effort } = cell;
      const at = `activities.${activity}.${tier}`;
      if (model !== undefined && !(typeof model === 'string' && Object.hasOwn(config.models, model)))
        throw new Error(`${at}.model is not in models`);
      if (!isRouteEffort(effort)) throw effortError(at);
    }
  }
}

export function validateConfig(config) {
  if (config.autoPolicy !== 'classic' && !EFFORT_POLICIES.includes(config.autoPolicy))
    throw new Error('autoPolicy must be classic, effort-first, goal-first, session or episode');
  if (!ROUTING_ENGINES.includes(config.routingEngine))
    throw new Error(`routingEngine must be one of ${ROUTING_ENGINES.join(', ')}`);
  for (const tier of TIERS) {
    const route = config.routes[tier];
    if (!route || typeof route.model !== 'string') throw new Error(`routes.${tier}.model is required`);
    if (!Object.hasOwn(config.models, route.model)) throw new Error(`routes.${tier}.model is not in models`);
    // null keeps the session effort; it is how a file overrides a default route that names one.
    if (!isRouteEffort(route.effort)) throw effortError(`routes.${tier}`);
  }
  if (!ACTIVITY_MODES.includes(config.activityRouting))
    throw new Error(`activityRouting must be one of ${ACTIVITY_MODES.join(', ')}`);
  validateActivityCells(config);
  for (const [alias, model] of Object.entries(config.models))
    validateModel(`models.${alias}`, model, accountOf(config, alias));
  if (config.provider !== 'anthropic') {
    for (const tier of TIERS)
      for (const activity of [null, ...ACTIVITIES]) {
        const route = resolveRoute(config, tier, activity);
        const model = routeSpec(config, route);
        if (route.effort && !model.efforts.includes(route.effort)) {
          const at =
            activity && config.activities[activity]?.[tier] ? `activities.${activity}.${tier}` : `routes.${tier}`;
          throw new Error(`${at}.effort is not supported by its model`);
        }
      }
  }
  if (!TIERS.includes(config.baselineTier)) throw new Error(`baselineTier must be one of ${TIERS.join(', ')}`);
  for (const [key, choices] of Object.entries(AUTO_TUNING_CHOICES))
    if (!choices.includes(config.autoTuning[key]))
      throw new Error(`autoTuning.${key} must be one of ${choices.join(', ')}`);
  validatePolicy(config.policy, 'policy');
  validateConsultant(config);
  if (!ROUTING_MODES.includes(config.mode)) throw new Error(`mode must be one of ${ROUTING_MODES.join(', ')}`);
  // A patch is checked as the policy it makes; the base passed already, so an error is the patch's field.
  for (const mode of PATCHED_MODES)
    validatePolicy({ ...config.policy, ...config.modes[mode]?.policy }, `modes.${mode}.policy`);
  const { context } = config;
  validateCache('cache', config.cache);
  for (const [alias, model] of Object.entries(config.models))
    if (model.cache) validateCache(`models.${alias}.cache`, modelCache(config, model));
  for (const [id, entry] of Object.entries(config.classifiers)) validateClassifier(`classifiers.${id}`, entry);
  if (typeof config.classifier !== 'string' || !Object.hasOwn(config.classifiers, config.classifier))
    throw new Error('classifier is not in classifiers');
  if (!SUBAGENT_MODES.includes(config.subagentRouting))
    throw new Error(`subagentRouting must be one of ${SUBAGENT_MODES.join(', ')}`);
  if (!['on', 'off'].includes(config.keepWarm)) throw new Error('keepWarm must be one of on, off');
  validateSelfRouted(config);
  const { subagents } = config;
  for (const [type, route] of Object.entries(subagents.types)) {
    if (route !== null && route !== CLASSIFY && !(typeof route === 'string' && Object.hasOwn(config.models, route)))
      throw new Error(`subagents.types.${type} must be a models key, ${CLASSIFY} or null`);
  }
  for (const field of ['light', 'standard', 'heavy']) {
    if (
      !(
        typeof subagents[field] === 'string' &&
        (config.subagentRouting === 'off' || Object.hasOwn(config.models, subagents[field]))
      )
    )
      throw new Error(`subagents.${field} is not in models`);
  }
  if (!(isNumber(subagents.heavyMass, 0) && subagents.heavyMass <= 1))
    throw new Error('subagents.heavyMass must be between 0 and 1');
  for (const field of ['recentTurns', 'maxTextChars']) {
    if (!isNumber(context[field], 1, { integer: true })) throw new Error(`context.${field} must be a positive integer`);
  }
  for (const field of ['redactSecrets', 'sendNamedFile'])
    if (typeof context[field] !== 'boolean') throw new Error(`context.${field} must be a boolean`);
  validateFallbacks(config);
  for (const [name, account] of Object.entries(config.accounts)) validateReset(`accounts.${name}.reset`, account.reset);
}

function validateConsultant({ consultant, models }) {
  const { enabled, when, model, effort, switchWhen, timeoutSeconds } = consultant;
  if (typeof enabled !== 'boolean') throw new Error('consultant.enabled must be a boolean');
  if (
    !Array.isArray(when) ||
    when.length === 0 ||
    new Set(when).size !== when.length ||
    !when.every((trigger) => CONSULT_TRIGGERS.includes(trigger))
  )
    throw new Error('consultant.when must select hard, failure or both');
  if (model !== null && !(typeof model === 'string' && Object.hasOwn(models, model)))
    throw new Error('consultant.model must be a models key or null');
  if (effort !== null && !EFFORTS.includes(effort))
    throw new Error('consultant.effort must be an effort level or null');
  if (typeof switchWhen === 'string') {
    if (switchWhen !== 'cost' && switchWhen !== 'never')
      throw new Error('consultant.switchWhen must be cost, never or a count and minutes');
  } else {
    if (!Number.isSafeInteger(switchWhen?.count) || switchWhen.count < 1)
      throw new Error('consultant.switchWhen.count must be a positive integer');
    if (!isNumber(switchWhen.minutes, 0, { above: true }) || !Number.isFinite(switchWhen.minutes * 60_000))
      throw new Error('consultant.switchWhen.minutes must be positive');
  }
  if (
    !isNumber(timeoutSeconds, 0, { above: true }) ||
    !Number.isSafeInteger(timeoutSeconds * 1000) ||
    timeoutSeconds * 1000 > 2 ** 31 - 1
  )
    throw new Error('consultant.timeoutSeconds must be positive and fit a timer in milliseconds');
}

function validateCache(at, cache) {
  if (!['explicit', 'automatic', 'disabled'].includes(cache.mode))
    throw new Error(`${at}.mode must be explicit, automatic or disabled`);
  if (!['auto', 'shared', 'separate', 'unknown'].includes(cache.effortScope))
    throw new Error(`${at}.effortScope must be auto, shared, separate or unknown`);
  if (
    cache.mode === 'explicit' &&
    ['5m', '1h'].some((ttl) => !Object.hasOwn(cache.writeMultiplier, ttl) || !Object.hasOwn(cache.ttlMs, ttl))
  )
    throw new Error(`explicit cache requires 5m and 1h prices and lifetimes in ${at}`);
  for (const map of ['writeMultiplier', 'ttlMs']) {
    for (const [ttl, value] of Object.entries(cache[map]))
      if (!isNumber(value, 0, { above: true })) throw new Error(`${at}.${map}.${ttl} must be positive`);
  }
  if (!isNumber(cache.warmMarginMs, 0)) throw new Error(`${at}.warmMarginMs must be a non-negative number`);
  if (cache.lookbackRequests !== undefined && cache.lookbackRequests !== null && !isNumber(cache.lookbackRequests, 0))
    throw new Error(`${at}.lookbackRequests must be a non-negative number or null`);
  if (cache.lifetimeMs !== undefined && !isNumber(cache.lifetimeMs, 0, { above: true }))
    throw new Error(`${at}.lifetimeMs must be positive`);
}

function validateFallbacks(config) {
  for (const [source, chain] of Object.entries(config.fallbacks)) {
    const at = `fallbacks.${source}`;
    if (!Object.hasOwn(config.models, source)) throw new Error(`${at} is not in models`);
    if (!Array.isArray(chain)) throw new Error(`${at} must be a list`);
    const listed = new Set();
    chain.forEach((entry, i) => {
      const [alias, effort, ...extra] = typeof entry === 'string' ? entry.split('@') : [];
      if (!alias || extra.length) throw new Error(`${at}[${i}] must be a models key or models key@effort`);
      if (!Object.hasOwn(config.models, alias)) throw new Error(`${at}[${i}] is not in models`);
      if (alias === source) throw new Error(`${at}[${i}] is the model it stands in for`);
      if (listed.has(alias)) throw new Error(`${at}[${i}] is listed twice`);
      listed.add(alias);
      if (effort !== undefined && !config.models[alias].efforts.includes(effort))
        throw new Error(`${at}[${i}] effort is not supported by its model`);
    });
    if ([source, ...listed].some((alias) => config.models[alias].requiresOwnHistory))
      throw new Error(`${at} mixes a model that requires its own history with another model`);
  }
}

function isTimeZone(value) {
  if (typeof value !== 'string' || !value) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function validateReset(at, reset) {
  if (reset === undefined) return;
  if (!isNumber(reset.monthly, 1, { integer: true }) || reset.monthly > 28)
    throw new Error(`${at}.monthly must be a day from 1 to 28`);
  if (!isTimeZone(reset.tz)) throw new Error(`${at}.tz must be an IANA time zone`);
}

function validatePolicy(p, at) {
  for (const field of ['upgradeBase', 'jumpConfidence', 'downgradeMass', 'continuationMass', 'activityMass']) {
    if (!(isNumber(p[field], 0) && p[field] <= 1)) throw new Error(`${at}.${field} must be between 0 and 1`);
  }
  for (const field of ['upgradeVotes', 'downgradeVotes', 'downgradeHorizonTurns', 'escalationHoldTurns']) {
    if (!isNumber(p[field], 1, { integer: true })) throw new Error(`${at}.${field} must be a positive integer`);
  }
  for (const field of ['reviewEveryRequests', 'minDwellRequests']) {
    if (!isNumber(p[field], 0, { integer: true })) throw new Error(`${at}.${field} must be a non-negative integer`);
  }
  // The pivot divides: tax / (tax + pivot). Zero makes a free switch NaN and silently stops that switch.
  for (const side of ['upgrade', 'downgrade']) {
    if (!isNumber(p[`${side}Slope`], 0)) throw new Error(`${at}.${side}Slope must be a non-negative number`);
    if (!isNumber(p[`${side}PivotUsd`], 0, { above: true })) throw new Error(`${at}.${side}PivotUsd must be positive`);
  }
  if (!isNumber(p.cashCapUsd, 0)) throw new Error(`${at}.cashCapUsd must be a non-negative number`);
  if (!RETURN_RULES.includes(p.returnRule))
    throw new Error(`${at}.returnRule must be one of ${RETURN_RULES.join(', ')}`);
}

function validateAutoUse(at, model) {
  if (model.autoUse !== undefined) {
    checkObject(model.autoUse, `${at}.autoUse`, ROUTING_MODES);
    for (const rule of Object.values(model.autoUse))
      if (rule !== 'never' && rule !== 'recovery') throw new Error(`${at}.autoUse entries must be never or recovery`);
  }
}

function validateModel(at, model, account) {
  validateAutoUse(at, model);
  if (model.strength !== undefined && !isNumber(model.strength, 0))
    throw new Error(`${at}.strength must be a non-negative number`);
  if (model.imageInput !== undefined && typeof model.imageInput !== 'boolean')
    throw new Error(`${at}.imageInput must be a boolean`);
  for (const field of ['input', 'cacheRead', 'contextWindow']) {
    if (!Number.isFinite(model[field]) || model[field] < 0)
      throw new Error(`${at}.${field} must be a non-negative number`);
  }
  if (model.output !== undefined && !(Number.isFinite(model.output) && model.output >= 0))
    throw new Error(`${at}.output must be a non-negative number`);
  if (model.longContext != null) {
    const { above, multiplier } = model.longContext;
    if (!isNumber(above, 0, { above: true, integer: true }))
      throw new Error(`${at}.longContext.above must be a positive integer`);
    if (!isNumber(multiplier, 0, { above: true })) throw new Error(`${at}.longContext.multiplier must be positive`);
  }
  if (model.offPeak != null) {
    const { multiplier, peakDays, peakHoursUtc } = model.offPeak;
    if (!isNumber(multiplier, 0, { above: true })) throw new Error(`${at}.offPeak.multiplier must be positive`);
    if (!Array.isArray(peakDays) || peakDays.some((d) => !isNumber(d, 0, { integer: true }) || d > 6))
      throw new Error(`${at}.offPeak.peakDays must list UTC weekdays 0-6`);
    const hour = (h) => isNumber(h, 0, { integer: true }) && h <= 24;
    if (
      !Array.isArray(peakHoursUtc) ||
      peakHoursUtc.some((r) => !Array.isArray(r) || r.length !== 2 || !hour(r[0]) || !hour(r[1]) || r[0] >= r[1])
    )
      throw new Error(`${at}.offPeak.peakHoursUtc must list [from, to) UTC hour ranges`);
  }
  if (typeof model.id !== 'string' || !model.id) throw new Error(`${at}.id is required`);
  if (!['plan', 'credits'].includes(model.billing)) throw new Error(`${at}.billing must be plan or credits`);
  if (model.account !== undefined && !(typeof model.account === 'string' && ACCOUNT_NAME.test(model.account)))
    throw new Error(`${at}.account must be a name of letters, digits, dots, dashes and underscores`);
  // A credits model on the plan account would hold out every plan model with its own quota, and take the plan's.
  if (model.billing !== 'plan' && account === PLAN_ACCOUNT)
    throw new Error(
      `${at}.account must not be ${PLAN_ACCOUNT} for a credits model: ${PLAN_ACCOUNT} is the Claude plan's account`,
    );
  if (model.requiresOwnHistory !== undefined && typeof model.requiresOwnHistory !== 'boolean')
    throw new Error(`${at}.requiresOwnHistory must be a boolean`);
  if (!Array.isArray(model.efforts) || model.efforts.some((e) => !EFFORTS.includes(e)))
    throw new Error(`${at}.efforts must list valid effort levels`);
  if (model.capability !== undefined) {
    checkObject(model.capability, `${at}.capability`, [...EFFORTS, 'default']);
    for (const [effort, value] of Object.entries(model.capability)) {
      if (!(model.efforts.length ? model.efforts.includes(effort) : effort === 'default'))
        throw new Error(`${at}.capability.${effort} is not supported by its model`);
      if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        for (const [activity, level] of Object.entries(value)) {
          if (!CAPABILITY_ACTIVITIES.includes(activity))
            throw new Error(`${at}.capability.${effort}.${activity} is not an activity`);
          if (!isCapabilityLevel(level))
            throw new Error(`${at}.capability.${effort}.${activity} must be a half-step from 0 to 3`);
        }
      } else if (!isCapabilityLevel(value))
        throw new Error(`${at}.capability.${effort} must be a half-step from 0 to 3 or an activity map`);
    }
  }
}

function validateClassifier(at, entry) {
  for (const field of ['label', 'endpoint', 'model']) {
    if (typeof entry[field] !== 'string' || !entry[field]) throw new Error(`${at}.${field} is required`);
  }
  if (!CLASSIFIER_APIS.includes(entry.api)) throw new Error(`${at}.api must be one of ${CLASSIFIER_APIS.join(', ')}`);
  // The bearer key travels with the request: plain http only to this machine, as the test stubs use.
  if (!/^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/)/.test(entry.endpoint))
    throw new Error(`${at}.endpoint must be an https URL, or http on localhost`);
  // Only `{name}` placeholders: a stray brace would reach the network as part of the URL.
  if (/[{}]/.test(entry.endpoint.replace(/\{[a-z][a-z0-9_]*\}/g, '')))
    throw new Error(`${at}.endpoint placeholders must look like {lower_snake_case}`);
  if (endpointSettings(entry.endpoint).some((name) => !OPTION_NAMES.includes(name)))
    throw new Error(`${at}.endpoint placeholders must be one of ${OPTION_NAMES.join(', ')}`);
  if (entry.keyOption !== null && !OPTION_NAMES.includes(entry.keyOption))
    throw new Error(`${at}.keyOption must be null or one of ${OPTION_NAMES.join(', ')}`);
  if (!isNumber(entry.timeoutMs, 0, { above: true })) throw new Error(`${at}.timeoutMs must be positive`);
}
