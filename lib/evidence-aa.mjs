// Artificial Analysis overlay: pure parsing and capability mapping for the free API rows. The fetch and the file write
// live in scripts/aa-evidence.mjs; nothing here reads the network, the clock or a file.
//
// A row names its effort in the display name ("GLM-5.3 (Max)", "Claude Haiku 5.5 (High)"); the free tier exposes no
// `effort` field. For non-Codex rows without a suffix the adapter records the default configuration under `max`
// and `default`. Codex rows require an explicit effort.

import { CODEX_EVIDENCE_IDS } from './codex-evidence.mjs';
import { EVIDENCE } from './evidence.mjs';

// AA base ids (as parseAaName gives them) to the router's canonical ids. Only models whose identity is attested.
export const AA_MODELS = {
  'claude-opus-5-6': ['claude-opus-5-6'],
  'claude-sonnet-5-6': ['claude-sonnet-5-6'],
  'claude-haiku-5-5': ['claude-haiku-5-5'],
  'claude-fable-5-2': ['claude-fable-5-2'],
  'glm-5-4': ['glm-5.4'],
  'glm-5-3': ['glm-5.3', 'zai-org/GLM-5.3'],
  'glm-5-3-flash': ['glm-5.3-flash', 'zai-org/GLM-5.3-Flash'],
  'deepseek-v4-1-flash-1214': ['deepseek-v4.1-flash-1214', 'deepseek-ai/DeepSeek-V4.1-Flash-1214'],
  'deepseek-v4-1-flash-1017': ['deepseek-v4.1-flash-1017', 'deepseek-ai/DeepSeek-V4.1-Flash-1017', 'deepseek-flash'],
  'kimi-k3-1-pro': ['kimi-k3.1-pro', 'moonshotai/Kimi-K3.1-Pro'],
  'minimax-m4': ['minimax-m4', 'MiniMax-M4'],
  'minimax-m3-1-flash': ['minimax-m3.1-flash', 'MiniMax-M3.1-Flash'],
  'mimo-v2-6-flash': ['mimo-v2.6-flash'],
  'mimo-v2-6-pro': ['mimo-v2.6-pro'],
};

const QUALIFIERS = /\((.*)\)\s*$/;
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const ACTIVITY_INDEX = {
  default: 'intelligence',
  code: 'engineering',
  debug: 'engineering',
  ops: 'engineering',
  explore: 'intelligence',
  plan: 'intelligence',
  review: 'intelligence',
  docs: 'intelligence',
};

// Keep only router policy levels in source; AA readings stay in the local refresh. The Opus anchors take 5.5 and 5.6
// rows alike: they only fix the scale, and AA lists 5.5 until it measures 5.6. A 5.5 row is never imported as a cell.
/** @type {Array<[number, ...string[]]>} */
const POLICY_ANCHORS = [
  [1, 'claude haiku 5.5 (high)'],
  [
    2,
    'claude opus 5.5 (medium)',
    'claude opus 5.5 (medium, default fallback)',
    'claude opus 5.6 (medium)',
    'claude opus 5.6 (medium, default fallback)',
  ],
  [
    3,
    'claude opus 5.5 (xhigh)',
    'claude opus 5.5 (xhigh, default fallback)',
    'claude opus 5.6 (xhigh)',
    'claude opus 5.6 (xhigh, default fallback)',
  ],
];

/**
 * @param {Array<{name?: unknown, model_creator?: {name?: unknown}, evaluations?: Record<string, unknown>}>} rows
 * @returns {Record<string, Array<[number, number]>>}
 */
function calibrationOf(rows) {
  const matches = POLICY_ANCHORS.map(([, ...names]) =>
    rows.filter(
      (row) =>
        row?.model_creator?.name === 'Anthropic' &&
        typeof row.name === 'string' &&
        names.includes(row.name.trim().toLowerCase()),
    ),
  );
  const anchors = {};
  for (const index of new Set(Object.values(ACTIVITY_INDEX))) {
    const points = [];
    for (const [i, level] of POLICY_ANCHORS.entries()) {
      // AA lists 5.5 and 5.6 side by side for a while: the newest generation sets the scale.
      const newest = matches[i]?.filter((row) => typeof row.name === 'string' && / 5\.6 /.test(row.name));
      const candidates = newest?.length ? newest : matches[i];
      const value = candidates?.length === 1 ? candidates[0]?.evaluations?.[aaIndexKey(index)] : null;
      if (
        typeof value !== 'number' ||
        !Number.isFinite(value) ||
        value <= (points.at(-1)?.[0] ?? Number.NEGATIVE_INFINITY)
      )
        break;
      points.push([value, level[0]]);
    }
    if (points.length === POLICY_ANCHORS.length) anchors[index] = points;
  }
  return anchors;
}

