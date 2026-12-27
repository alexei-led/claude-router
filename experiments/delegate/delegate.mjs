#!/usr/bin/env node
// Switch the main model for a hard turn, or keep it and give the step to a fresh subagent: the list cost of both, on
// the token counts of recorded turns. Prints aggregate rows only: no path, session ID or prompt text. See README.md.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { ratesAt } from '../../lib/cost.mjs';
import { listPrice } from '../../lib/prices.mjs';
import { requestsOf, transcriptFiles } from '../cache-economics/cache-economics.mjs';

const MODELS = {
  haiku: 'claude-haiku-5-5',
  sonnet: 'claude-sonnet-5-6',
  opus: 'claude-opus-5-6',
  fable: 'claude-fable-5-2',
};
const TTL_MS = { '5m': 300_000, '1h': 3_600_000 };
const WRITE = { '5m': 1.25, '1h': 2 };
// A prompt under this share of the one before it was compacted or cleared.
const KEEP = 0.9;
export const DEFAULTS = { brief: 1500, result: 1500, reread: 20_000 };

// USD of one request at the list price of `id`: cache read, cache write at `ttl`, plain input and output tokens.
// `write` is at the `ttl` lifetime, `hour` an hour-long write of the same request: one prompt, so one long-context rate.
function usd(id, ttl, at, { read = 0, write = 0, hour = 0, input = 0, output = 0 }) {
  const rate = ratesAt(listPrice(id), read + write + hour + input, at);
  const written = WRITE[ttl] * write + WRITE['1h'] * hour;
  return (rate.cacheRead * read + rate.input * (written + input) + rate.output * output) / 1e6;
}

// One request that continues a cache of `cached` tokens: a read plus the write of what is new, or a full write when the
// cache is gone.
const next = (cached, prompt, warm) =>
  warm ? { read: Math.min(cached, prompt), write: Math.max(0, prompt - cached) } : { write: prompt };

// A recorded hard turn: requests on the strong family between two requests on the base family, inside one user turn
// (none but the last ends a turn) and with no compaction.
export function episodesOf(requests, base, strong) {
  const chat = requests.filter((r) => !r.sidechain);
  const found = [];
  for (let i = 1; i < chat.length; i += 1) {
    if (!(chat[i - 1].model.includes(base) && chat[i].model.includes(strong))) continue;
    let end = i;
    while (end < chat.length && chat[end].model.includes(strong)) end += 1;
    const back = chat[end];
    if (!back?.model.includes(base)) continue;
    if (chat.slice(i, end - 1).some((r) => r.stop === 'end_turn')) continue;
    const chain = chat.slice(i - 1, end + 1);
    if (chain.some((r, k) => k > 0 && r.prompt < chain[k - 1].prompt * KEEP)) continue;
    // Main requests after the return, up to the next compaction.
    let later = 0;
    for (let k = end + 1; k < chat.length && chat[k].prompt >= chat[k - 1].prompt * KEEP; k += 1) later += 1;
    // A request that only read its cache names no TTL: take the last one the base model wrote.
    const ttl = chat.slice(0, i).findLast((r) => r.ttl && r.model.includes(base))?.ttl ?? '5m';
    found.push({ before: chat[i - 1], turn: chat.slice(i, end), back, later, ttl });
  }
  return found;
}

// Both arms of one episode. Each ends with the first request back on the base model, so both cover the same work. The
// switch arm is what happened, priced from the transcript's counters; only the delegate arm is modeled.
export function compare({ before, turn, back, later, ttl }, { base, strong, start, brief, result, reread }) {
  const [cheap, hard] = [MODELS[base], MODELS[strong]];
  const context = before.prompt + before.output;
  const added = Math.max(0, turn[0].prompt - context);
  const within = (from, to, life) => to.at - from.at < TTL_MS[life];

  const recorded = (r, id, output) =>
    usd(id, '5m', r.at, { read: r.read, input: r.input, write: r.write - r.w1h, hour: r.w1h, output });
  // The return request's output is the next turn's work, so neither arm counts it.
  const switched = turn.reduce((sum, r) => sum + recorded(r, hard, r.output), recorded(back, cheap, 0));

  const last = turn.at(-1);
  // The main model writes the brief, then waits for the subagent with its cache untouched.
  const spawn = next(context, context + added, within(before, turn[0], ttl));
  let delegated = usd(cheap, ttl, turn[0].at, { ...spawn, output: brief });
  let prev = null;
  for (const r of turn) {
    const prompt = start + reread + r.prompt - turn[0].prompt;
    const tokens = prev ? next(prev.cached, prompt, within(prev, r, '5m')) : { write: prompt };
    delegated += usd(hard, '5m', r.at, { ...tokens, output: r.output });
    prev = { at: r.at, cached: prompt };
  }
  // The result comes back, and the main model passes the answer on.
  const sent = context + added;
  const answered = sent + brief + result;
  delegated += usd(cheap, ttl, last.at, { ...next(sent, answered, within(turn[0], last, ttl)), output: result });
  const fresh = Math.max(0, back.prompt - last.prompt - last.output);
  const resumed = answered + result + fresh;
  delegated += usd(cheap, ttl, back.at, next(answered, resumed, within(last, back, ttl)));

  // The delegated main context stays smaller, which every later request reads less of.
  const smaller = Math.max(0, back.prompt - resumed);
  const carried = (later * smaller * ratesAt(listPrice(cheap), resumed, back.at).cacheRead) / 1e6;

  return { context, requests: turn.length, switched, delegated, carried };
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[Math.floor((s.length - 1) / 2)] + s[Math.ceil((s.length - 1) / 2)]) / 2 : null;
};
const total = (xs) => xs.reduce((a, b) => a + b, 0);
const thousands = (n) => (n === null ? '-' : `${Math.round(n / 1000)}k`);
const pct = (n) => (n === null ? '-' : `${Math.round(100 * n)}%`);

