// Plan usage per account: what claude-proxy reports (`GET /_proxy/quota`, contract version 1) beside the Claude plan
// windows Claude Code reports, and which accounts are near their limit. Unknown or old usage is no data: it is neither
// pressure nor zero use.
import { accountOf, PLAN_ACCOUNT } from './config.mjs';
import { PRESSURE_PERCENT, planPressure, resetText } from './costs.mjs';
import { planAccountsOf } from './failover.mjs';

// How long a reading without a reset time counts. Usage inside a window only grows, so one with a reset time counts
// until that time, whatever its age.
export const STALE_MS = 15 * 60_000;

// The oldest Claude Code whose `$.http.fetch` takes `redirect: 'manual'`, without which the token could follow one.
export const QUOTA_FROM = '2.1.333';

const isRecord = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isName = (v) => typeof v === 'string' && v !== '';
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const timeOf = (v) => (typeof v === 'string' && RFC3339.test(v) ? Date.parse(v) : Number.NaN);
const isPercent = (v) => Number.isFinite(v) && v >= 0 && v <= 100;
const optional = (v, check) => v === undefined || check(v);

function windowOf(w) {
  if (!isRecord(w) || !isName(w.name) || !isPercent(w.used_percent)) return null;
  if (!optional(w.window_seconds, (v) => Number.isFinite(v) && v > 0)) return null;
  if (!optional(w.resets_at, (v) => Number.isFinite(timeOf(v)))) return null;
  if (!optional(w.next_regen_at, (v) => Number.isFinite(timeOf(v)))) return null;
  if (!optional(w.regen_percent, isPercent)) return null;
  return {
    percent: w.used_percent,
    resetsAt: w.resets_at === undefined ? null : timeOf(w.resets_at),
    regenerates: w.next_regen_at !== undefined || w.regen_percent !== undefined,
  };
}

function entryOf(a) {
  if (!isRecord(a) || !isName(a.account) || !isName(a.provider)) return null;
  if (!Array.isArray(a.models) || !a.models.every(isName) || !Array.isArray(a.windows)) return null;
  if (a.status === 'unknown')
    return isName(a.reason) && !a.windows.length ? { models: a.models, observedAt: null, windows: [] } : null;
  const observedAt = timeOf(a.observed_at);
  const windows = a.windows.map(windowOf);
  if (a.status !== 'ok' || !['header', 'poll'].includes(a.source) || !Number.isFinite(observedAt)) return null;
  return windows.length && windows.every(Boolean) ? { models: a.models, observedAt, windows } : null;
}

/** The accounts of a version 1 reply, `{ models, observedAt, windows }`, or null when the text is anything else. */
export function parseQuota(text) {
  let reply;
  try {
    reply = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(reply) || reply.version !== 1 || !Number.isFinite(timeOf(reply.generated_at))) return null;
  if (!Array.isArray(reply.accounts)) return null;
  const accounts = reply.accounts.map(entryOf);
  return accounts.every(Boolean) ? accounts : null;
}

