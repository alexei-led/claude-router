#!/usr/bin/env node
// Cache economics of real Claude Code sessions. Reads transcript JSONL files only and prints aggregate rows:
// no path, session ID or prompt text. See README.md for the definitions and the columns.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const DAY_MS = 864e5;
const MIN_PROMPT = 2000;
// A continuation keeps at least this share of the previous prompt; a hit reads at least HIT of it, a miss less than MISS.
const KEEP = 0.9;
const HIT = 0.8;
const MISS = 0.2;
// Cache lookback of the API: a return hits the cache only this many requests away or fewer.
const LOOKBACK_REQUESTS = 6;
// Public list prices only: input USD per MTok, then cache read as a share of input. Other models are not priced.
const PRICE = {
  'claude-opus-5-6': [4, 0.05],
  'claude-sonnet-5-6': [2, 0.05],
  'claude-haiku-5-5': [0.1, 0.1],
  'claude-fable-5-2': [8, 0.025],
  'claude-fable-5-1': [10, 0.025],
};
const WRITE_5M = 1.25;
const WRITE_1H = 2;

const GAPS = ['<1m', '1-5m', '5-15m', '15-60m', '1-3h', '>3h'];
const STEPS = ['<=6', '7-20', '>20'];
const RETURN_GAPS = ['<5m', '5-60m', '>60m'];

const gapBucket = (min) =>
  min < 1 ? '<1m' : min < 5 ? '1-5m' : min < 15 ? '5-15m' : min < 60 ? '15-60m' : min < 180 ? '1-3h' : '>3h';
const stepBucket = (n) => (n <= 6 ? '<=6' : n <= 20 ? '7-20' : '>20');
const returnGap = (min) => (min < 5 ? '<5m' : min < 60 ? '5-60m' : '>60m');
const normModel = (m) => m.replace(/-\d{8}$/, '');
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : '-');
const mtok = (n) => (n / 1e6).toFixed(1);

export function* transcriptFiles(dir, { sinceMs, subagents }) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (subagents || e.name !== 'subagents') yield* transcriptFiles(p, { sinceMs, subagents });
    } else if (e.name.endsWith('.jsonl') && fs.statSync(p).mtimeMs >= sinceMs) yield p;
  }
}

async function* jsonLines(file, needle) {
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Number.POSITIVE_INFINITY });
  for await (const line of rl) {
    if (!line.includes(needle)) continue;
    try {
      yield JSON.parse(line);
    } catch {
      // A line cut by a crash is not a record.
    }
  }
}

// One request: the first record of a message ID, with its prompt split by cache role.
function requestOf(j, sinceMs) {
  const m = j.message;
  const u = m?.usage;
  if (j.type !== 'assistant' || !m?.id || !u || !m.model || m.model === '<synthetic>') return null;
  const at = Date.parse(j.timestamp);
  if (!(at >= sinceMs)) return null;
  const read = u.cache_read_input_tokens ?? 0;
  const write = u.cache_creation_input_tokens ?? 0;
  const input = u.input_tokens ?? 0;
  const c = u.cache_creation ?? {};
  const w1h = c.ephemeral_1h_input_tokens ?? 0;
  const w5m = c.ephemeral_5m_input_tokens ?? 0;
  return {
    id: m.id,
    model: m.model,
    at,
    read,
    write,
    input,
    output: u.output_tokens ?? 0,
    prompt: read + write + input,
    ttl: w1h > 0 ? '1h' : w5m > 0 ? '5m' : null,
    w1h,
    w5m,
    stop: m.stop_reason ?? null,
    sidechain: Boolean(j.isSidechain),
    agent: j.agentId ?? '',
  };
}

// A streamed message is written to the transcript several times under one ID; stop_reason is only set on the last.
// `keep` picks the first or the last record of each ID.
export async function requestsOf(file, sinceMs, needle = 'input_tokens', keep = 'first') {
  const byId = new Map();
  for await (const j of jsonLines(file, needle)) {
    const r = requestOf(j, sinceMs);
    if (!r || (keep === 'first' && byId.has(r.id))) continue;
    byId.set(r.id, r);
  }
  return [...byId.values()];
}