const aaIndexKey = (index) => `artificial_analysis_${index}_index`;

/** @typedef {{ base: string, effort: string | null, assumption: string | null }} AaName */

/**
 * The base model and the effort a display name states, or null for a row the overlay cannot use (non-reasoning).
 * @param {string} name
 * @returns {AaName | null}
 */
export function parseAaName(name) {
  if (typeof name !== 'string' || !name.trim()) return null;
  const match = QUALIFIERS.exec(name);
  const base = name.replace(QUALIFIERS, '').trim();
  const group = match?.[1];
  const qualifiers = group ? group.split(',').map((part) => part.trim().toLowerCase()) : [];
  if (qualifiers.includes('non-reasoning')) return null;
  const effort = EFFORTS.find((level) => qualifiers.includes(level)) ?? null;
  const baseId = base
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return { base: baseId, effort, assumption: effort === null && qualifiers.includes('reasoning') ? 'reasoning' : null };
}

const roundHalf = (value) => Math.round(value * 2) / 2;
const clamp = (value) => Math.max(0, Math.min(3, value));

/**
 * The capability a benchmark index implies, on the router's 0..3 half-step scale, interpolated through the policy
 * anchors and extrapolated along the end segments. Null when the index is not a finite number.
 * @param {Array<[number, number]>} anchors
 * @param {unknown} index
 * @returns {number | null}
 */
export function capabilityFromIndex(anchors, index) {
  if (typeof index !== 'number' || !Number.isFinite(index) || anchors.length < 2) return null;
  const first = anchors[0];
  const last = anchors[anchors.length - 1];
  const next = anchors[1];
  if (!first || !last || !next) return null;
  const between = (x0, y0, x1, y1) => y0 + ((index - x0) * (y1 - y0)) / (x1 - x0);
  if (index <= first[0]) return clamp(roundHalf(between(first[0], first[1], next[0], next[1])));
  for (let i = 1; i < anchors.length; i += 1) {
    const previous = anchors[i - 1];
    const point = anchors[i];
    if (!previous || !point) continue;
    if (index <= point[0]) return clamp(roundHalf(between(previous[0], previous[1], point[0], point[1])));
  }
  const previous = anchors[anchors.length - 2];
  if (!previous) return null;
  return clamp(roundHalf(between(last[0], last[1], previous[0], previous[1])));
}

/** The activity capabilities one row's evaluations support, as `{ default, code, … }`, or null when none do. */
/** @param {Record<string, Array<[number, number]>>} anchors */
export function aaCapability(evaluations, anchors) {
  /** @type {Record<string, number>} */
  const out = {};
  for (const [activity, key] of Object.entries(ACTIVITY_INDEX)) {
    const capability = capabilityFromIndex(anchors[key] ?? [], evaluations?.[aaIndexKey(key)]);
    if (capability !== null) out[activity] = capability;
  }
  return Object.keys(out).length ? out : null;
}

const AA_INDEX = /^artificial_analysis_(.+)_index$/;
const PERFORMANCE = {
  outputTokensPerSecond: 'median_output_tokens_per_second',
  timeToFirstTokenSec: 'median_time_to_first_token_seconds',
  timeToFirstAnswerSec: 'median_time_to_first_answer_token_seconds',
  endToEndSec: 'median_end_to_end_response_time_seconds',
};