// Every episode under `roots`, and the first prompt of every fresh subagent there. A fork reads most of its first
// prompt from the parent's cache; it starts with the parent's context, so it says nothing about a fresh start.
async function load(roots, sinceMs, { base, strong }) {
  const episodes = new Map();
  const starts = [];
  for (const root of roots) {
    for (const file of transcriptFiles(root, { sinceMs, subagents: true })) {
      const requests = await requestsOf(file, sinceMs, 'input_tokens', 'last');
      const agents = new Set();
      for (const r of requests) {
        if (!r.sidechain || agents.has(r.agent)) continue;
        agents.add(r.agent);
        if (r.read < r.prompt / 2) starts.push(r.prompt);
      }
      // A resumed session copies its history, so one turn can be in several files.
      for (const e of episodesOf(requests, base, strong)) episodes.set(e.turn[0].id, e);
    }
  }
  return { episodes: [...episodes.values()], start: median(starts) };
}

function report(episodes, options, out) {
  // The drop rule's case: the brief and the files read again come to half of the main context.
  const rows = episodes.map((e) => {
    const c = compare(e, options);
    return { ...c, half: compare(e, { ...options, reread: c.context / 2 }) };
  });
  out(`switch: ${options.base} -> ${options.strong} -> ${options.base}; delegate: stay on ${options.base}`);
  out(
    `subagent start ${thousands(options.start)} + extra ${thousands(options.reread)}, brief ${options.brief}, result ${options.result} tokens`,
  );
  out('requests | turns | context p50 | delegate cheaper | delegate/switch | with carry | cheaper at extra=context/2');
  const groups = [
    ['1-6', (n) => n <= 6],
    ['7-20', (n) => n > 6 && n <= 20],
    ['>20', (n) => n > 20],
    ['all', () => true],
  ];
  for (const [name, has] of groups) {
    const g = rows.filter((r) => has(r.requests));
    if (!g.length) continue;
    const sum = (key) => total(g.map((r) => r[key]));
    out(
      [
        name,
        g.length,
        thousands(median(g.map((r) => r.context))),
        pct(g.filter((r) => r.delegated < r.switched).length / g.length),
        pct(sum('delegated') / sum('switched')),
        pct((sum('delegated') - sum('carried')) / sum('switched')),
        pct(g.filter((r) => r.half.delegated < r.half.switched).length / g.length),
      ].join(' | '),
    );
  }
}

const USAGE = `Usage: delegate.mjs [--days N] [--base sonnet] [--strong opus] [--start T] [--brief T] [--result T]
       [--reread T] [projects dir ...]
Default: --days 30, ~/.claude/projects. Reads transcripts only, prints aggregate rows.`;

export async function main(argv, out = console.log) {
  const text = { type: 'string' };
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      days: { ...text, default: '30' },
      base: { ...text, default: 'sonnet' },
      strong: { ...text, default: 'opus' },
      start: text,
      brief: text,
      result: text,
      reread: text,
      help: { type: 'boolean', short: 'h' },
    },
  });
  const { base, strong } = values;
  const numbers = Object.entries({ days: values.days, start: values.start, ...DEFAULTS }).map(([name, fallback]) => [
    name,
    values[name] ?? fallback,
  ]);
  const bad = numbers.find(([, v]) => v !== undefined && !(Number(v) >= 0));
  if (values.help || !MODELS[base] || !MODELS[strong] || bad) {
    out(bad ? `--${bad[0]} must be a number of 0 or more\n${USAGE}` : USAGE);
    return values.help ? 0 : 2;
  }
  const given = Object.fromEntries(numbers.filter(([, v]) => v !== undefined).map(([name, v]) => [name, Number(v)]));
  const roots = (positionals.length ? positionals : [path.join(os.homedir(), '.claude', 'projects')]).map((d) =>
    path.resolve(d),
  );
  const missing = roots.find((root) => !fs.existsSync(root));
  if (missing) {
    out(`No such directory: ${missing}`);
    return 2;
  }
  const loaded = await load(roots, Date.now() - given.days * 864e5, { base, strong });
  if (!loaded.episodes.length) {
    out(`No ${base} -> ${strong} -> ${base} turn found.`);
    return 0;
  }
  const start = given.start ?? loaded.start;
  if (start === null) {
    out(`No fresh subagent to measure a start size from: pass --start.`);
    return 2;
  }
  report(loaded.episodes, { ...given, base, strong, start }, out);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