// Verdict of a request against the prompt it should have continued: 'hit', 'miss' or null (partial read).
const verdict = (r, prev) => (r.read >= HIT * prev.prompt ? 'hit' : r.read < MISS * prev.prompt ? 'miss' : null);

const tally = (obj, key, kind) => {
  obj[key] ??= { n: 0, hit: 0, miss: 0 };
  obj[key].n += 1;
  if (kind) obj[key][kind] += 1;
};
const cell = (o) => (o ? `${o.hit}/${o.n}${o.miss ? ` m${o.miss}` : ''}` : '');

export async function providers(roots, sinceMs, out) {
  const stats = new Map();
  const of = (model) => {
    if (!stats.has(model)) {
      stats.set(model, {
        n: 0,
        prompt: 0,
        read: 0,
        write: 0,
        input: 0,
        equalIW: 0,
        cont: {},
        ret: {},
        profiles: new Set(),
      });
    }
    return stats.get(model);
  };
  for (const [rootIndex, root] of roots.entries()) {
    // Profiles are named by position, so the output carries no directory name.
    const profile = `p${rootIndex + 1}`;
    for (const file of transcriptFiles(root, { sinceMs, subagents: true })) {
      const chains = new Map();
      for (const r of await requestsOf(file, 0)) {
        const model = normModel(r.model);
        const s = of(model);
        s.profiles.add(profile);
        s.n += 1;
        s.read += r.read;
        s.write += r.write;
        s.input += r.input;
        s.prompt += r.prompt;
        if (r.input > 0 && r.input === r.write) s.equalIW += 1;
        const key = r.sidechain ? `side:${r.agent}` : 'main';
        if (!chains.has(key)) chains.set(key, []);
        chains.get(key).push({ model, at: r.at, read: r.read, prompt: r.prompt });
      }
      for (const [key, reqs] of chains) {
        const last = new Map();
        for (let i = 0; i < reqs.length; i += 1) {
          const r = reqs[i];
          if (i > 0 && reqs[i - 1].model === r.model) {
            const prev = reqs[i - 1];
            if (prev.prompt > MIN_PROMPT && r.prompt >= prev.prompt * KEEP) {
              tally(of(r.model).cont, gapBucket((r.at - prev.at) / 6e4), verdict(r, prev));
            }
          } else if (i > 0 && key === 'main' && last.has(r.model)) {
            const prev = last.get(r.model);
            if (prev.prompt > MIN_PROMPT && r.prompt >= prev.prompt * KEEP) {
              const away = i - prev.index - 1;
              tally(of(r.model).ret, `${stepBucket(away)} ${returnGap((r.at - prev.at) / 6e4)}`, verdict(r, prev));
            }
          }
          last.set(r.model, { ...r, index: i });
        }
      }
    }
  }
  const rows = [...stats].filter(([, s]) => s.n >= 30).sort((a, b) => b[1].n - a[1].n);
  out('model | profiles | requests | MTok | read% | write% | uncached% | input==write');
  for (const [model, s] of rows) {
    out(
      `${model} | ${[...s.profiles].join(',')} | ${s.n} | ${mtok(s.prompt)} | ${pct(s.read, s.prompt)} | ${pct(s.write, s.prompt)} | ${pct(s.input, s.prompt)} | ${pct(s.equalIW, s.n)}`,
    );
  }
  out('\nContinuations on the same model, hits/total (m = misses) by gap');
  out(`model | ${GAPS.join(' | ')}`);
  for (const [model, s] of rows) out(`${model} | ${GAPS.map((g) => cell(s.cont[g])).join(' | ')}`);
  out('\nReturns to a model on the main chain, hits/total by requests away and gap');
  const keys = STEPS.flatMap((st) => RETURN_GAPS.map((g) => `${st} ${g}`));
  out(`model | ${keys.join(' | ')}`);
  for (const [model, s] of rows) {
    if (Object.keys(s.ret).length) out(`${model} | ${keys.map((k) => cell(s.ret[k])).join(' | ')}`);
  }
}

