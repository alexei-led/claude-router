// Routed usage kept across sessions by local calendar day, so the Usage tab can show any period: each routed main
// reply's prices against your model (compareModels), its tokens, and the activity, tier and route it ran on. Counts and
// dollars only, never text. Pure: the hook adds each finished turn to the session's own record in $.store under
// USAGE_PREFIX, as it did the savings record (SAVINGS_PREFIX), which is now kept only as undated history.

import { afterResetOf, earlierSince, isRecord } from './records.mjs';
import { readSavingsStore } from './savings.mjs';

export const USAGE_PREFIX = 'usage:v1:';
// The period the Usage tab shows, kept across sessions.
export const PERIOD_KEY = 'usage:period';
export const PERIODS = ['session', 'today', '7d', '30d', 'month', 'all'];
// $.store holds 4 MiB of JSON for all keys together. A session-day takes about 1–2 KB (its cache sums add about 50 B
// per cause and per model, a few hundred at most, as causes and models are marginals, never their product), so days older than this leave a
// session's record when it is written, and other sessions' records with no newer day are deleted; past MAX_RECORDS
// sessions, the ones whose last day is oldest go too, so many short sessions cannot fill the store. Upgrade trigger:
// All needs more than a year of days, or the cap drops days a period shows: roll old days into monthly totals.
export const RETAIN_DAYS = 400;
export const MAX_RECORDS = 1000;
// Insights need this many replies in the period: fewer, and one switch or one long reply decides them.
export const INSIGHT_REPLIES = 20;

// A cell's sums, in this order; an array keeps a record small. The USD sums are compareReply's parts.
export const CELL_SUMS = [
  'replies',
  'routedUsd',
  'yoursUsd',
  'cheaperUsd',
  'strongerUsd',
  'switchUsd',
  'inputTokens',
  'cacheReadTokens',
  'outputTokens',
];
const USD = new Set(['routedUsd', 'yoursUsd', 'cheaperUsd', 'strongerUsd', 'switchUsd']);
const IS_USD = CELL_SUMS.map((sum) => USD.has(sum));
export const DAY = /^\d{4}-\d{2}-\d{2}$/;
// `mode|activity|tier|id@effort`: mode, activity and tier never hold a `|`, and an effort never an `@`, so a model id
// may hold either. Version 1 records, from before routing modes, had no mode: every reply then ran `balanced`.
export const USAGE_VERSION = 3;
const CELL_KEY = /^[^|]+\|[^|]+\|[^|]+\|.+@[^@]+$/;
const V1_CELL_KEY = /^[^|]+\|[^|]+\|.+@[^@]+$/;
const V1_MODE = 'balanced';
const HOUR = /^(1?\d|2[0-3])$/;
// Sums are kept to a millionth of a dollar: enough for a cent-exact readout over many replies, and short in JSON.
const microUsd = (usd) => Math.round(usd * 1e6) / 1e6;

// A key read from router.json, such as a model id `toString` or `__proto__`, must neither answer from the prototype
// nor set it.
const own = (object, key) => (Object.hasOwn(object, key) ? object[key] : undefined);
const put = (object, key, value) =>
  Object.defineProperty(object, key, { value, enumerable: true, writable: true, configurable: true });

const pad2 = (n) => String(n).padStart(2, '0');
// The local calendar day of `ms`, `2026-10-13`.
export function dayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
// The day `days` before `ms`'s, counted on the calendar, so a daylight saving change never skips or repeats one.
export function daysBefore(ms, days) {
  const d = new Date(ms);
  return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - days).getTime());
}

export function emptyUsage() {
  return { version: USAGE_VERSION, since: /** @type {number | null} */ (null), days: {} };
}

const emptyDay = () => ({
  cells: {},
  uncompared: {},
  whatIf: {},
  yours: {},
  hours: {},
  cache: { causes: {}, models: {} },
  turns: 0,
  switches: { tier: 0, activity: 0 },
});