/** The quota endpoint of `base`, or null unless it is plain http on a loopback host: the token goes nowhere else. */
export function quotaUrl(base) {
  let url;
  try {
    url = new URL(base);
  } catch {
    return null;
  }
  const loopback = url.hostname === 'localhost' || url.hostname === '[::1]' || /^127(\.\d+){3}$/.test(url.hostname);
  if (url.protocol !== 'http:' || !loopback || url.username || url.password) return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}/_proxy/quota`;
}

/** The access token in ANTHROPIC_CUSTOM_HEADERS (`Name: value` lines), and no other header. */
export function proxyKey(headers) {
  const found = /^[ \t]*x-claude-proxy-key[ \t]*:(.*)$/im.exec(headers ?? '');
  return found?.[1]?.trim() || null;
}

const planModels = (config, account) =>
  Object.keys(config.models)
    .filter((alias) => config.models[alias].billing === 'plan' && accountOf(config, alias) === account)
    .map((alias) => config.models[alias].id);

/**
 * The plan accounts whose usage Claude Code does not report: every one but Claude's own, which is the `plan` account
 * while it has a Claude model.
 */
export const otherPlanAccounts = (config) =>
  planAccountsOf(config).filter(
    (account) => account !== PLAN_ACCOUNT || !planModels(config, account).some((id) => id.startsWith('claude-')),
  );

const plainId = (id) => id.replace(/\[1m\]$/i, '');

function accountEntries(config, quota, account) {
  const ids = new Set(
    Object.keys(config.models)
      .filter((alias) => accountOf(config, alias) === account)
      .map((alias) => plainId(config.models[alias].id)),
  );
  return (quota ?? []).filter((entry) => entry.models.some((id) => ids.has(plainId(id))));
}

const currentWindows = (entries, now) =>
  entries
    .flatMap((entry) => entry.windows.map((window) => ({ ...window, observedAt: entry.observedAt })))
    .filter((w) => (w.resetsAt === null ? now - w.observedAt <= STALE_MS : w.resetsAt > now));

/** One row per such account: its nearest limit among the current windows, or a null percent when none is current. */
export function accountUsage(config, quota, now) {
  return otherPlanAccounts(config).map((account) => {
    const entries = accountEntries(config, quota, account);
    const [top] = currentWindows(entries, now).sort((a, b) => b.percent - a.percent);
    const seen = entries.map((entry) => entry.observedAt).filter((at) => at !== null);
    return {
      account,
      percent: top?.percent ?? null,
      resetsAt: top?.resetsAt ?? null,
      regenerates: top?.regenerates ?? false,
      observedAt: top?.observedAt ?? (seen.length ? Math.max(...seen) : null),
    };
  });
}

/** The plan accounts at or above the threshold, or false when there are none. */
export function pressuredAccounts(config, usage, quota, now) {
  const near = [
    ...(planPressure(config, usage, now) ? [PLAN_ACCOUNT] : []),
    ...accountUsage(config, quota, now)
      .filter((row) => row.percent !== null && row.percent >= PRESSURE_PERCENT)
      .map((row) => row.account),
  ];
  return near.length ? near : false;
}

// The plan accounts with a hard limit used up: a current window at 100% that does not regenerate.
function fullAccounts(config, usage, quota, now) {
  const full = [
    ...(planPressure(config, usage, now, 100) ? [PLAN_ACCOUNT] : []),
    ...otherPlanAccounts(config).filter((account) =>
      currentWindows(accountEntries(config, quota, account), now).some((w) => !w.regenerates && w.percent >= 100),
    ),
  ];
  return full.length ? full : false;
}

/** What a decision reads of plan usage: the accounts near their limit, and those that are full. */
export const planFacts = (config, usage, quota, now) => ({
  planPressure: pressuredAccounts(config, usage, quota, now),
  planFull: fullAccounts(config, usage, quota, now),
});

function ageText(ms) {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 60) return `${minutes}m old`;
  return minutes < 48 * 60 ? `${Math.floor(minutes / 60)}h old` : `${Math.floor(minutes / (24 * 60))}d old`;
}

/** The rows as words: none before a read was tried (`quota` undefined). */
export function accountRows(config, quota, now) {
  if (!quota) return [];
  return accountUsage(config, quota, now).map((row) => {
    const reset = resetText(row.resetsAt, now);
    return {
      label: row.account,
      percent: row.percent === null ? null : Math.floor(row.percent),
      reset: reset ? `resets ${reset}` : row.regenerates ? 'regenerates' : null,
      age: row.observedAt === null ? null : ageText(now - row.observedAt),
    };
  });
}

/** `codex-work 100% (resets 15:00, 1m old)`, for the text report. */
export function accountText({ label, percent, reset, age }) {
  const notes = [reset, age].filter(Boolean).join(', ');
  return `${label} ${percent === null ? 'unknown' : `${percent}%`}${notes ? ` (${notes})` : ''}`;
}