// Every index the row carries, plus the published pricing, cost per task and performance, so a later decision can
// use a different dimension without another request.
function scoresOf(row) {
  /** @type {Record<string, unknown>} */
  const scores = {};
  for (const [key, value] of Object.entries(row?.evaluations ?? {})) {
    const match = AA_INDEX.exec(key);
    if (match?.[1] && Number.isFinite(value)) scores[match[1]] = value;
  }
  const costPerTaskUsd = row?.artificial_analysis_intelligence_index_cost?.cost_per_task?.total_cost;
  if (Number.isFinite(costPerTaskUsd)) scores.costPerTaskUsd = costPerTaskUsd;
  const pricing = {
    input: row?.pricing?.price_1m_input_tokens,
    output: row?.pricing?.price_1m_output_tokens,
    cacheRead: row?.pricing?.price_1m_cache_hit_tokens,
    cacheWrite: row?.pricing?.price_1m_cache_write_tokens,
  };
  const prices = Object.fromEntries(Object.entries(pricing).filter(([, value]) => Number.isFinite(value)));
  if (Object.keys(prices).length) scores.pricing = prices;
  const performance = {};
  for (const [name, key] of Object.entries(PERFORMANCE)) {
    const value = row?.performance?.[key];
    if (Number.isFinite(value)) performance[name] = value;
  }
  if (Object.keys(performance).length) scores.performance = performance;
  return scores;
}

/**
 * The overlay entries the free-API rows support, for attested router model identities.
 * @param {Array<Record<string, any>>} rows
 * @param {{ checked: string,  }} meta
 */
export function aaOverlay(rows, { checked }) {
  /** @type {Record<string, any>} */
  const entries = {};
  const anchors = calibrationOf(rows);
  const explicit = new Set();
  for (const row of rows) {
    const parsed = parseAaName(row?.name);
    if (!parsed) continue;
    const codexId = CODEX_EVIDENCE_IDS.find((candidate) => candidate.replaceAll('.', '-') === parsed.base);
    // Import only OpenAI's explicitly labelled, non-variant effort rows for these gateway IDs.
    if (
      codexId &&
      (row.model_creator?.name !== 'OpenAI' ||
        parsed.effort === null ||
        QUALIFIERS.exec(row.name)?.[1]?.trim().toLowerCase() !== parsed.effort)
    )
      continue;
    const anchor =
      (parsed.base === 'claude-haiku-5-5' && parsed.effort === 'high') ||
      (['claude-opus-5-5', 'claude-opus-5-6'].includes(parsed.base) &&
        ['medium', 'xhigh'].includes(parsed.effort ?? ''));
    if (
      anchor &&
      (row.model_creator?.name !== 'Anthropic' ||
        !POLICY_ANCHORS.some(([, ...names]) => names.includes(row.name.trim().toLowerCase())))
    )
      continue;
    const baseAliases = codexId ? [codexId, `openai/${codexId}`] : AA_MODELS[parsed.base];
    if (!baseAliases) continue;
    const bundled = Object.values(EVIDENCE).find((candidate) =>
      candidate.aliases.some((alias) => baseAliases.includes(alias)),
    );
    const aliases = [...new Set([...baseAliases, ...(bundled?.aliases ?? [])])];
    const capability = aaCapability(row.evaluations, anchors);
    const scores = scoresOf(row);
    if (!capability && !Object.keys(scores).length) continue;
    // A row without an effort suffix is the model's default configuration; record it as `max` with provenance, and
    // under `default` too so a configured model with no effort slots can take the cell.
    const effort = parsed.effort ?? 'max';
    const id = aliases[0];
    if (!id) continue;
    let entry = entries[id];
    if (!entry)
      entry = { aliases, capability: {}, scores: {}, confidence: {}, notes: [], sources: ['artificial_analysis'] };
    entries[id] = entry;
    if (!parsed.effort && capability) entry.capability.default = capability;
    const slot = JSON.stringify([id, effort]);
    if (!parsed.effort && explicit.has(slot)) continue;
    if (parsed.effort) {
      explicit.add(slot);
      entry.capability = Object.fromEntries(Object.entries(entry.capability).filter(([key]) => key !== effort));
      entry.confidence = Object.fromEntries(Object.entries(entry.confidence).filter(([key]) => key !== effort));
    }
    entry.scores[effort] = scores;
    if (capability) {
      entry.capability[effort] = capability;
      if (!parsed.effort) entry.capability.default = capability;
      entry.confidence[effort] = parsed.effort ? 'medium' : 'low';
    }
    if (!parsed.effort)
      entry.notes.push(`${row.name}: no effort suffix in the free API; recorded as ${effort}, the strongest effort`);
  }
  return { checked, source: 'https://artificialanalysis.ai/', tier: 'free', entries };
}