// One routed main reply as its turn collects it. `at` is when it arrived (ms); `mode` the turn's routing mode;
// `activity` the turn's activity and
// `tier` the tier that served it (null: none); `route` the model id that served it and the request's effort,
// `id@effort` (`session` for no effort); `yours` your model's id; `reply` its prices against your model, and `replies`
// against each model as yours keyed by model id, from compareModels; `cacheLoss` the reply's cache record
// (cacheLossOf in lib/cache-loss.mjs), null for none; `usage` the API usage, whose counts compareReply
// already checked, or observedReplyUsd checked them when only observedUsd is available. A false `compared` entry
// goes in the uncompared lane; its zero comparison fields are never savings. Model ids, not models keys.
export function replyEntry({
  at,
  mode,
  activity,
  tier,
  route,
  yours,
  reply,
  replies,
  usage,
  observedUsd = /** @type {number | null} */ (null),
  cacheLoss = /** @type {ReturnType<typeof import('./cache-loss.mjs').cacheLossOf>} */ (null),
}) {
  if (!reply && !(typeof observedUsd === 'number' && Number.isFinite(observedUsd) && observedUsd >= 0))
    throw new Error('Observed usage requires a known price');
  const input = usage.input_tokens + usage.cache_read_input_tokens + usage.cache_creation_input_tokens;
  return {
    at,
    ...(!reply ? { compared: false } : {}),
    cell: `${mode}|${activity ?? 'none'}|${tier ?? 'none'}|${route}`,
    sums: [
      1,
      reply?.routedUsd ?? observedUsd,
      reply?.yoursUsd ?? 0,
      reply?.cheaperUsd ?? 0,
      reply?.strongerUsd ?? 0,
      reply?.switchUsd ?? 0,
      input,
      usage.cache_read_input_tokens,
      usage.output_tokens,
    ],
    whatIf: reply ? Object.fromEntries(Object.entries(replies).map(([model, r]) => [model, r.yoursUsd])) : {},
    yours,
    cacheLoss,
  };
}

const addSums = (a, b) => a.map((value, i) => (IS_USD[i] ? microUsd(value + b[i]) : value + b[i]));

// Replies added to a record, each on the day and hour it arrived; no turn is counted, and `since` stays the record's:
// it is when the first turn was recorded, which a Reset compares with. The readouts add a running turn's replies this
// way, so the band and the pane count them before the turn ends and is recorded.
export function withReplies(record, entries) {
  if (!entries.length) return record;
  return { version: USAGE_VERSION, since: record.since, days: addEntries(record.days, entries) };
}

// A keep-warm ping's cost, on the day it was sent, apart from the replies: it is no reply and has nothing to be
// compared with. A day holds `pings: {model: [count, usd]}` once it had one, by model so that the credits billed ones
// can be told apart.
export function addPing(record, { at, usd, model }) {
  const key = dayKey(at);
  const day = structuredClone(record.days[key] ?? emptyDay());
  day.pings ??= {};
  put(day.pings, model, addPair(own(day.pings, model), [1, usd]));
  return { version: USAGE_VERSION, since: record.since ?? at, days: { ...record.days, [key]: day } };
}

const addPair = ([n, sum] = [0, 0], [m, usd]) => [n + m, microUsd(sum + usd)];

// A finished turn's replies added to the session's record at `now`: each on the day and hour it arrived, the turn and
// the route switch that started it (`switched`: 'tier', 'activity' or null) on the day it ended. Days past
// RETAIN_DAYS leave the record. A turn without replies returns `record` itself.
export function recordUsage(record, entries, { switched = null, now }) {
  if (!entries.length) return record;
  const days = addEntries(record.days, entries);
  const ended = structuredClone(days[dayKey(now)] ?? emptyDay());
  ended.turns += 1;
  if (switched === 'tier' || switched === 'activity') ended.switches[switched] += 1;
  days[dayKey(now)] = ended;
  const cutoff = daysBefore(now, RETAIN_DAYS);
  const kept = Object.fromEntries(Object.entries(days).filter(([date]) => date >= cutoff));
  return { version: USAGE_VERSION, since: record.since ?? now, days: kept };
}

// The record's days with the entries added. Only the days they touch are copied: the readouts add the running turn's
// replies to every session's record on each render.
function addEntries(recordDays, entries) {
  const days = { ...recordDays };
  const copied = new Set();
  for (const entry of entries) {
    const key = dayKey(entry.at);
    if (!copied.has(key)) {
      days[key] = days[key] ? structuredClone(days[key]) : emptyDay();
      copied.add(key);
    }
    const day = days[key];
    const cells = entry.compared === false ? day.uncompared : day.cells;
    cells[entry.cell] = cells[entry.cell] ? addSums(cells[entry.cell], entry.sums) : [...entry.sums];
    for (const [model, usd] of Object.entries(entry.whatIf)) {
      const [n, sum] = own(day.whatIf, model) ?? [0, 0];
      put(day.whatIf, model, [n + 1, microUsd(sum + usd)]);
    }
    if (entry.yours) addInto(day.yours, entry.yours, 1);
    if (entry.cacheLoss) addCacheLoss(day.cache, entry.cacheLoss);
    const hour = String(new Date(entry.at).getHours());
    day.hours[hour] = microUsd((day.hours[hour] ?? 0) + entry.sums[1]);
    days[key] = day;
  }
  return days;
}

