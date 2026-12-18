// Apply the private local evidence overlay to a loaded config. Pure: the caller reads the overlay file.
//
// Precedence is user config > overlay > preset seeds. A model whose alias the user file declares a capability map for
// keeps that map in full; every other model takes the overlay cells its configured efforts support, keeping a preset
// seed where the overlay is silent. Output scales are cost data, not capability policy: every matched model takes them.
import { BUNDLED_CODEX_IDS, CODEX_EVIDENCE_IDS } from './codex-evidence.mjs';
import { ACTIVITIES } from './config.mjs';
import { EVIDENCE } from './evidence.mjs';
import { canonicalModel } from './providers.mjs';

const ACTIVITY_KEYS = [...ACTIVITIES, 'default'];
const ASSIGNMENT = /EVIDENCE_LOCAL\s*=\s*\{/;
const FAST_SUFFIX = '-fast';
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

// For providers with attested fast variants, quality evidence carries over from the base ID; prices stay the config's.
// Do not assume arbitrary Codex gateway variants share weights. An exact entry wins, and no other suffix is read this way.
/**
 * @param {Record<string, unknown>} entries
 * @param {unknown} id
 * @returns {Record<string, unknown> | null}
 */
function matchEntry(entries, id, sessionPolicy = false) {
  if (typeof id !== 'string') return null;
  const canonical = canonicalModel(id);
  if (sessionPolicy && canonical === 'deepseek-flash') return null;
  const exact = exactEntry(entries, canonical);
  if (exact || !canonical.endsWith(FAST_SUFFIX)) return exact;
  const base = canonical.slice(0, -FAST_SUFFIX.length);
  if (CODEX_EVIDENCE_IDS.includes(base.replace(/^openai\//, ''))) return null;
  return exactEntry(entries, base);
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
    const entry = record(spec) ? matchEntry(entries, spec.id, config.autoPolicy === 'session') : null;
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
      ...(outputScale ? { outputScale } : {}),
    };
    changed = true;
  }
  return changed ? /** @type {T} */ ({ ...config, models: next }) : { ...config };
}

/** Keep the original non-session Codex-only behavior unchanged. */
function applyLegacyCodexEvidence(config, userFile) {
  const models = record(config?.models) ? config.models : null;
  if (!models) return { ...config };
  const bundled = Object.fromEntries(Object.entries(EVIDENCE).filter(([key]) => BUNDLED_CODEX_IDS.includes(key)));
  const next = { ...models };
  let changed = false;
  for (const [alias, spec] of Object.entries(models)) {
    if (!record(spec) || declaredCapability(userFile, alias)) continue;
    if (record(spec.capability) && Object.keys(spec.capability).length) continue;
    const entry = typeof spec.id === 'string' ? exactEntry(bundled, canonicalModel(spec.id)) : null;
    const efforts = Array.isArray(spec.efforts) && spec.efforts.length ? spec.efforts : ['default'];
    const capability = entry && entryCapability(entry.capability, efforts);
    if (!capability) continue;
    next[alias] = { ...spec, capability };
    changed = true;
  }
  return changed ? { ...config, models: next } : { ...config };
}

/**
 * Seed models without a declared or preset capability from public evidence. Local overlay cells can override these.
 * @template {object} T
 * @param {T & { autoPolicy?: string, models?: Record<string, Record<string, unknown>> }} config
 * @param {{ models?: Record<string, Record<string, unknown>> } | null} [userFile]
 * @returns {T}
 */

export function applyBundledEvidence(config, userFile = null) {
  if (config?.autoPolicy !== 'session') return applyLegacyCodexEvidence(config, userFile);
  const models = record(config?.models) ? config.models : null;
  if (!models) return { ...config };
  const bundled = Object.fromEntries(
    Object.entries(EVIDENCE).filter(
      ([, entry]) => record(entry.capability) && Object.keys(entry.capability).length > 0,
    ),
  );
  const next = { ...models };
  let changed = false;
  for (const [alias, spec] of Object.entries(models)) {
    if (!record(spec) || declaredCapability(userFile, alias) || canonicalModel(spec.id) === 'deepseek-flash') continue;
    const entry = typeof spec.id === 'string' ? exactEntry(bundled, canonicalModel(spec.id)) : null;
    const efforts = /** @type {string[]} */ (
      Array.isArray(spec.efforts) && spec.efforts.length ? spec.efforts : ['default']
    );
    const patch = entryCapability(entry?.capability, efforts);
    if (!patch) continue;
    const prior = record(spec.capability) ? spec.capability : {};
    const missing = Object.fromEntries(Object.entries(patch).filter(([effort]) => !Object.hasOwn(prior, effort)));
    if (!Object.keys(missing).length) continue;
    next[alias] = { ...spec, capability: { ...prior, ...missing } };
    changed = true;
  }
  return changed ? /** @type {T} */ ({ ...config, models: next }) : { ...config };
}
