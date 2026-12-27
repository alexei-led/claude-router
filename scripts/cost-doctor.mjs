#!/usr/bin/env node
// Cost doctor: reads local Claude Code transcripts and says where the input cost went and what might lower it. It only
// advises, changes nothing, and prints counts, tokens, dollars and timestamps, never transcript text. It prints no
// predicted saving: what a session would have cost under another setting is not in the transcripts.
import { createReadStream, existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { DEFAULTS } from '../lib/config.mjs';
import { cachePolicy, ratesAt, reportedUsage } from '../lib/cost.mjs';
import { listPrice, PRICES } from '../lib/prices.mjs';
import { canonicalModel } from '../lib/providers.mjs';

const USAGE = 'usage: node scripts/cost-doctor.mjs [--days N] [--window TOKENS] [projects dir ...]';
// Advice is given only for a finding this large; below it the change is not worth the trouble.
const WINDOW_SHARE = 0.25;
const WASTE_SHARE = 0.05;
// An expiry counts when the cache held a prompt of this size and at least this share of it was written again.
const MIN_PREFIX = 10_000;
const LOST_SHARE = 0.5;
const SIZES = [100_000, 200_000, 300_000, 500_000];
// Tools that wait for the person, so the pause during them is not the tool's.
const ASKS_PERSON = new Set(['AskUserQuestion', 'ExitPlanMode']);

// Older Claude models that a history still holds; lib/prices.mjs keeps only the newest of each family. From
// https://platform.claude.com/docs/en/about-claude/pricing.md, checked 2026-12-27.
const OLDER_PRICES = {
  'claude-fable-5-1': { input: 10, cacheRead: 0.25 },
  'claude-opus-5-5': { input: 4, cacheRead: 0.2 },
  'claude-opus-5': { input: 5, cacheRead: 0.5 },
  'claude-sonnet-5-5': { input: 2, cacheRead: 0.1 },
  'claude-sonnet-5': { input: 2, cacheRead: 0.2 },
  'claude-haiku-4-5': { input: 1, cacheRead: 0.1 },
};
const RATES = new Map([
  ...Object.entries(OLDER_PRICES),
  ...Object.keys(PRICES).map((id) => [canonicalModel(id), listPrice(id)]),
]);
const bare = (model) => canonicalModel(model).replace(/-\d{8}$/, '');
const count = (value) => (Number.isFinite(value) && value > 0 ? value : 0);
const sum = (rows, of) => rows.reduce((total, row) => total + of(row), 0);

// Every projects directory of this machine's Claude Code config directories.
function defaultDirs() {
  const home = homedir();
  const configs = readdirSync(home)
    .filter((name) => name.startsWith('.claude'))
    .map((name) => join(home, name));
  if (process.env.CLAUDE_CONFIG_DIR) configs.push(process.env.CLAUDE_CONFIG_DIR);
  return configs.map((config) => join(config, 'projects')).filter((dir) => existsSync(dir));
}

// Each transcript once, however many of the directories lead to it, with whether it is a subagent's.
function transcripts(dirs, since) {
  const found = new Map();
  for (const dir of dirs) {
    const root = realpathSync(dir);
    for (const name of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
      if (!name.endsWith('.jsonl')) continue;
      const path = join(root, name);
      const stat = statSync(path);
      if (stat.isFile() && stat.mtimeMs >= since)
        found.set(path, relative(root, path).split(sep).includes('subagents'));
    }
  }
  return [...found].sort(([a], [b]) => (a < b ? -1 : 1));
}

function requestOf(row, at) {
  const { model } = row.message;
  // As Router reads a reply: an automatic cache that repeats its missed input as a write is counted once.
  const usage = reportedUsage(DEFAULTS, { ...row.message.usage, model });
  const write = count(usage.cache_creation_input_tokens);
  const hour = count(usage.cache_creation?.ephemeral_1h_input_tokens);
  const five = count(usage.cache_creation?.ephemeral_5m_input_tokens);
  const input = count(usage.input_tokens);
  const read = count(usage.cache_read_input_tokens);
  return { model: bare(model), at, end: at, input, read, write, hour, five, tokens: input + read + write, tool: null };
}

// One transcript as its chain of requests. A request is written as one line per content block, all with its usage.
// `seen` holds the requests and compactions already counted: a resumed or forked session repeats them in its own file.
async function readChain(path, seen, compactions, since) {
  const requests = new Map();
  let compacted = false;
  const lines = createInterface({ input: createReadStream(path), crlfDelay: Number.POSITIVE_INFINITY });
  for await (const line of lines) {
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    const at = Date.parse(row?.timestamp);
    if (row?.type === 'system' && row.subtype === 'compact_boundary') {
      compacted = true;
      if (at >= since && !seen.has(row.uuid ?? row)) compactions.push(row.compactMetadata ?? {});
      seen.add(row.uuid ?? row);
      continue;
    }
    const message = row?.type === 'assistant' ? row.message : null;
    if (!message?.usage || !Number.isFinite(at) || typeof message.model !== 'string' || message.model.startsWith('<'))
      continue;
    const id = row.requestId ?? message.id ?? row.uuid ?? row;
    let request = requests.get(id);
    if (!request) {
      request = requestOf(row, at);
      if (!request.tokens) continue;
      request.repeat = seen.has(id);
      request.compacted = compacted;
      compacted = false;
      seen.add(id);
      requests.set(id, request);
    }
    request.end = at;
    for (const block of Array.isArray(message.content) ? message.content : [])
      if (block?.type === 'tool_use' && request.tool !== 'asks')
        request.tool = ASKS_PERSON.has(block.name) ? 'asks' : 'runs';
  }
  return [...requests.values()];
}

// The list price of a request's parts in dollars, or null for a model without a price.
function priced(request) {
  const model = RATES.get(request.model);
  if (!model) return null;
  const rates = ratesAt(model, request.tokens, request.at);
  const cache = cachePolicy(DEFAULTS, request.model);
  const multiplier = (ttl) => (cache.mode === 'explicit' ? cache.writeMultiplier[ttl] : 1);
  // A write with no lifetime reported is priced at five minutes, the lower rate.
  const five = request.write - Math.min(request.hour, request.write);
  const write = (rates.input * (five * multiplier('5m') + (request.write - five) * multiplier('1h'))) / 1e6;
  const usd = write + (rates.input * request.input + rates.cacheRead * request.read) / 1e6;
  return { usd, write, read: rates.cacheRead };
}

// What the history holds. `chains` are `{ subagent, requests }`; a pair is two requests in a row of one chain.
function measure(chains, since) {
  const requests = [];
  const expired = [];
  const switches = [];
  for (const { subagent, requests: chain } of chains) {
    // The lifetime each model last wrote: another model's write says nothing about this one's cache.
    const lifetimes = new Map();
    for (const [i, next] of chain.entries()) {
      const last = chain[i - 1];
      const counted = !next.repeat && next.at >= since;
      if (counted) requests.push({ ...next, subagent, cost: priced(next) });
      // A compaction rewrites the history, so its write is neither an expiry nor a switch.
      if (counted && last && !next.compacted) {
        const cost = priced(next);
        if (last.model !== next.model) {
          if (!subagent) switches.push({ tokens: next.tokens, write: next.write, usd: cost?.write ?? null });
        } else {
          const lost = Math.min(next.write, Math.max(0, last.tokens - next.read));
          const cache = cachePolicy(DEFAULTS, next.model);
          const ttl = lifetimes.get(next.model);
          const lifetime = cache.mode === 'explicit' ? cache.ttlMs[ttl] : undefined;
          if (next.at - last.end > lifetime && last.tokens >= MIN_PREFIX && lost >= LOST_SHARE * last.tokens)
            expired.push({
              subagent,
              ttl,
              wait: last.tool === 'runs' ? 'tool' : 'user',
              tokens: lost,
              usd: cost ? lost * (cost.write / next.write - cost.read / 1e6) : null,
            });
        }
      }
      if (next.hour) lifetimes.set(next.model, '1h');
      else if (next.five) lifetimes.set(next.model, '5m');
    }
  }
  return { requests, expired, switches };
}

const tokensText = (n) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}K` : String(Math.round(n));
const usdText = (n) => `$${n.toFixed(2)}`;
const percent = (part, whole) => `${whole > 0 ? Math.round((100 * part) / whole) : 0}%`;
const median = (values) => {
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
};
const usdOf = (rows) => sum(rows, (row) => row.usd ?? row.cost?.usd ?? 0);

function sizeRows(main, total) {
  const rows = [];
  for (let i = 0; i <= SIZES.length; i += 1) {
    const [from, to] = [SIZES[i - 1] ?? 0, SIZES[i] ?? Number.POSITIVE_INFINITY];
    const inside = main.filter((r) => r.tokens > from && r.tokens <= to);
    const label = to === Number.POSITIVE_INFINITY ? `over ${tokensText(from)}` : `up to ${tokensText(to)}`;
    rows.push(
      `  ${label.padEnd(12)} ${String(inside.length).padStart(7)} requests  ${tokensText(sum(inside, (r) => r.tokens)).padStart(8)} tokens  ${usdText(usdOf(inside)).padStart(10)}  ${percent(usdOf(inside), total)}`,
    );
  }
  return rows;
}

function contextSection(main, compactions, window, advice) {
  const total = usdOf(main);
  const above = main.filter((r) => r.tokens > window);
  const excess = sum(above, (r) => ((r.cost?.usd ?? 0) * (r.tokens - window)) / r.tokens);
  const lines = [
    'Main-thread input cost by context size',
    ...sizeRows(main, total),
    `  Requests over ${tokensText(window)} carried ${percent(usdOf(above), total)} of it; by token count, their part above ${tokensText(window)} comes to ${usdText(excess)} (${percent(excess, total)}).`,
    '  That is not the saving of a smaller window: a compaction costs a request, loses detail and may cause re-reads.',
  ];
  for (const trigger of ['auto', 'manual']) {
    const of = compactions.filter((c) => c.trigger === trigger);
    if (!of.length) continue;
    const [before, after, ms] = ['preTokens', 'postTokens', 'durationMs'].map((key) => median(of.map((c) => c[key])));
    lines.push(
      `  ${of.length} ${trigger} compactions, median ${before === null ? '?' : tokensText(before)} to ${after === null ? '?' : tokensText(after)} tokens in ${ms === null ? '?' : Math.round(ms / 1000)} s.`,
    );
  }
  if (total > 0 && usdOf(above) >= WINDOW_SHARE * total)
    advice.push(
      `Try a smaller compaction window, for example /autocompact ${tokensText(window).toLowerCase()} (or autoCompactWindow in settings.json), and judge whether the sessions still hold what you need.`,
    );
  return lines;
}

const TTL_ADVICE = {
  main: 'Main-thread caches written for 5 minutes expired in pauses: consider "promptCacheTtl": "1h" in settings.json.',
  subagent:
    'Subagent caches written for 5 minutes expired during their work: consider "subagentPromptCacheTtl": "1h" in settings.json.',
  hour: 'Caches written for 1 hour expired: after a long break, /clear before an unrelated task instead of carrying the history.',
};

function expirySection(expired, total, advice) {
  const lines = ['Cache written again after it expired (the cost beyond a cache read)'];
  for (const [label, subagent] of [
    ['main', false],
    ['subagent', true],
  ])
    for (const [wait, waiting] of [
      ['tool', 'during a tool call'],
      ['user', 'waiting for the next prompt'],
    ]) {
      const of = expired.filter((e) => e.subagent === subagent && e.wait === wait);
      lines.push(
        `  ${`${label}, ${waiting}`.padEnd(40)} ${String(of.length).padStart(5)} times  ${tokensText(sum(of, (e) => e.tokens)).padStart(8)} tokens  ${usdText(usdOf(of)).padStart(10)}`,
      );
    }
  if (!expired.length) return lines;
  const large = (rows) => total > 0 && usdOf(rows) >= WASTE_SHARE * total;
  const short = expired.filter((e) => e.ttl === '5m');
  for (const [key, rows] of [
    ['main', short.filter((e) => !e.subagent)],
    ['subagent', short.filter((e) => e.subagent)],
    ['hour', expired.filter((e) => e.ttl === '1h')],
  ])
    if (large(rows))
      advice.push(
        key === 'hour'
          ? TTL_ADVICE.hour
          : `${TTL_ADVICE[key]} Every write then costs more; whether it pays overall is not estimated.`,
      );
  return lines;
}

function switchSection(switches, total, advice) {
  const usd = usdOf(switches);
  if (total > 0 && usd >= WASTE_SHARE * total)
    advice.push(
      'Model switches wrote much cache: switch at the start of a session or after /clear, and see CACHE WRITES on the Usage tab of /router.',
    );
  return [
    'Cache written on main-thread model switches (part of it is new context)',
    `  ${switches.length} switches, ${tokensText(sum(switches, (s) => s.write))} tokens written, ${usdText(usd)} (${percent(usd, total)} of main-thread input cost)`,
    ...[
      ['up to 100K', 0, 100_000],
      ['100K to 300K', 100_000, 300_000],
      ['over 300K', 300_000, Number.POSITIVE_INFINITY],
    ].map(([label, from, to]) => {
      const of = switches.filter((s) => s.tokens > from && s.tokens <= to);
      return `  ${label.padEnd(12)} ${String(of.length).padStart(7)} switches  ${tokensText(sum(of, (s) => s.write)).padStart(8)} tokens  ${usdText(usdOf(of)).padStart(10)}`;
    }),
  ];
}

export async function costDoctor({ dirs, days = 30, window = 300_000, now = Date.now() }) {
  const since = now - days * 86_400_000;
  const files = transcripts(dirs, since);
  const seen = new Set();
  const compactions = [];
  const chains = [];
  for (const [path, subagent] of files) {
    const requests = await readChain(path, seen, compactions, since);
    if (requests.length) chains.push({ subagent, requests });
  }
  const { requests, expired, switches } = measure(chains, since);
  if (!requests.length) return `Cost doctor: no requests in the last ${days} days.`;

  const main = requests.filter((r) => !r.subagent);
  const unpriced = requests.filter((r) => !r.cost);
  const [first, last] = requests.reduce(
    ([low, high], r) => [Math.min(low, r.at), Math.max(high, r.at)],
    [Number.POSITIVE_INFINITY, 0],
  );
  const all = usdOf(requests);
  const advice = [];
  const sections = [
    contextSection(main, compactions, window, advice),
    expirySection(expired, all, advice),
    switchSection(switches, usdOf(main), advice),
  ];
  return [
    'Cost doctor: an estimate at list price from local transcripts, not a bill. Input cost only, standard speed.',
    `${requests.length} requests (${requests.length - main.length} by subagents) from ${new Date(first).toISOString()} to ${new Date(last).toISOString()}.`,
    `Input cost ${usdText(all)}: main thread ${usdText(usdOf(main))}, subagents ${usdText(all - usdOf(main))}.`,
    ...(unpriced.length
      ? [
          `${unpriced.length} requests (${percent(
            sum(unpriced, (r) => r.tokens),
            sum(requests, (r) => r.tokens),
          )} of prompt tokens) ran on models with no list price here: counted, but in no dollar figure or share.`,
        ]
      : []),
    ...sections.flatMap((lines) => ['', ...lines]),
    '',
    'Advice',
    ...(advice.length ? advice.map((line) => `  - ${line}`) : ['  No change advised from these findings.']),
  ].join('\n');
}

async function main(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { days: { type: 'string', default: '30' }, window: { type: 'string', default: '300000' } },
  });
  const [days, window] = [Number(values.days), Number(values.window)];
  if (!(days > 0)) throw new Error(`--days must be a positive number\n${USAGE}`);
  // Claude Code accepts no smaller compaction window.
  if (!(window >= 100_000)) throw new Error(`--window must be 100000 or more\n${USAGE}`);
  console.log(await costDoctor({ dirs: positionals.length ? positionals : defaultDirs(), days, window }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