// A cache record added to a day: the cause's writes, and the model's replies, replies that read their cache, tokens written, their cost and tokens read.
function addCacheLoss(cache, { model, hit, cause, tokens, read, usd }) {
  if (cause) {
    const [n, t, sum] = own(cache.causes, cause) ?? [0, 0, 0];
    put(cache.causes, cause, [n + 1, t + tokens, microUsd(sum + usd)]);
  }
  const [n, hits, t, sum, reads] = own(cache.models, model) ?? [0, 0, 0, 0, 0];
  put(cache.models, model, [n + 1, hits + (hit ? 1 : 0), t + tokens, microUsd(sum + usd), reads + read]);
}

const isCount = (n) => Number.isSafeInteger(n) && n >= 0;
const isUsd = (n) => Number.isFinite(n) && n >= 0;
const isPair = (v) => Array.isArray(v) && v.length === 2 && isCount(v[0]) && isUsd(v[1]);
// Every sum is a count or a cost of at least 0, except the cheaper part, which is at most 0.
const CHEAPER = CELL_SUMS.indexOf('cheaperUsd');
const isSums = (v) =>
  Array.isArray(v) &&
  v.length === CELL_SUMS.length &&
  v.every((n, i) => Number.isFinite(n) && (i === CHEAPER ? n <= 0 : n >= 0));

// A day's cache sums: causes `[replies, tokens, usd]` and models `[replies, hits, tokens, usd, read tokens]`. Days from before they
// were kept have none, and read as empty.
const isCacheSums = (cache) =>
  isRecord(cache) &&
  isRecord(cache.causes) &&
  isRecord(cache.models) &&
  Object.values(cache.causes).every(
    (v) => Array.isArray(v) && v.length === 3 && isCount(v[0]) && isCount(v[1]) && isUsd(v[2]),
  ) &&
  Object.values(cache.models).every(
    (v) =>
      Array.isArray(v) &&
      v.length === 5 &&
      isCount(v[0]) &&
      isCount(v[1]) &&
      isCount(v[2]) &&
      isUsd(v[3]) &&
      isCount(v[4]),
  );

function readDay(day, version) {
  const key = version === 1 ? V1_CELL_KEY : CELL_KEY;
  const ok =
    isRecord(day) &&
    isRecord(day.cells) &&
    Object.entries(day.cells).every(([cell, sums]) => key.test(cell) && isSums(sums)) &&
    (version < 3 ||
      (isRecord(day.uncompared) &&
        Object.entries(day.uncompared).every(
          ([cell, sums]) =>
            key.test(cell) &&
            isSums(sums) &&
            sums.slice(2, 6).every((n) => n === 0) &&
            [0, 6, 7, 8].every((i) => isCount(sums[i])),
        ))) &&
    isRecord(day.whatIf) &&
    Object.values(day.whatIf).every(isPair) &&
    isRecord(day.yours) &&
    Object.values(day.yours).every(isCount) &&
    isRecord(day.hours) &&
    Object.entries(day.hours).every(([hour, usd]) => HOUR.test(hour) && isUsd(usd)) &&
    (day.cache === undefined || isCacheSums(day.cache)) &&
    (day.pings === undefined || (isRecord(day.pings) && Object.values(day.pings).every(isPair))) &&
    isCount(day.turns) &&
    isRecord(day.switches) &&
    Object.keys(day.switches).length === 2 &&
    isCount(day.switches.tier) &&
    isCount(day.switches.activity);
  if (!ok) return null;
  return version === 1
    ? {
        ...day,
        cells: Object.fromEntries(Object.entries(day.cells).map(([cell, sums]) => [`${V1_MODE}|${cell}`, sums])),
        uncompared: {},
        cache: { causes: {}, models: {} },
      }
    : { ...day, uncompared: version < 3 ? {} : day.uncompared, cache: day.cache ?? { causes: {}, models: {} } };
}