// Every main-chain return to a model (A, other models, A): compare the first read back on A with A's earlier prompt.
export async function returns(roots, sinceMs, out) {
  const found = [];
  let sessions = 0;
  let switches = 0;
  for (const root of roots) {
    for (const file of transcriptFiles(root, { sinceMs, subagents: true })) {
      const reqs = (await requestsOf(file, 0, 'cache_read_input_tokens')).filter((r) => !r.sidechain);
      if (reqs.length < 3) continue;
      sessions += 1;
      const last = new Map();
      for (let i = 0; i < reqs.length; i += 1) {
        const r = reqs[i];
        if (i > 0 && reqs[i - 1].model !== r.model) {
          switches += 1;
          const prev = last.get(r.model);
          if (prev && r.prompt >= prev.prompt * KEEP) {
            found.push({
              model: normModel(r.model),
              gapMin: (r.at - prev.at) / 6e4,
              steps: i - prev.index - 1,
              oldPrompt: prev.prompt,
              read: r.read,
              oldTtl: prev.ttl,
              ttl: r.ttl ?? prev.ttl,
            });
          }
        }
        last.set(r.model, { prompt: r.prompt, at: r.at, index: i, ttl: r.ttl ?? last.get(r.model)?.ttl ?? null });
      }
    }
  }
  const kind = (x) => (x.read >= KEEP * x.oldPrompt ? 'old prefix read' : x.read > 0 ? 'partial read' : 'no read');
  const gapKey = (x) => `gap ${returnGap(x.gapMin)}`;
  const stepKey = (x) => `away ${stepBucket(x.steps)} req`;
  const table = {};
  const lostMTok = (x) => Math.max(0, x.oldPrompt - x.read) / 1e6;
  for (const x of found) {
    const key = `${gapKey(x)} | ${stepKey(x)}`;
    table[key] ??= {
      n: 0,
      'old prefix read': 0,
      'partial read': 0,
      'no read': 0,
      rewrittenMTok: 0,
    };
    const t = table[key];
    t.n += 1;
    t[kind(x)] += 1;
    if (kind(x) !== 'old prefix read') t.rewrittenMTok += lostMTok(x);
  }
  out(JSON.stringify({ sessions, switches, returns: found.length }));
  const models = {};
  for (const x of found) models[x.model] = (models[x.model] ?? 0) + 1;
  out(JSON.stringify(models));
  for (const [k, v] of Object.entries(table).sort()) {
    out(`${k.padEnd(32)} ${JSON.stringify({ ...v, rewrittenMTok: +v.rewrittenMTok.toFixed(2) })}`);
  }
  // Cost of the lost prefix at list price: why it was lost (back within the TTL of the old write, or after it expired).
  const causes = {};
  const partial = [];
  for (const x of found) {
    const p = PRICE[x.model];
    if (!p || kind(x) === 'old prefix read') continue;
    const life = x.oldTtl === '1h' ? 60 : 5;
    const cause = x.gapMin < life ? 'lookback (within TTL)' : 'expired';
    const writePrice = p[0] * (x.ttl === '1h' ? WRITE_1H : WRITE_5M);
    const lost = Math.max(0, x.oldPrompt - x.read);
    causes[cause] ??= { n: 0, MTok: 0, usd: 0, byTtl: {} };
    const c = causes[cause];
    c.n += 1;
    c.MTok += lost / 1e6;
    c.usd += (lost * (writePrice - p[0] * p[1])) / 1e6;
    c.byTtl[x.oldTtl ?? '?'] = (c.byTtl[x.oldTtl ?? '?'] ?? 0) + 1;
    if (kind(x) === 'partial read') partial.push(x.read);
  }
  for (const [k, v] of Object.entries(causes)) {
    out(`${k.padEnd(24)} ${JSON.stringify({ ...v, MTok: +v.MTok.toFixed(2), usd: +v.usd.toFixed(2) })}`);
  }
  partial.sort((a, b) => a - b);
  const q = (f) => partial[Math.floor(partial.length * f)];
  out(`partial read tokens p25/p50/p75: ${q(0.25)} ${q(0.5)} ${q(0.75)}`);
  const ttls = {};
  for (const x of found) ttls[x.oldTtl ?? '?'] = (ttls[x.oldTtl ?? '?'] ?? 0) + 1;
  out(`TTL of the left model: ${JSON.stringify(ttls)}`);
  const hitByTtl = {};
  for (const x of found.filter((y) => y.gapMin >= 5 && y.gapMin < 60 && y.steps <= LOOKBACK_REQUESTS)) {
    const k = `${x.oldTtl}:${kind(x)}`;
    hitByTtl[k] = (hitByTtl[k] ?? 0) + 1;
  }
  out(`5-60m, <=${LOOKBACK_REQUESTS} away: ${JSON.stringify(hitByTtl)}`);
}

