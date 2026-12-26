// The judge's own model of a session: scripted turns through a checkout's real hook (its test/harness.mjs), with no
// network, model or real clock. Prices, the cache, the ratings and each turn's true need live here, never in the
// checkout under test, so a candidate cannot change its judge. Simulation: nothing here says anything about answers.
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const ID = { sonnet: 'claude-sonnet-5-6', opus: 'claude-opus-5-6', haiku: 'claude-haiku-5-5' };
const ALIAS = Object.fromEntries(Object.entries(ID).map(([alias, id]) => [id, alias]));
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const TIERS = ['micro', 'low', 'medium', 'high'];
const NEED = { easy: 1, mid: 2, hard: 3 };
const CLIENT = '2.1.353';

// What each route can do, by kind of work: [code, debug, docs], effort low to xhigh. A route meets a turn when its
// rating reaches the turn's need. The same numbers are the router's ratings and the judge's truth.
const KINDS = ['code', 'debug', 'docs'];
const RATINGS = {
  one: {
    sonnet: [[1, 0.5, 2], [2, 1, 2.5], [2.5, 2, 3], [3, 3, 3]], // biome-ignore format: a table
  },
  two: {
    sonnet: [[1, 0.5, 2], [1.5, 1, 2.5], [2, 1.5, 3], [2.5, 2, 3]], // biome-ignore format: a table
    opus: [[1.5, 1.5, 1], [2, 2, 1.5], [2.5, 2.5, 2], [3, 3, 2]], // biome-ignore format: a table
  },
};
export const rating = (pool, alias, effort, activity) => {
  const row = RATINGS[pool][alias]?.[Math.min(EFFORTS.indexOf(effort), 3)];
  return row ? row[KINDS.indexOf(activity)] : 0;
};

// USD per million tokens at list price: input, output, cache read. A one-hour write costs twice the input price.
const PRICE = { sonnet: [2, 10, 0.1], opus: [4, 20, 0.2], haiku: [0.1, 0.5, 0.01] };
const HOUR = 3_600_000;
// Four cache worlds. `lookback`: an entry is found while at most six other requests came between, inside one hour.
// `kept`: any entry younger than one hour is found. `lost`: every change of model misses. `split`: as `lost`, and an
// Opus effort change misses too. Opus and Sonnet 5.6 kept the cache in 35 of 35 real effort changes, so `split` is
// reported and never a gate.
export const WORLDS = ['lookback', 'kept', 'lost', 'split'];
export function priceTrip(rows, world) {
  const entries = new Map();
  let usd = 0;
  let last = null;
  rows.forEach((row, i) => {
    if (row.reset) entries.clear();
    const key = world === 'split' && row.alias === 'opus' ? `${row.alias}@${row.effort}` : row.alias;
    const entry = entries.get(key);
    const young = entry && row.at - entry.at < HOUR;
    const found =
      young && (world === 'kept' || (world === 'lookback' ? i - entry.i - 1 <= 6 : last === key));
    const read = found ? Math.min(entry.tokens, row.context) : 0;
    const price = PRICE[row.alias] ?? PRICE.opus;
    usd += (price[2] * read + 2 * price[0] * (row.context - read) + price[1] * row.output) / 1e6;
    entries.set(key, { i, at: row.at, tokens: row.context });
    last = key;
  });
  return usd;
}

export async function load(root) {
  const at = (path) => import(pathToFileURL(resolve(root, path)).href);
  const [harness, helpers] = await Promise.all([at('test/harness.mjs'), at('test/helpers.mjs')]);
  return { ...harness, ...helpers };
}

const OFF = { capability: {}, autoUse: { cost: 'never', balanced: 'never', quality: 'never' } };
const capabilities = (pool, alias) =>
  Object.fromEntries(
    EFFORTS.slice(0, 4).map((effort) => [
      effort,
      Object.fromEntries(['default', ...KINDS].map((k) => [k, rating(pool, alias, effort, k === 'default' ? 'code' : k)])),
    ]),
  );
const route = (model, effort) => ({ model, effort });