// The stored value read day by day: a missing or unknown record is empty, and a day that does not read is dropped
// while the others stay, so a hand edit never breaks a turn or the pane. A version 1 record keeps its
// replies under `balanced`. Versions 1 and 2 gain an empty observed-only lane on the next version 3 write.
export function readUsage(value) {
  if (!isRecord(value) || ![1, 2, USAGE_VERSION].includes(value.version) || !isRecord(value.days)) return emptyUsage();
  if (!(value.since === null || Number.isFinite(value.since))) return emptyUsage();
  const days = {};
  for (const [key, day] of Object.entries(value.days)) {
    const read = DAY.test(key) ? readDay(day, value.version) : null;
    if (read) days[key] = read;
  }
  return { version: USAGE_VERSION, since: value.since, days };
}

// A record whose first reply came before the last reset at `resetAt` (ms) reads as empty.
export const usageAfterReset = (record, resetAt) => afterResetOf(record, resetAt, emptyUsage);

// The last day of a stored value that reads whole, or null for one that does not, such as one a later release wrote:
// it may hold days this one skips, so it is never deleted.
function lastDay(value) {
  const record = readUsage(value);
  if (record.since === null) return null;
  const keys = Object.keys(value.days);
  if (keys.length !== Object.keys(record.days).length) return null;
  return keys.sort().at(-1) ?? '';
}

// Which of the stored `[key, value]` records the store can let go at `now`: those with no day inside RETAIN_DAYS,
// then, past `max` records, those whose last day is oldest.
export function prunedUsage(entries, now, max = MAX_RECORDS) {
  const cutoff = daysBefore(now, RETAIN_DAYS);
  const dated = entries.map(([key, value]) => [key, lastDay(value)]).filter(([, day]) => day !== null);
  const gone = new Set(dated.filter(([, day]) => day < cutoff).map(([key]) => key));
  const over = entries.length - gone.size - max;
  if (over > 0)
    for (const [key] of dated
      .filter(([name]) => !gone.has(name))
      .sort(([, a], [, b]) => (a < b ? -1 : a > b ? 1 : 0))
      .slice(0, over))
      gone.add(key);
  return gone;
}

function addInto(into, key, value) {
  put(into, key, (own(into, key) ?? 0) + value);
}

function mergeDay(a, b) {
  const day = structuredClone(a);
  for (const [key, sums] of Object.entries(b.cells))
    day.cells[key] = day.cells[key] ? addSums(day.cells[key], sums) : [...sums];
  for (const [key, sums] of Object.entries(b.uncompared ?? {}))
    day.uncompared[key] = day.uncompared[key] ? addSums(day.uncompared[key], sums) : [...sums];
  for (const [model, [n, usd]] of Object.entries(b.whatIf)) {
    const [m, sum] = own(day.whatIf, model) ?? [0, 0];
    put(day.whatIf, model, [m + n, microUsd(sum + usd)]);
  }
  for (const [model, n] of Object.entries(b.yours)) addInto(day.yours, model, n);
  for (const [hour, usd] of Object.entries(b.hours)) day.hours[hour] = microUsd((day.hours[hour] ?? 0) + usd);
  for (const [cause, [n, t, sum]] of Object.entries(b.cache?.causes ?? {})) {
    const [m, u, s] = own(day.cache.causes, cause) ?? [0, 0, 0];
    put(day.cache.causes, cause, [m + n, u + t, microUsd(s + sum)]);
  }
  for (const [model, [n, hits, t, sum, read]] of Object.entries(b.cache?.models ?? {})) {
    const [m, h, u, s, r] = own(day.cache.models, model) ?? [0, 0, 0, 0, 0];
    put(day.cache.models, model, [m + n, h + hits, u + t, microUsd(s + sum), r + read]);
  }
  for (const [model, pair] of Object.entries(b.pings ?? {})) {
    day.pings ??= {};
    put(day.pings, model, addPair(own(day.pings, model), pair));
  }
  day.turns += b.turns;
  day.switches = { tier: day.switches.tier + b.switches.tier, activity: day.switches.activity + b.switches.activity };
  return day;
}

// The records kept across sessions added up day by day, each since the last reset, since the earliest.
export function mergeUsage(values, resetAt = null) {
  const merged = emptyUsage();
  for (const one of values.map((value) => usageAfterReset(readUsage(value), resetAt))) {
    merged.since = earlierSince(merged.since, one.since);
    for (const [key, day] of Object.entries(one.days))
      merged.days[key] = merged.days[key] ? mergeDay(merged.days[key], day) : structuredClone(day);
  }
  return merged;
}