// Prices only cache reads and writes of the main chain, per model chain (output and the uncached tail are the same
// under every policy). The oracle picks the cheapest TTL per request with the future known and no pings, under the API
// mixing rule: a 5m hit does not count when the request carries a 1h breakpoint after it, so moving a prefix from 5m
// to 1h writes all of it at 1h.
export async function ttl(roots, sinceMs, out) {
  const LIFE = { 5: 5, 60: 60 };
  const WM = { 5: WRITE_5M, 60: WRITE_1H };
  let oracleUsd = 0;
  let base1h = 0;
  const counts = { '5m': 0, '1h': 0 };
  for (const root of roots) {
    for (const file of transcriptFiles(root, { sinceMs, subagents: false })) {
      const reqs = (await requestsOf(file, sinceMs, 'cache_read_input_tokens'))
        .filter((r) => !r.sidechain && PRICE[r.model])
        .sort((a, b) => a.at - b.at);
      const byModel = new Map();
      reqs.forEach((r, i) => {
        if (!byModel.has(r.model)) byModel.set(r.model, []);
        byModel.get(r.model).push({ ...r, i });
      });
      for (const [model, chain] of byModel) {
        const [inp, rr] = PRICE[model];
        let best = { 5: WM[5] * chain[0].prompt, 60: WM[60] * chain[0].prompt };
        let route = { 5: ['5m'], 60: ['1h'] };
        let only1h = WM[60] * chain[0].prompt;
        for (let k = 1; k < chain.length; k += 1) {
          const [prev, cur] = [chain[k - 1], chain[k]];
          const gap = (cur.at - prev.at) / 6e4;
          const away = cur.i - prev.i - 1;
          const broken = cur.prompt < prev.prompt * KEEP || away > LOOKBACK_REQUESTS;
          const step = (from, to) => {
            if (broken || gap > LIFE[from]) return WM[to] * cur.prompt;
            if (to === 60 && from === 5) return WM[60] * cur.prompt;
            return rr * prev.prompt + WM[to] * (cur.prompt - prev.prompt);
          };
          only1h += step(60, 60);
          const next = {};
          const nextRoute = {};
          for (const to of [5, 60]) {
            const [a, b] = [best[5] + step(5, to), best[60] + step(60, to)];
            next[to] = Math.min(a, b);
            nextRoute[to] = [...(a <= b ? route[5] : route[60]), to === 5 ? '5m' : '1h'];
          }
          best = next;
          route = nextRoute;
        }
        const end = best[5] <= best[60] ? 5 : 60;
        for (const c of route[end]) counts[c] += 1;
        oracleUsd += (inp * best[end]) / 1e6;
        base1h += (inp * only1h) / 1e6;
      }
    }
  }
  const delta = base1h ? (((oracleUsd - base1h) / base1h) * 100).toFixed(1) : '0.0';
  out(
    `1h everywhere $${base1h.toFixed(0)} | best TTL per request (oracle) $${oracleUsd.toFixed(0)} = ${delta}% | requests written 5m/1h: ${counts['5m']}/${counts['1h']}`,
  );
}

