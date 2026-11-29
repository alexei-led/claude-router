// Local evidence probe: tasks graded per activity and demand tier, aggregated into the same capability scale as the
// Artificial Analysis overlay. Pure: the runner (scripts/evidence-probe.mjs) executes and writes; this module only
// validates, grades and aggregates.
import { CODEX_EVIDENCE_IDS } from './codex-evidence.mjs';
import { ACTIVITIES, TIERS } from './config.mjs';
import { EVIDENCE } from './evidence.mjs';
import { AA_MODELS } from './evidence-aa.mjs';
import { exactEntry } from './evidence-apply.mjs';
import { canonicalModel } from './providers.mjs';

/** Validate stored probe rows before writing or refreshing evidence. */
export function validateProbeRows(rows) {
  if (!Array.isArray(rows)) throw new Error('Probe rows must be an array');
  for (const [index, row] of rows.entries()) {
    if (
      !row ||
      typeof row.model !== 'string' ||
      !row.model ||
      (row.effort != null && (typeof row.effort !== 'string' || !row.effort)) ||
      !ACTIVITIES.includes(row.activity) ||
      !TIERS.includes(row.tier) ||
      (typeof row.passed !== 'boolean' && row.passed !== null)
    ) {
      throw new Error(`Invalid probe row ${index + 1}`);
    }
  }
  return rows;
}

export const CHECK_KINDS = ['exact', 'json-equal', 'contains', 'regex'];
export const PROBE_VERSION = 1;

/** Validate a probe manifest; throws one message naming the first problem. */
export function validateProbeManifest(manifest) {
  if (manifest?.version !== PROBE_VERSION || !Array.isArray(manifest.tasks) || !manifest.tasks.length)
    throw new Error('probe manifest must have version 1 and a non-empty tasks list');
  const ids = new Set();
  for (const task of manifest.tasks) {
    if (typeof task.id !== 'string' || !/^[a-z0-9-]+$/.test(task.id) || ids.has(task.id))
      throw new Error('task id must be unique and use lowercase letters, digits and dashes');
    ids.add(task.id);
    if (!ACTIVITIES.includes(task.activity)) throw new Error(`${task.id}: unknown activity`);
    if (!TIERS.includes(task.tier)) throw new Error(`${task.id}: tier must be one of ${TIERS.join(', ')}`);
    if (typeof task.prompt !== 'string' || !task.prompt.trim()) throw new Error(`${task.id}: prompt is required`);
    if (!CHECK_KINDS.includes(task.check?.kind)) throw new Error(`${task.id}: unknown check kind`);
    if (!Object.hasOwn(task.check, 'expected')) throw new Error(`${task.id}: check.expected is required`);
    if (!Number.isFinite(task.estimateUsd) || task.estimateUsd <= 0)
      throw new Error(`${task.id}: estimateUsd must be positive`);
  }
  return manifest;
}

const asText = (answer) => (typeof answer === 'string' ? answer.trim() : '');

/** Whether an answer passes the task's check. */
export function gradeAnswer(task, answer) {
  const text = asText(answer);
  const { check } = task;
  if (!text) return false;
  if (check.kind === 'exact') return text === asText(check.expected);
  if (check.kind === 'contains') return text.includes(asText(check.expected));
  if (check.kind === 'regex') {
    try {
      return new RegExp(check.expected).test(text);
    } catch {
      return false;
    }
  }
  try {
    return JSON.stringify(JSON.parse(text)) === JSON.stringify(check.expected);
  } catch {
    return false;
  }
}

/**
 * The capability a set of tier results supports: the highest tier whose pass rate clears `passBar`, or 0 when micro
 * was attempted and failed, or null when too few attempts exist to decide. A next tier that is partly adequate
 * (at least half the bar) adds a half-step. `tiers` maps micro/low/medium/high to `{ passed, attempts }`.
 */