// The days a period covers at `now`, as day keys, both ends included; null ends for the whole record (`session`,
// which is the session's own record, and `all`). 7d is today and the six days before it.
export function periodRange(period, now) {
  const to = dayKey(now);
  if (period === 'today') return { from: to, to };
  if (period === '7d') return { from: daysBefore(now, 6), to };
  if (period === '30d') return { from: daysBefore(now, 29), to };
  if (period === 'month') return { from: `${to.slice(0, 7)}-01`, to };
  return { from: null, to: null };
}

// A record's days inside `range`, added up: the readout sums (as `readout` in lib/savings.mjs takes them), tokens,
// turns and switches, what the same tokens cost on each model as yours, your model's replies by model id, the cells,
// and the days themselves, oldest first.
export function summarize(record, { from, to }) {
  const days = Object.keys(record.days)
    .filter((key) => (from === null || key >= from) && (to === null || key <= to))
    .sort()
    .map((key) => [key, record.days[key]]);
  const total = emptyDay();
  for (const [, day] of days) Object.assign(total, mergeDay(total, day));
  const [replies, routedUsd, yoursUsd, cheaperUsd, strongerUsd, switchUsd, inputTokens, cacheReadTokens, outputTokens] =
    Object.values(total.cells).reduce(
      addSums,
      CELL_SUMS.map(() => 0),
    );
  const cells = { ...total.cells };
  for (const [key, sums] of Object.entries(total.uncompared))
    cells[key] = cells[key] ? addSums(cells[key], sums) : [...sums];
  const observed = Object.values(cells).reduce(
    addSums,
    CELL_SUMS.map(() => 0),
  );
  return {
    observed: {
      replies: observed[0],
      routedUsd: observed[1],
      inputTokens: observed[6],
      cacheReadTokens: observed[7],
      outputTokens: observed[8],
      cells,
      uncompared: total.uncompared,
      uncomparedReplies: Object.values(total.uncompared).reduce((n, sums) => n + sums[0], 0),
    },
    replies,
    routedUsd,
    yoursUsd,
    cheaperUsd,
    strongerUsd,
    switchUsd,
    inputTokens,
    cacheReadTokens,
    outputTokens,
    turns: total.turns,
    switches: total.switches,
    whatIf: total.whatIf,
    yours: total.yours,
    cache: total.cache,
    pings: Object.values(total.pings ?? {}).reduce((sum, pair) => addPair(sum, pair), [0, 0]),
    pingModels: total.pings ?? {},
    cells: total.cells,
    days,
  };
}

const READOUT_SUMS = ['replies', 'routedUsd', 'yoursUsd', 'cheaperUsd', 'strongerUsd', 'switchUsd'];

// Every routed reply kept: the usage records' days and the undated savings totals from before them, as `readout`
// takes them, and since when (ms; null without any).
export function allTime(usageStore, savingsStore) {
  const record = readUsage(usageStore);
  const summary = summarize(record, { from: null, to: null });
  const legacy = readSavingsStore(savingsStore);
  return {
    totals: Object.fromEntries(READOUT_SUMS.map((key) => [key, summary[key] + legacy[key]])),
    since: earlierSince(record.since, legacy.since),
    observed: {
      ...summary.observed,
      replies: summary.observed.replies + legacy.replies,
      routedUsd: summary.observed.routedUsd + legacy.routedUsd,
    },
    legacy,
  };
}

// A cell key's parts, split at its first three `|` and its route's last `@` (CELL_KEY).
function cellParts(key) {
  const [mode, activity, tier] = key.split('|', 3);
  const route = key.slice(mode.length + activity.length + tier.length + 3);
  return { mode, activity, tier, route, model: route.slice(0, route.lastIndexOf('@')) };
}
// The part of a cell key a breakdown groups by, and the part it lists under each group.
const keyPart = (key, by) => cellParts(key)[by];
const CHILD = { activity: 'route', model: 'activity', tier: 'activity' };

// The cells grouped `by` activity, model or tier: each group's sums and its cells grouped again (routes under an
// activity, activities under a model or a tier), the groups by routed cost, most first; ties keep name order.
export function breakdown(cells, by) {
  const groups = new Map();
  for (const [key, sums] of Object.entries(cells)) {
    const name = keyPart(key, by);
    const group = groups.get(name) ?? { name, sums: CELL_SUMS.map(() => 0), children: new Map() };
    group.sums = addSums(group.sums, sums);
    const child = keyPart(key, CHILD[by]);
    group.children.set(child, addSums(group.children.get(child) ?? CELL_SUMS.map(() => 0), sums));
    groups.set(name, group);
  }
  const byCost = (a, b) => b.sums[1] - a.sums[1] || (a.name < b.name ? -1 : 1);
  return [...groups.values()]
    .map((group) => ({
      name: group.name,
      sums: group.sums,
      children: [...group.children].map(([name, sums]) => ({ name, sums })).sort(byCost),
    }))
    .sort(byCost);
}