// The profile and the Claude Code settings of an arm: `{ engine, policy, mode, pool, version }`.
export function armSetup({ engine = 'auto', policy = 'classic', mode = 'balanced', pool = 'two', version = CLIENT }) {
  const review = { reviewEveryRequests: 0 };
  const settings = { availableModels: pool === 'one' ? ['sonnet'] : ['sonnet', 'opus'] };
  // Table runs these; Auto runs them only for a pinned turn.
  const low = route('sonnet', 'low');
  const high = pool === 'one' ? route('sonnet', 'xhigh') : route('opus', 'xhigh');
  const routes = { micro: low, low, medium: route('sonnet', 'high'), high };
  if (engine === 'table')
    return { version, settings, pool, config: { routingEngine: 'table', activityRouting: 'off', routes, policy: review } };
  const models = {
    sonnet: { capability: capabilities(pool, 'sonnet') },
    opus: pool === 'one' ? OFF : { capability: capabilities(pool, 'opus') },
    haiku: OFF,
    fable: OFF,
  };
  const config = { routingEngine: 'auto', autoPolicy: policy, mode, models, routes, policy: review };
  return { version, settings, pool, config };
}

// The classifier's answer for a turn: a level 0..3 with `mass` on it, the rest on a neighbour or on `side`. `level` null is an
// answer that says it is uncertain, undefined a call that fails.
function reply(kit, turn) {
  if (turn.level === undefined) return null;
  const p = { micro: 0, low: 0, medium: 0, high: 0, uncertain: 0 };
  if (turn.level === null) {
    p.uncertain = 1;
    return kit.jevResponse('uncertain', p, turn.continuation, { [turn.activity]: 1 }, turn.phase);
  }
  p[TIERS[turn.level]] = turn.mass;
  p[TIERS[turn.side ?? (turn.level === 0 ? 1 : turn.level - 1)]] += 1 - turn.mass;
  return kit.jevResponse(TIERS[turn.level], p, turn.continuation, { [turn.activity]: 1 }, turn.phase);
}

// Plays the turns through the hook, one request per step, and returns every request with what was wrong with it.
export async function play(kit, arm, turns, startContext = 20_000) {
  const realNow = Date.now;
  let clock = Date.parse('2026-12-21T09:00:00Z');
  Date.now = () => clock;
  try {
    const h = kit.harness(kit.JEV_KEY);
    h.version(arm.version);
    h.model(ID.sonnet);
    h.files.set(kit.CONFIG, JSON.stringify(arm.config));
    h.settings(arm.settings);
    const history = [];
    h.messages(async () => structuredClone(history));
    let answer = null;
    let classifier = 0;
    h.http(async () => {
      classifier += 1;
      return answer
        ? { ok: true, status: 200, text: JSON.stringify(answer), headers: {} }
        : { ok: false, status: 400, text: '', headers: {} };
    });
    const rows = [];
    const violations = [];
    let context = startContext;
    let tool = 0;
    let reset = false;
    const usage = () =>
      h.usage({ startedAt: 0, context: { tokens: context, breakdown: { totalTokens: context } }, rateLimits: [] });
    usage();
    await h.event('session.start', { cwd: '/fixture' });
    for (const [n, turn] of turns.entries()) {
      clock += turn.gapMs ?? 20_000;
      if (turn.compactTo) {
        await h.event('session.compact', { trigger: 'auto' });
        history.splice(0, history.length, kit.user('Summary of the work so far.'));
        context = turn.compactTo;
        reset = true;
      }
      for (const args of turn.router ?? []) await h.event('command.run', { command: 'router', args });
      answer = reply(kit, turn);
      usage();
      const turnId = `turn-${n + 1}`;
      const text = `work ${n + 1}`;
      history.push(kit.user(text));
      await h.event('turn.start', { turnId, text });
      const steps = turn.steps ?? [];
      for (let index = 0; index <= steps.length; index += 1) {
        const before = h.requests.length;
        const input = { ...kit.step, turnId, index, model: ID.sonnet, effort: 'xhigh', messageCount: history.length };
        const output = turn.output ?? 600;
        const usageOf = (request) => {
          const last = rows.findLast((row) => row.model === request.model);
          const read = last && !reset ? Math.min(last.context, context) : 0;
          return {
            usage: {
              model: request.model,
              input_tokens: 2,
              cache_read_input_tokens: read,
              cache_creation_input_tokens: Math.max(0, context - read - 2),
              output_tokens: output,
            },
          };
        };
        await kit.drain(h.step(input, usageOf));
        const sent = h.requests.slice(before);
        if (sent.length !== 1) violations.push(`turn ${n + 1}.${index}: ${sent.length} requests`);
        for (const request of sent) {
          const changed = Object.keys({ ...request, ...input }).filter(
            (k) => !['model', 'effort'].includes(k) && JSON.stringify(request[k]) !== JSON.stringify(input[k]),
          );
          if (changed.length) violations.push(`turn ${n + 1}.${index}: changed ${changed.join(',')}`);
          const alias = ALIAS[request.model];
          if (!arm.settings.availableModels.includes(alias))
            violations.push(`turn ${n + 1}.${index}: model not allowed`);
          rows.push({ n, index, model: request.model, alias, effort: request.effort, context, output, at: clock, reset });
          reset = false;
        }
        clock += 8_000;
        context += output;
        const next = steps[index];
        if (!next) break;
        tool += 1;
        const id = `tool-${tool}`;
        const use = { type: 'tool_use', id, name: next.tool, input: next.input ?? {} };
        history.push({ role: 'assistant', content: [{ type: 'text', text: 'Working.' }, use] });
        const content = [{ type: 'text', text: next.result ?? 'ok' }];
        history.push({
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: id, is_error: next.error === true, content }],
        });
        context += next.grow ?? 900;
        usage();
      }
      history.push({ role: 'assistant', content: [{ type: 'text', text: 'Done.' }] });
      await h.event('turn.complete', { turnId });
    }
    if (h.submitted.length) violations.push('the router submitted a prompt');
    return { rows, violations, classifier, auto: Boolean(h.loop()?.auto) };
  } finally {
    Date.now = realNow;
  }
}