export function probeCapability(tiers, { passBar = 0.8, minAttempts = 3 } = {}) {
  const measured = TIERS.map((tier, index) => ({ index, stat: tiers?.[tier] })).filter(
    ({ stat }) => stat && stat.attempts >= minAttempts,
  );
  if (!measured.length) return null;
  const rate = (stat) => stat.passed / stat.attempts;
  /** @type {number | null} */
  let level = null;
  for (const { index, stat } of measured) if (rate(stat) >= passBar) level = index;
  // A missing lower tier is no evidence against a higher one; only a measured micro tier can establish level 0.
  if (level === null) return measured.some(({ index }) => index === 0) ? 0 : null;
  const partial = measured.some(({ index, stat }) => index > level && rate(stat) >= passBar / 2);
  return partial ? level + 0.5 : level;
}

// Every tier up to and including `high` was measured and passed: the set cannot distinguish this model from a stronger one.
export function isSaturated(tiers, { passBar = 0.8, minAttempts = 3 } = {}) {
  const measured = TIERS.map((tier, index) => ({ index, stat: tiers?.[tier] })).filter(
    ({ stat }) => stat && stat.attempts >= minAttempts,
  );
  return (
    measured.some(({ index }) => index === TIERS.length - 1) &&
    measured.every(({ stat }) => stat.passed / stat.attempts >= passBar)
  );
}

const addAttempt = (bucket, passed) => {
  const stat = bucket ?? { passed: 0, attempts: 0 };
  stat.passed += passed ? 1 : 0;
  stat.attempts += 1;
  return stat;
};

function capabilityOf(tiers, options) {
  const capability = probeCapability(tiers, options);
  const attempts = Object.values(tiers).reduce((sum, stat) => sum + stat.attempts, 0);
  const passRate = attempts ? Object.values(tiers).reduce((sum, stat) => sum + stat.passed, 0) / attempts : null;
  const confidence = attempts >= 12 ? 'high' : attempts >= 6 ? 'medium' : 'low';
  return { capability, attempts, passRate, confidence, saturated: isSaturated(tiers, options), tiers };
}

/**
 * Aggregates graded rows (`{ model, effort, activity, tier, passed }`) into probe entries keyed by canonical model
 * id: `capability[effort][activity]` plus the underlying `tiers` statistics. `default` aggregates every activity.
 * `aliases` supplies additional attested spellings keyed by model; Codex spellings are known even without an overlay.
 * @param {Array<{ model: string, effort: string, activity: string, tier: string, passed: boolean }>} rows
 * @param {{ checked?: string, aliases?: Record<string, string[]>, options?: { passBar?: number, minAttempts?: number } }} [meta]
 */