// The cells whose `by` part (activity, model or tier) is `name`.
export const cellsWhere = (cells, by, name) =>
  Object.fromEntries(Object.entries(cells).filter(([key]) => keyPart(key, by) === name));

// The route most of these cells' replies ran on, `id@effort`; ties go to the first in name order. Null without any.
export function mostlyOn(cells) {
  const routes = new Map();
  for (const [key, sums] of Object.entries(cells))
    routes.set(keyPart(key, 'route'), (routes.get(keyPart(key, 'route')) ?? 0) + sums[0]);
  const [top] = [...routes].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  return top?.[0] ?? null;
}

// Routed cost per bucket of the period: per hour of `today` for the session and today, per week once a period spans
// more than WEEKLY_AFTER days, else per day, with zero for a bucket without replies. `unit` names the bucket.
const WEEKLY_AFTER = 45;
export function trend(summary, period, now) {
  if (period === 'session' || period === 'today') {
    const day = summary.days.find(([key]) => key === dayKey(now))?.[1];
    const hours = Object.keys(day?.hours ?? {}).map(Number);
    if (!hours.length) return { unit: 'hour', values: [] };
    const values = [];
    for (let h = Math.min(...hours); h <= Math.max(...hours); h += 1) values.push(day.hours[String(h)] ?? 0);
    return { unit: 'hour', values, from: Math.min(...hours) };
  }
  if (!summary.days.length) return { unit: 'day', values: [] };
  const first = summary.days[0][0];
  const start = periodRange(period, now).from ?? first;
  const routed = new Map(
    summary.days.map(([key, day]) => [
      key,
      [...Object.values(day.cells), ...Object.values(day.uncompared ?? {})].reduce((s, c) => s + c[1], 0),
    ]),
  );
  const values = [];
  const [y, m, d] = start.split('-').map(Number);
  for (let i = 0; ; i += 1) {
    const key = dayKey(new Date(y, m - 1, d + i).getTime());
    if (key > dayKey(now)) break;
    values.push(routed.get(key) ?? 0);
  }
  if (values.length <= WEEKLY_AFTER) return { unit: 'day', values, from: start };
  const weeks = [];
  for (let i = 0; i < values.length; i += 7) weeks.push(values.slice(i, i + 7).reduce((s, v) => s + v, 0));
  return { unit: 'week', values: weeks, from: start };
}

// What the period's numbers point at, evidence only: answer quality is not measured, so no line says which model to
// use. The (activity, tier) cell that carried a quarter or more of the cost, the switch writes that ate 15% or more of
// the cheaper-model saving, and the cell that ran most above your model. None below INSIGHT_REPLIES replies.
export function insights(summary) {
  if (summary.replies < INSIGHT_REPLIES || !(summary.routedUsd > 0)) return [];
  const cells = new Map();
  for (const [key, sums] of Object.entries(summary.cells)) {
    const { activity, tier } = cellParts(key);
    const id = `${activity}|${tier}`;
    const cell = cells.get(id) ?? { activity, tier, sums: CELL_SUMS.map(() => 0), cells: {} };
    cell.sums = addSums(cell.sums, sums);
    cell.cells[key] = sums;
    cells.set(id, cell);
  }
  const out = [];
  const costliest = [...cells.values()].sort((a, b) => b.sums[1] - a.sums[1])[0];
  const share = costliest.sums[1] / summary.routedUsd;
  if (share >= 0.25 && cells.size > 1)
    out.push({
      kind: 'cost',
      activity: costliest.activity,
      tier: costliest.tier,
      share,
      route: mostlyOn(costliest.cells),
    });
  const saving = -summary.cheaperUsd;
  if (saving > 0 && summary.switchUsd / saving >= 0.15)
    out.push({ kind: 'switch', share: summary.switchUsd / saving, usd: summary.switchUsd });
  const stronger = [...cells.values()].sort((a, b) => b.sums[4] - a.sums[4])[0];
  if (stronger.sums[4] >= 0.005)
    out.push({
      kind: 'stronger',
      activity: stronger.activity,
      tier: stronger.tier,
      usd: stronger.sums[4],
      route: mostlyOn(stronger.cells),
    });
  return out;
}