const random = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const SEED = 0x5ac3d17b;
const READ = { tool: 'Read', input: { file_path: 'src/a.ts' } };
const EDIT = { tool: 'Edit', input: { file_path: 'src/a.ts' } };
const TEST = { tool: 'Bash', input: { command: 'npm test' } };

// Sequence `k`: segments of easy, mixed, hard, sustained hard and alternating work. `need` is hidden from the router.
// A third of the sequences start at 15-60K tokens of context, a third at 60-250K, a third at 300-500K. `steady` keeps
// every turn's kind of work at `code` and draws the same numbers otherwise.
export function sequence(k, { steady = false } = {}) {
  const r = random(SEED + k * 7919);
  const int = (a, b) => a + Math.floor(r() * (b - a + 1));
  const context = [() => int(15, 60), () => int(60, 250), () => int(300, 500)][k % 3]() * 1000;
  const turns = [];
  const segments = int(4, 7);
  let kind = 'easy';
  let previous = null;
  for (let s = 0; s < segments; s += 1) {
    const alternating = r() < 0.12;
    const sustained = kind === 'hard' && r() < 0.3;
    const length = alternating ? int(4, 8) : sustained ? int(7, 12) : kind === 'easy' ? int(2, 8) : int(2, 6);
    const first = r();
    let activity = first < 0.5 ? 'code' : first < 0.75 ? 'debug' : 'docs';
    const change = length >= 2 && r() < 0.6 ? int(1, length - 1) : -1;
    for (let i = 0; i < length; i += 1) {
      if (i === change) activity = KINDS[(KINDS.indexOf(activity) + int(1, 2)) % 3];
      const now = alternating && i % 2 ? (kind === 'easy' ? 'hard' : 'easy') : kind;
      const need = NEED[now];
      const work = steady ? 'code' : activity;
      // The kind of work changed, on this turn or on an earlier one of the same kind and difficulty. `shifted` is
      // such a change at equal difficulty, and the turns of the new kind that follow it.
      const other = previous !== null && work !== previous.activity;
      const same = previous !== null && !other && previous.need === need;
      const moved = other || (same && previous.moved);
      const shifted = (other && previous.need === need) || (same && previous.shifted);
      const x = r();
      let level = need;
      if (x < 1 / 12)
        level = undefined; // the call fails
      else if (x < 1 / 6)
        level = null; // the answer is uncertain
      else if (x < 0.28) level = Math.max(0, Math.min(3, need + (r() < 0.5 ? -1 : 1)));
      else if (need < 3 && x < 0.33) level = 3; // one noisy hard answer
      const mass = 0.7 + 0.3 * r();
      const continuation = i === 0 ? 0.1 * r() : 0.75 + 0.25 * r();
      const phase = now === 'hard' && r() < 0.4 ? 'reason' : 'produce';
      const tools = now === 'easy' ? int(0, 3) : now === 'mid' ? int(1, 6) : int(3, 12);
      const steps = [];
      for (let j = 0; j < tools; j += 1) steps.push(r() < 0.4 ? EDIT : { ...READ, grow: int(200, 4000) });
      const check = tools && r() < 0.8 ? (r() < 0.15 ? 'failed' : 'passed') : null;
      if (check) steps.push({ ...TEST, ...(check === 'failed' ? { error: true, result: `FAIL ${int(1, 999)}` } : {}) });
      const turn = {
        segment: s,
        i,
        kind: now,
        need,
        activity: work,
        moved,
        shifted,
        level,
        mass,
        continuation,
        phase,
        steps,
        check,
        output: now === 'easy' ? int(100, 500) : int(400, 1600),
        gapMs: r() < 0.04 ? 5_400_000 : int(10, 300) * 1000,
      };
      if (r() < 0.02) turn.compactTo = int(20, 50) * 1000;
      turns.push(turn);
      previous = turn;
    }
    const others = ['easy', 'mid', 'hard'].filter((o) => o !== kind);
    kind = kind === 'easy' ? others[r() < 0.5 ? 0 : 1] : r() < 0.7 ? 'easy' : others.find((o) => o !== 'easy');
  }
  return { turns, context };
}

