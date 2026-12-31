// Apply the private local evidence overlay to a loaded config. Pure: the caller reads the overlay file.
//
// Precedence is user config > overlay > preset seeds. A model whose alias the user file declares a capability map for
// keeps that map in full; every other model takes the overlay cells its configured efforts support, keeping a preset
// seed where the overlay is silent. Output scales are cost data, not capability policy: every matched model takes them.
import { BUNDLED_CODEX_IDS, CODEX_EVIDENCE_IDS } from './codex-evidence.mjs';
import { ACTIVITIES, defaultsFor, resolveRoute, SESSION_POLICIES, TIERS } from './config.mjs';
import { EVIDENCE } from './evidence.mjs';
import { canonicalModel } from './providers.mjs';
import { ratingId } from './session-identity.mjs';

const ACTIVITY_KEYS = [...ACTIVITIES, 'default'];
const ASSIGNMENT = /EVIDENCE_LOCAL\s*=\s*\{/;
const FAST_SUFFIX = '-fast';
// DeepSeek serves each new build under this one name, so no rating stored for it is known to be the current build's.
// An overlay written by an earlier import or probe run can still list it.
export const MOVING_ID = 'deepseek-flash';
const halfStep = (value) => Number.isFinite(value) && value >= 0 && value <= 3 && Number.isInteger(value * 2);
/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function record(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// The overlay's per-effort values are activity maps. Keep only known, valid cells so a malformed row cannot fail a turn.
/**
 * @param {unknown} capability
 * @param {string[]} efforts
 * @returns {Record<string, number | Record<string, number>> | null}
 */
function entryCapability(capability, efforts) {
  if (!record(capability)) return null;
  /** @type {Record<string, number | Record<string, number>>} */
  const out = {};
  for (const effort of efforts) {
    if (!Object.hasOwn(capability, effort)) continue;
    const value = capability[effort];
    if (halfStep(value)) {
      out[effort] = /** @type {number} */ (value);
      continue;
    }
    if (!record(value)) continue;
    /** @type {Record<string, number>} */
    const activities = {};
    for (const activity of ACTIVITY_KEYS)
      if (halfStep(value[activity])) activities[activity] = /** @type {number} */ (value[activity]);
    if (Object.keys(activities).length) out[effort] = activities;
  }
  return Object.keys(out).length ? out : null;
}

/** @returns {value is number} */
const positive = (/** @type {unknown} */ value) => typeof value === 'number' && Number.isFinite(value) && value > 0;

// A relative output volume per effort: the published cost per task over the model's own published output price, which
// divides the price out so volumes compare across models. Only ratios between two scales mean anything.
/**
 * @param {unknown} scores
 * @param {string[]} efforts
 * @returns {Record<string, number> | null}
 */
function entryOutputScale(scores, efforts) {
  if (!record(scores)) return null;
  /** @type {Record<string, number>} */
  const out = {};
  for (const effort of efforts) {
    const row = Object.hasOwn(scores, effort) ? scores[effort] : null;
    if (!record(row) || !record(row.pricing)) continue;
    const cost = row.costPerTaskUsd;
    const price = row.pricing.output;
    if (positive(cost) && positive(price) && positive(cost / price)) out[effort] = cost / price;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * The entry whose canonical key is `id`, else the one that lists it as an alias.
 * @template T
 * @param {Record<string, T>} entries
 * @param {string} id a canonical model id
 * @returns {(T & Record<string, unknown>) | null}
 */
export function exactEntry(entries, id) {
  for (const [key, entry] of Object.entries(entries)) {
    if (record(entry) && canonicalModel(key) === id) return entry;
  }
  for (const entry of Object.values(entries)) {
    if (!record(entry) || !Array.isArray(entry.aliases)) continue;
    if (entry.aliases.some((alias) => canonicalModel(alias) === id)) return entry;
  }
  return null;
}

// Legacy policies read a Synthetic `hf:` spelling as the bare ID. Only the prefix goes; the rest must match exactly.
function legacyId(id) {
  const canonical = canonicalModel(id);
  return canonical.startsWith('hf:') ? canonical.slice(3) : canonical;
}

// For providers with attested fast variants, quality evidence carries over from the base ID; prices stay the config's.
// Do not assume arbitrary Codex gateway variants share weights. An exact entry wins, and no other suffix is read this way.
/**
 * @param {Record<string, unknown>} entries
 * @param {unknown} id
 * @returns {Record<string, unknown> | null}
 */
function matchEntry(entries, id, sessionPolicy = false) {
  if (typeof id !== 'string') return null;
  const canonical = sessionPolicy ? ratingId(id) : legacyId(id);
  if (canonical === MOVING_ID) return null;
  const exact = exactEntry(entries, canonicalModel(id)) ?? exactEntry(entries, canonical);
  if (exact || !canonical.endsWith(FAST_SUFFIX)) return exact;
  const base = canonical.slice(0, -FAST_SUFFIX.length);
  if (base === MOVING_ID) return null;
  if (CODEX_EVIDENCE_IDS.includes(base.replace(/^openai\//, ''))) return null;
  if (sessionPolicy) return exactEntry(entries, base);
  // A legacy base is matched as written first, so a base alias spelled with `hf:` still rates its -fast variant.
  return exactEntry(entries, canonicalModel(id).slice(0, -FAST_SUFFIX.length)) ?? exactEntry(entries, base);
}

/**
 * @param {{ models?: Record<string, Record<string, unknown>> } | null} userFile
 * @param {string} alias
 */
function declaredCapability(userFile, alias) {
  const models = record(userFile?.models) ? userFile.models : null;
  const patch = models && Object.hasOwn(models, alias) ? models[alias] : null;
  return record(patch) && Object.hasOwn(patch, 'capability');
}

/**
 * Read the generated `export const EVIDENCE_LOCAL = {...};` text without importing it: the hooks runtime refuses a
 * dynamic import, and a static one would fail every session while the optional file is absent.
 * @param {unknown} text
 * @returns {unknown} The exported value, or null when the text does not hold one.
 */
export function parseEvidenceOverlay(text) {
  if (typeof text !== 'string') return null;
  const assignment = ASSIGNMENT.exec(text);
  if (!assignment) return null;
  const start = assignment.index + assignment[0].length - 1;
  const end = text.lastIndexOf('}');
  if (end < start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

// A higher-priority default (or scalar) covers every activity, so lower-priority ratings cannot outrank it.
/**
 * @param {Record<string, unknown>} existing
 * @param {Record<string, number | Record<string, number>>} patch
 */
function mergeCapability(existing, patch) {
  const merged = { ...existing };
  for (const [effort, value] of Object.entries(patch)) {
    const prior = merged[effort];
    if (typeof value === 'number' || Object.hasOwn(value, 'default')) merged[effort] = value;
    else if (record(prior)) merged[effort] = { ...prior, ...value };
    else if (typeof prior === 'number') merged[effort] = { default: prior, ...value };
    else merged[effort] = value;
  }
  return merged;
}

/**
 * @template {object} T
 * @param {T & { autoPolicy?: string, models?: Record<string, Record<string, unknown>> }} config A loaded config.
 * @param {unknown} overlay The `EVIDENCE_LOCAL` value, or null when no overlay exists.
 * @param {{ models?: Record<string, Record<string, unknown>> } | null | undefined} [userFile] The parsed router.json, for
 *   user-declared capabilities.
 * @returns {T} A new config; the input is never mutated. A bad overlay is ignored.
 */
export function applyEvidenceOverlay(config, overlay, userFile = null) {
  const entries = record(overlay) && record(overlay.entries) ? overlay.entries : null;
  const models = record(config?.models) ? config.models : null;
  if (!entries || !models) return { ...config };
  let changed = false;
  /** @type {Record<string, Record<string, unknown>>} */
  const next = {};
  for (const [alias, spec] of Object.entries(models)) {
    const entry = record(spec)
      ? matchEntry(entries, spec.id, SESSION_POLICIES.includes(config.autoPolicy ?? ''))
      : null;
    if (!entry) {
      next[alias] = spec;
      continue;
    }
    const efforts = /** @type {string[]} */ (
      Array.isArray(spec.efforts) && spec.efforts.length ? spec.efforts : ['default']
    );
    const capability = declaredCapability(userFile, alias) ? null : entryCapability(entry.capability, efforts);
    const outputScale = entryOutputScale(entry.scores, efforts);
    if (!capability && !outputScale) {
      next[alias] = spec;
      continue;
    }
    const existing = record(spec.capability) ? spec.capability : {};
    next[alias] = {
      ...spec,
      ...(capability ? { capability: mergeCapability(existing, capability) } : {}),
      ...(capability && Array.isArray(spec.provisional)
        ? {
            provisional: spec.provisional.filter(
              (k) =>
                !Object.hasOwn(capability, k) || (record(capability[k]) && !Object.hasOwn(capability[k], 'default')),
            ),
          }
        : {}),
      ...(outputScale ? { outputScale } : {}),
    };
    changed = true;
  }
  return changed ? /** @type {T} */ ({ ...config, models: next }) : { ...config };
}

const sameRatings = (a, b) =>
  record(a) &&
  record(b) &&
  Object.keys(a).length === Object.keys(b).length &&
  Object.keys(a).every((key) => a[key] === b[key]);

// Ratings the built-in models had in earlier releases, by model id: a profile can still hold a copy of them.
const FORMER_RATINGS = { 'claude-opus-5-6': [{ medium: 2, xhigh: 3 }] };

/**
 * The models whose profile `capability` repeats a built-in value, current or former, inside an entry copied from the defaults, one that
 * also carries their `id` or `contextWindow`, and so blocks ratings that would otherwise apply. The declaration still wins: `{}` is a documented way to turn
 * ratings off, so this only names the keys for a warning.
 * @param {{ provider?: string, autoPolicy?: string, models: Record<string, Record<string, unknown>> }} config loaded, unrated
 * @param {{ models?: Record<string, Record<string, unknown>> } | null} userFile
 * @param {unknown} overlay
 * @returns {string[]} the aliases
 */
export function copiedCapabilities(config, userFile, overlay) {
  const builtIn = defaultsFor(config.provider).models;
  return Object.entries(userFile?.models ?? {}).flatMap(([alias, patch]) => {
    const model = config.models[alias];
    const known = Object.hasOwn(builtIn, alias) ? builtIn[alias] : null;
    if (!known || canonicalModel(String(model?.id)) !== canonicalModel(known.id)) return [];
    // A lone `{}` is how a person turns ratings off.
    const copied = ['id', 'contextWindow'].some((key) => patch[key] === known[key]);
    const builtInRatings = [known.capability, ...(FORMER_RATINGS[canonicalModel(known.id)] ?? [])];
    if (!copied || !builtInRatings.some((ratings) => sameRatings(patch.capability, ratings))) return [];
    const { capability: _copied, ...rest } = patch;
    const rated = (loaded, file) =>
      JSON.stringify(
        applyEvidenceOverlay(applyBundledEvidence(loaded, file), overlay, file).models[alias]?.capability ?? {},
      );
    // Without the key the current built-in value applies.
    const without = { ...config.models, [alias]: { ...model, capability: known.capability } };
    return rated(config, userFile) ===
      rated({ ...config, models: without }, { ...userFile, models: { ...userFile?.models, [alias]: rest } })
      ? []
      : [alias];
  });
}

// Session policy priors, not measured scores. Use a provider's own unmodified base routes,
// never user/project routes. A shared pair gets the lowest tier it serves. Never transfer a
// preset's single-provider judgment into a mixed gateway or to a replacement ID.
function sessionSeeds(provider, id) {
  if (!provider || typeof id !== 'string') return {};
  // New opt-in startup hypotheses, not scores from an overlay or a provider.
  if (['claude-sonnet-5-6', 'anthropic/claude-sonnet-5-6'].includes(id)) return { low: 1, medium: 1.5 };
  // The historical Stage 3 mixed and GPT catalogs assigned these exact slots to tiers.
  // These are operational starting points, not inferred ratings for other efforts.
  const bare = id.replace(/^openai\//, '');
  if (bare === 'gpt-6.1-terra') return { low: 0, medium: 1, xhigh: 2 };
  if (bare === 'gpt-6.2-sol') return { medium: 2 };
  if (bare === 'gpt-6.3-astra') return { high: { debug: 3 }, xhigh: 3 };
  if (bare === 'gpt-6-luna') return { low: 0 };
  if (id === 'claude-haiku-5-5') return { low: 0 };
  if (['deepseek-ai/DeepSeek-V4.1-Flash-1214', 'deepseek-v4.1-flash-1214'].includes(id))
    return { low: 0, high: 1, max: 2 };
  if (['glm-5.3', 'zai-org/GLM-5.3'].includes(id)) return { high: 3 };
  if (provider !== 'zai' && ['glm-5.3-flash', 'zai-org/GLM-5.3-Flash'].includes(id))
    return { low: 0, high: { default: 2, explore: 0 } };
  if (provider !== 'kimi' && ['kimi-k3.1-pro', 'moonshotai/Kimi-K3.1-Pro', 'moonshotai/kimi-k3.1-pro'].includes(id))
    return { low: 0, high: 1 };
  if (provider === 'anthropic') return {};
  const preset = defaultsFor(provider);
  const seeds = {};
  for (const [index, tier] of TIERS.entries()) {
    const route = preset.routes[tier] && resolveRoute(preset, tier);
    if (route && canonicalModel(preset.models[route.model]?.id) === canonicalModel(id))
      seeds[route.effort ?? 'default'] ??= index;
  }
  return seeds;
}

/**
 * @template {object} T
 * @param {T & { autoPolicy?: string, provider?: string, models?: Record<string, Record<string, unknown>> }} config
 * @param {{ models?: Record<string, Record<string, unknown>> } | null} [userFile]
 * @returns {T}
 */
export function applyBundledEvidence(config, userFile = null) {
  const models = record(config?.models) ? config.models : null;
  if (!models) return { ...config };
  const session = SESSION_POLICIES.includes(config.autoPolicy ?? '');
  const bundled = session
    ? EVIDENCE
    : Object.fromEntries(Object.entries(EVIDENCE).filter(([key]) => BUNDLED_CODEX_IDS.includes(key)));
  const next = { ...models };
  let changed = false;
  for (const [alias, spec] of Object.entries(models)) {
    if (!record(spec) || declaredCapability(userFile, alias) || typeof spec.id !== 'string') continue;
    const prior = record(spec.capability) ? spec.capability : {};
    if (!session && Object.keys(prior).length) continue;
    const id = session ? ratingId(spec.id) : legacyId(spec.id);
    // A legacy policy matches the id as written first, then without its `hf:` prefix (legacyId).
    const entry = session
      ? exactEntry(bundled, id)
      : (exactEntry(bundled, canonicalModel(spec.id)) ?? exactEntry(bundled, id));
    const efforts = /** @type {string[]} */ (
      Array.isArray(spec.efforts) && spec.efforts.length ? spec.efforts : ['default']
    );
    const seeds = session ? sessionSeeds(config.provider, id) : {};
    const publicCells = entryCapability(entry?.capability, efforts);
    const patch = { ...entryCapability(seeds, efforts), ...publicCells };
    if (!Object.keys(patch).some((key) => !Object.hasOwn(prior, key))) continue;
    const provisional = Object.keys(patch).filter(
      (k) => !Object.hasOwn(prior, k) && !Object.hasOwn(publicCells ?? {}, k),
    );
    next[alias] = { ...spec, capability: { ...patch, ...prior }, ...(provisional.length ? { provisional } : {}) };
    changed = true;
  }
  return changed ? /** @type {T} */ ({ ...config, models: next }) : { ...config };
}