export function aggregateProbe(rows, { checked, aliases = {}, options = {} } = {}) {
  const catalog = Object.fromEntries(Object.values(AA_MODELS).map((ids) => [ids[0], [...ids]]));
  for (const [key, entry] of Object.entries(EVIDENCE)) {
    const target = Object.keys(catalog).find((id) => catalog[id].some((alias) => entry.aliases.includes(alias))) ?? key;
    catalog[target] = [...new Set([...(catalog[target] ?? []), ...entry.aliases])];
  }
  aliases = { ...catalog, ...aliases };
  const modelByAlias = new Map();
  for (const [model, spellings] of Object.entries(aliases))
    for (const spelling of spellings) modelByAlias.set(canonicalModel(spelling), canonicalModel(model));
  for (const model of Object.keys(aliases)) modelByAlias.set(canonicalModel(model), canonicalModel(model));
  /** @type {Record<string, any>} */
  const entries = {};
  for (const row of rows) {
    if (!row || !TIERS.includes(row.tier) || !ACTIVITIES.includes(row.activity)) continue;
    // A model with no effort slots probes without `--effort`; its only capability column is `default`.
    const effortKey = row.effort ?? 'default';
    if (typeof row.model !== 'string' || !row.model || typeof effortKey !== 'string' || !effortKey) continue;
    // A launch error measured nothing; only a graded pass or fail is an attempt.
    if (typeof row.passed !== 'boolean') continue;
    const reported = canonicalModel(row.model);
    const base = reported.replace(/^openai\//, '');
    const codex = CODEX_EVIDENCE_IDS.includes(base);
    const model = codex ? base : (modelByAlias.get(reported) ?? reported);
    let entry = entries[model];
    if (!entry) {
      const spellings = codex ? [model, `openai/${model}`] : (aliases[model] ?? [model]);
      entry = { aliases: spellings, capability: {}, probe: {} };
      entries[model] = entry;
    }
    let effort = entry.probe[effortKey];
    if (!effort) {
      effort = { activities: {} };
      entry.probe[effortKey] = effort;
    }
    let activity = effort.activities[row.activity];
    if (!activity) {
      activity = {};
      effort.activities[row.activity] = activity;
    }
    activity[row.tier] = addAttempt(activity[row.tier], row.passed === true);
    effort.default ??= {};
    effort.default[row.tier] = addAttempt(effort.default[row.tier], row.passed === true);
  }
  for (const entry of Object.values(entries)) {
    for (const [effort, stat] of Object.entries(entry.probe)) {
      /** @type {Record<string, any>} */
      const activities = {};
      for (const [activity, tiers] of Object.entries(stat.activities))
        activities[activity] = capabilityOf(tiers, options);
      const overall = capabilityOf(stat.default, options);
      activities.default = overall;
      // A saturated set cannot say how strong the model is: keep the statistics, but do not override a benchmark prior.
      entry.capability[effort] = Object.fromEntries(
        Object.entries(activities)
          .filter(([, value]) => value.capability !== null && !value.saturated)
          .map(([activity, value]) => [activity, value.capability]),
      );
      entry.confidence = entry.confidence ?? {};
      entry.confidence[effort] = overall.confidence;
      entry.probe[effort] = { activities, attempts: overall.attempts, passRate: overall.passRate };
      // The raw per-tier counters are folded into the per-activity statistics above.
      delete entry.probe[effort].default;
    }
    entry.checked = checked;
    entry.sources = ['probe'];
  }
  return entries;
}

/**
 * Merge probe entries into an Artificial Analysis overlay: a probe value fills only a cell the benchmark prior
 * does not explicitly store, and its statistics are kept beside it; a disagreement over half a step is recorded, never applied.
 * Models the overlay does not have are added.
 */
export function mergeProbe(entries, probe) {
  for (const [model, source] of Object.entries(probe)) {
    let entry = exactEntry(entries, canonicalModel(model));
    if (!entry) {
      entry = { aliases: source.aliases, capability: {}, scores: {}, confidence: {} };
      entries[model] = entry;
    }
    entry.probe = { ...(entry.probe ?? {}), ...source.probe };
    entry.aliases = [...new Set([...(entry.aliases ?? []), ...(source.aliases ?? [])])];
    entry.sources = [...new Set([...(entry.sources ?? []), 'probe'])];
    for (const [effort, capability] of Object.entries(source.capability)) {
      const measured = source.probe?.[effort]?.activities ?? {};
      const usable = Object.fromEntries(
        Object.entries(capability).filter(([activity]) => {
          if (measured[activity]?.saturated === true) return false;
          // Only compare explicit activity cells: a probe can supply a specific rating over an effort default.
          const prior = entry.capability?.[effort]?.[activity];
          if (typeof prior === 'number') {
            if (Math.abs(capability[activity] - prior) > 0.5) {
              entry.probeDisagreements ??= [];
              entry.probeDisagreements.push({ effort, activity, probe: capability[activity], prior });
            }
            return false;
          }
          return true;
        }),
      );
      if (!Object.keys(usable).length) continue;
      entry.capability[effort] = { ...(entry.capability[effort] ?? {}), ...usable };
      entry.confidence[effort] = source.confidence[effort];
    }
  }
  return entries;
}