// Main-chain pauses over 5 minutes, by what the main agent did before them.
export async function waits(roots, sinceMs, out) {
  const KINDS = ['sub', 'tool', 'human', 'unknown'];
  const res = { '5-60m': {}, '>60m': {} };
  const times = async (file) => {
    const t = [];
    for await (const j of jsonLines(file, '"timestamp"')) {
      const at = Date.parse(j.timestamp);
      if (at >= sinceMs) t.push(at);
    }
    return t;
  };
  for (const root of roots) {
    for (const proj of fs.readdirSync(root)) {
      const pdir = path.join(root, proj);
      if (!fs.statSync(pdir).isDirectory()) continue;
      for (const f of fs.readdirSync(pdir)) {
        const transcript = path.join(pdir, f);
        if (!f.endsWith('.jsonl') || fs.statSync(transcript).mtimeMs < sinceMs) continue;
        const reqs = (await requestsOf(transcript, sinceMs, 'cache_', 'last')).filter(
          (r) => !r.sidechain && (r.read > 0 || r.write > 0),
        );
        reqs.sort((a, b) => a.at - b.at);
        if (reqs.length < 2) continue;
        const sdir = path.join(pdir, f.replace(/\.jsonl$/, ''), 'subagents');
        const spans = [];
        if (fs.existsSync(sdir)) {
          for (const s of fs.readdirSync(sdir)) {
            if (!s.endsWith('.jsonl')) continue;
            const t = await times(path.join(sdir, s));
            if (t.length) spans.push([Math.min(...t), Math.max(...t)]);
          }
        }
        for (let i = 1; i < reqs.length; i += 1) {
          const gap = (reqs[i].at - reqs[i - 1].at) / 6e4;
          if (gap < 5) continue;
          const bucket = gap < 60 ? '5-60m' : '>60m';
          // The main agent waited on its own subagents when one of them ended within 3 minutes before this request.
          const waited = spans.some(([s, e]) => s <= reqs[i].at && e >= reqs[i - 1].at && reqs[i].at - e <= 3 * 6e4);
          const stop = reqs[i - 1].stop;
          const kind = waited ? 'sub' : stop === 'tool_use' ? 'tool' : stop === 'end_turn' ? 'human' : 'unknown';
          const b = res[bucket];
          b[kind] = (b[kind] ?? 0) + 1;
          b[`${kind}Tok`] = (b[`${kind}Tok`] ?? 0) + reqs[i - 1].prompt / 1e6;
        }
      }
    }
  }
  for (const [k, v] of Object.entries(res)) {
    out(
      `${k.padEnd(6)} ${KINDS.map((c) => `${c}: ${v[c] ?? 0} pauses / ${(v[`${c}Tok`] ?? 0).toFixed(1)} MTok`).join(' | ')}`,
    );
  }
}

const COMMANDS = { providers, returns, ttl, waits };
const USAGE = `Usage: cache-economics.mjs <providers|returns|ttl|waits> [--days N] [projects dir ...]
Default: --days 30, ~/.claude/projects. Reads transcripts only, prints aggregate rows.`;

export async function main(argv, out = console.log) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { days: { type: 'string', default: '30' }, help: { type: 'boolean', short: 'h' } },
  });
  const [command, ...dirs] = positionals;
  if (values.help || !COMMANDS[command]) {
    out(USAGE);
    return values.help ? 0 : 2;
  }
  const days = Number(values.days);
  if (!(days > 0)) {
    out('--days must be a positive number');
    return 2;
  }
  const roots = (dirs.length ? dirs : [path.join(os.homedir(), '.claude', 'projects')]).map((d) => path.resolve(d));
  for (const root of roots) {
    if (!fs.existsSync(root)) {
      out(`No such directory: ${root}`);
      return 2;
    }
  }
  await COMMANDS[command](roots, Date.now() - days * DAY_MS, out);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