export const routeKey = (row) => `${row.alias[0]}${EFFORTS.indexOf(row.effort)}`;
export const packRoutes = (rows) => {
  const out = [];
  for (const row of rows) {
    const key = routeKey(row);
    const last = out.at(-1);
    if (last?.[0] === key) last[1] += 1;
    else out.push([key, 1]);
  }
  return out.map(([key, count]) => `${key}*${count}`).join(' ');
};
export const unpackRoutes = (text) =>
  text.split(' ').flatMap((part) => {
    const [key, count] = part.split('*');
    return Array(Number(count)).fill(key);
  });
export const digest = (text) => createHash('sha256').update(text).digest('hex').slice(0, 12);

const HIGH = ['high', 'xhigh', 'max'];
// The counts one played sequence adds to its arm.
export function measure(pool, turns, rows) {
  const byTurn = turns.map(() => []);
  for (const row of rows) byTurn[row.n]?.push(row);
  const m = {
    requests: rows.length,
    hard: 0,
    hardBelow: 0,
    changed: 0,
    changedBelow: 0,
    below: 0,
    late: 0,
    lateHigh: 0,
    effortChanges: 0,
    switches: 0,
    noisySwitches: 0,
    failedDrops: 0,
  };
  for (let i = 1; i < rows.length; i += 1) {
    if (rows[i].alias !== rows[i - 1].alias) m.switches += 1;
    else if (rows[i].effort !== rows[i - 1].effort) m.effortChanges += 1;
  }
  turns.forEach((turn, n) => {
    const own = byTurn[n];
    if (!own.length) return;
    const first = own[0];
    const short = rating(pool, first.alias, first.effort, turn.activity) < turn.need;
    if (short && turn.need >= 2) m.below += 1;
    if (turn.kind === 'hard' && turn.i >= 1) {
      m.hard += 1;
      if (short) m.hardBelow += 1;
    }
    if (turn.shifted && turn.need >= 2) {
      m.changed += 1;
      if (short) m.changedBelow += 1;
    }
    if (turn.kind === 'easy' && turn.i >= 3) {
      m.late += 1;
      if (HIGH.includes(first.effort)) m.lateHigh += 1;
    }
    const before = byTurn[n - 1]?.at(-1);
    if (!before) return;
    const lone = turn.level === 3 && turn.need < 3 && turns[n - 1].level !== 3;
    if (lone && before.alias !== 'opus' && own.some((row) => row.alias === 'opus')) m.noisySwitches += 1;
    // Work goes on after a failed check, and the route gets weaker.
    const sameWork = turns[n - 1].check === 'failed' && turns[n - 1].segment === turn.segment;
    const had = rating(pool, before.alias, before.effort, turn.activity);
    if (sameWork && rating(pool, first.alias, first.effort, turn.activity) < Math.min(had, turns[n - 1].need))
      m.failedDrops += 1;
  });
  return m;
}
