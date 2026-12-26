import { requireFact as check, sonnet, opus } from './stage6-client.mjs';

export const limits = { requests: 3000, input: 400000000, output: 4000000, usd: 150, jev: 400, ms: 28800000 };
const validCount = (n) => Number.isSafeInteger(n) && n >= 0;
const fields = ['input', 'read', 'write', 'output'];
const sum = (rows, k) => rows.reduce((n, r) => n + r[k], 0);
// `models` defaults to the two the Stage 6 evidence was recorded on.
const allowed = (arm, id, models = { sonnet, opus }) =>
  id === models.sonnet || (['effort-first', 'session', 'episode'].includes(arm) && id === models.opus);

// A stream can emit several assistant fragments for one request. The final delta,
// not message_start or the last text fragment, contains the output counter.
export function observedRequests(events, arm, paired = false, models = undefined) {
  const requests = [],
    seen = new Set();
  let current = null;
  for (const event of events) {
    if (event.type !== 'stream_event') continue;
    const e = event.event;
    if (e.type === 'message_start') {
      const m = e.message;
      check(
        !current && typeof m.id === 'string' && m.id && !seen.has(m.id) && allowed(arm, m.model, models),
        'stream identity',
      );
      seen.add(m.id);
      current = { id: m.id, model: m.model, usage: { ...m.usage }, final: false };
    }
    if (e.type === 'message_delta') {
      check(current && (!paired || !current.final) && validCount(e.usage?.output_tokens), 'stream delta');
      Object.assign(current.usage, e.usage);
      current.final = true;
    }
    if (e.type === 'message_stop') {
      check(current?.final, 'missing final usage');
      const u = current.usage;
      const read = u.cache_read_input_tokens ?? (paired ? null : 0),
        write = u.cache_creation_input_tokens ?? (paired ? null : 0);
      check(
        [u.input_tokens, read, write, u.output_tokens, u.input_tokens + read + write].every(validCount),
        'stream tokens',
      );
      requests.push({
        model: current.model,
        input: u.input_tokens + read + write,
        read,
        write,
        output: u.output_tokens,
      });
      current = null;
    }
  }
  const replies = new Map(),
    fragments = new Map(),
    terminal = new Set();
  for (const e of events) {
    if (e.type !== 'assistant' || e.message?.model === '<synthetic>') continue;
    const { id, model } = e.message;
    check(!replies.has(id) || replies.get(id) === model, 'conflicting reply identity');
    if (paired) {
      // One assistant envelope per content block is normal. A repeated envelope or
      // a second terminal response is not another fragment of the same request.
      const ids = fragments.get(id) ?? new Set();
      if (ids.size)
        check(
          typeof e.uuid === 'string' && e.uuid && !ids.has(null) && !ids.has(e.uuid) && !terminal.has(id),
          'duplicate assistant fragment',
        );
      ids.add(typeof e.uuid === 'string' && e.uuid ? e.uuid : null);
      fragments.set(id, ids);
      if (e.message.stop_reason != null) terminal.add(id);
    }
    replies.set(id, model);
  }
  check(
    !current &&
      requests.length > 0 &&
      replies.size === requests.length &&
      [...seen].every((id, i) => replies.get(id) === requests[i].model),
    'unpaired reply',
  );
  if (!paired) return requests;
  return [...seen].map((id, i) => {
    const { model, input, read, write, output } = requests[i];
    return {
      id,
      replyId: id,
      model,
      replyModel: replies.get(id),
      final: true,
      usage: { input: input - read - write, cacheRead: read, cacheWrite: write, output },
    };
  });
}

export function usageOf(result, arm) {
  const out = { input: 0, read: 0, write: 0, output: 0, usd: 0 };
  for (const [model, r] of Object.entries(result.modelUsage ?? {})) {
    check(allowed(arm, model) && r.provider === 'firstParty' && r.costBasis === 'list', 'provider drift');
    const fresh = r.inputTokens,
      read = r.cacheReadInputTokens,
      short = r.cacheCreationEphemeral5mInputTokens,
      long = r.cacheCreationEphemeral1hInputTokens;
    check(
      [fresh, read, short, long, r.outputTokens].every(validCount) && short + long === r.cacheCreationInputTokens,
      'invalid token counters',
    );
    const price =
      ((model === sonnet ? 2 : 4) * (fresh + read * 0.05 + short * 1.25 + long * 2 + r.outputTokens * 5)) / 1e6;
    check(Number.isFinite(r.costUSD) && r.costUSD >= 0 && Math.abs(r.costUSD - price) < 1e-8, 'list price mismatch');
    out.input += fresh + read + short + long;
    out.read += read;
    out.write += short + long;
    out.output += r.outputTokens;
    out.usd += r.costUSD;
  }
  check(
    fields.every((k) => validCount(out[k])) &&
      out.usd > 0 &&
      Number.isFinite(result.total_cost_usd) &&
      Math.abs(out.usd - result.total_cost_usd) < 1e-8,
    'billing mismatch',
  );
  return out;
}

export function quota(events, last, now) {
  let reading = last;
  for (const e of events.filter((e) => e.type === 'rate_limit_event')) {
    const info = e.rate_limit_info;
    check(
      info?.isUsingOverage === false &&
        info.overageStatus !== 'allowed' &&
        ['allowed', 'allowed_warning'].includes(info.status),
      'subscription blocked',
    );
    const window = info.unifiedWindows;
    const reset = (stamp) => (typeof stamp === 'string' ? Date.parse(stamp) : stamp > 1e12 ? stamp : stamp * 1000);
    const fresh = {
      five: window?.five_hour?.utilization,
      week: window?.seven_day?.utilization,
      until: Math.min(reset(window?.five_hour?.resetsAt), reset(window?.seven_day?.resetsAt)),
      at: e.observedAt ?? now,
    };
    check(
      [fresh.five, fresh.week].every((n) => Number.isFinite(n) && n >= 0 && n <= 1) &&
        Number.isFinite(fresh.until) &&
        fresh.until > now,
      'unknown quota',
    );
    check(fresh.five < 0.85, 'five-hour quota stop');
    reading = fresh;
  }
  check(reading && reading.until > now && reading.at <= now, 'quota window changed');
  return reading;
}

// Prior consented spend survives a restart. Its last utilization reading cannot prove another window.
export function budget(turns, start, now, reserve = {}, newSession = false, carried = {}) {
  check(now >= start && now - start < limits.ms, 'time stop');
  for (const key of ['requests', 'input', 'output', 'usd', 'jev']) {
    const observed = key === 'requests' ? turns.reduce((n, t) => n + t.requests.length, 0) : sum(turns, key);
    check(
      Number.isFinite(observed) && observed >= 0 && observed + (carried[key] ?? 0) + (reserve[key] ?? 0) <= limits[key],
      key + ' limit',
    );
  }
  const rate = turns.at(-1)?.rate;
  if (turns.length) {
    check(rate && rate.five < 0.85 && rate.until > now, 'quota window expired');
    if (newSession) check(rate.five <= 0.5 && rate.week <= 0.6, 'quota guard');
  }
}

export function auditTools(events, denials) {
  check(!denials?.length, 'tool boundary');
  const executed = [],
    seen = new Set();
  let unavailable = 0;
  for (const [i, event] of events.entries()) {
    if (event.type !== 'assistant') continue;
    for (const tool of event.message.content.filter((c) => c.type === 'tool_use')) {
      if (['Read', 'Edit', 'Write', 'Glob', 'Grep', 'mcp__ledger__check'].includes(tool.name)) {
        executed.push(tool.name);
        continue;
      }
      // The client rejected a hallucinated operation name before dispatch. Never grant it,
      // and never accept an error from an executed command as proof of non-execution.
      check(
        /^mcp__ledger__[a-z]{1,32}$/.test(tool.name) &&
          typeof tool.id === 'string' &&
          tool.id.length > 0 &&
          !seen.has(tool.id),
        'tool boundary',
      );
      seen.add(tool.id);
      const replies = events
        .slice(i + 1)
        .filter((e) => e.type === 'user' && Array.isArray(e.message?.content))
        .flatMap((e) => e.message.content.filter((c) => c.type === 'tool_result' && c.tool_use_id === tool.id));
      check(
        replies.length === 1 &&
          replies[0].is_error === true &&
          replies[0].content === `<tool_use_error>Error: No such tool available: ${tool.name}</tool_use_error>`,
        'tool boundary',
      );
      unavailable++;
    }
  }
  return { executed, unavailable };
}

export function receipt({ arm, turn, ms, events, result, decisions, jev, previous, rate }) {
  const requests = observedRequests(events, arm);
  const total = usageOf(result, arm);
  const delta = Object.fromEntries(Object.entries(total).map(([k, n]) => [k, n - (previous?.[k] ?? 0)]));
  check(
    fields.every((k) => validCount(delta[k]) && delta[k] === sum(requests, k)),
    'stream and usage disagree',
  );
  check(!result.is_error && result.subtype === 'success' && delta.usd > 0 && delta.output > 0, 'inference failure');
  const { executed, unavailable } = auditTools(events, result.permission_denials);
  const d = decisions.at(-1);
  if (arm === 'native') check(!decisions.length && jev === 0, 'unexpected routing');
  else {
    check(
      decisions.length === turn &&
        d.mode === 'balanced' &&
        !d.pinned &&
        !d.keyword &&
        ['micro', 'low', 'medium', 'high', 'uncertain'].includes(d.classified),
      'missing route or advice',
    );
    check(
      d.route?.split('@').length === 2 &&
        d.route.startsWith(requests[0].model + '@') &&
        /@(low|medium|high|xhigh)$/.test(d.route) &&
        /^[a-z-]{1,48}$/.test(d.reason),
      'route mismatch',
    );
    check(jev >= 1 && jev <= 2, 'classifier count');
  }
  const entry = {
    turn,
    ms,
    ...delta,
    requests,
    rate: quota(events, rate, Date.now()),
    jev,
    tools: executed,
    unavailable,
    pair: d?.route ?? sonnet + '@xhigh',
    advice: d?.classified ?? null,
    reason: d?.reason ?? null,
  };
  return { entry, total };
}

export function repeatGate(block) {
  if (
    block.length !== 3 ||
    !['native', 'effort-first', 'session'].every((a) => block.some((r) => r.arm === a)) ||
    !block.every(
      (r) =>
        r.complete &&
        r.analysis?.complete &&
        r.grades?.length === 4 &&
        r.grades.every((g) => typeof g.step_pass === 'boolean'),
    )
  )
    return false;
  const different = block[0].grades.some((g, i) => block.some((r) => r.grades[i].step_pass !== g.step_pass));
  const roundTrip = block.some(
    (r) => r.arm !== 'native' && r.analysis.returns.some((x) => x.model === sonnet && x.requestsAway > 0),
  );
  return different || roundTrip;
}

// Strict reconciliation for Stage 7. Inputs are normalized counters; diagnostics never copy event or request text.
const MODELS = new Set(['claude-sonnet-5-5', 'claude-opus-5-5']);
const USAGE_FIELDS = ['input', 'cacheRead', 'cacheWrite', 'output'];
const DELTA_FIELDS = ['inputTokens', 'cacheReadInputTokens', 'cacheCreationEphemeral5mInputTokens', 'cacheCreationEphemeral1hInputTokens', 'outputTokens'];
const count = (n) => Number.isSafeInteger(n) && n >= 0;
const safeObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const blank = () => ({ input: 0, cacheRead: 0, cacheWrite: 0, output: 0 });
function add(target, row) {
  const next = Object.fromEntries(USAGE_FIELDS.map((key) => [key, target[key] + row[key]]));
  if (!USAGE_FIELDS.every((key) => count(next[key]))) return false;
  Object.assign(target, next);
  return true;
}
const same = (a, b) => USAGE_FIELDS.every((key) => a[key] === b[key]);
function cumulativeRow(value) {
  return safeObject(value) && DELTA_FIELDS.every((key) => count(value[key])) &&
    Number.isFinite(value.costUSD) && value.costUSD >= 0;
}
function deltaRow(after, before) {
  if (!cumulativeRow(after) || !cumulativeRow(before)) return null;
  const delta = {};
  for (const key of DELTA_FIELDS) {
    if (after[key] < before[key]) return null;
    delta[key] = after[key] - before[key];
  }
  if (after.costUSD < before.costUSD) return null;
  delta.costUSD = after.costUSD - before.costUSD;
  return delta;
}
const validRequestUsage = (usage) => safeObject(usage) && USAGE_FIELDS.every((key) => count(usage[key]));

/**
 * Reconcile final, paired request records, per-turn aggregate usage, and cumulative modelUsage deltas.
 * Input request rows: {id, replyId, model, replyModel, final:true, usage:{input,cacheRead,cacheWrite,output}}.
 * Both modelUsage maps must contain explicit, complete cumulative rows (use explicit zero rows for a known baseline).
 * Returned spend is reported modelUsage cost, not independently verified pricing. Any issue means incomplete; caller stops.
 */
export function reconcileUsage({ requests, turnUsage, modelUsageBefore, modelUsageAfter }) {
  const issues = [];
  const stream = blank();
  const streamByModel = {};
  const ids = new Set();
  if (!Array.isArray(requests) || requests.length === 0) issues.push('requests-missing');
  else for (const row of requests) {
    const usage = row?.usage;
    if (!row || typeof row.id !== 'string' || !row.id || row.replyId !== row.id || row.replyModel !== row.model ||
        ids.has(row.id) || !MODELS.has(row.model) || row.final !== true || !validRequestUsage(usage)) {
      issues.push('request-invalid-or-unpaired');
      continue;
    }
    if (!USAGE_FIELDS.some((key) => usage[key] > 0)) { issues.push('request-zero-usage'); continue; }
    ids.add(row.id);
    streamByModel[row.model] ??= blank();
    if (!add(stream, usage) || !add(streamByModel[row.model], usage)) issues.push('aggregate-overflow');
  }

  const turn = blank();
  if (!safeObject(turnUsage) || !USAGE_FIELDS.every((key) => count(turnUsage[key]))) issues.push('turn-usage-invalid');
  else for (const key of USAGE_FIELDS) turn[key] = turnUsage[key];
  const streamTurnMatches = issues.length === 0 && same(stream, turn);
  if (issues.length === 0 && !streamTurnMatches) issues.push('stream-turn-disagreement');

  const before = safeObject(modelUsageBefore) ? modelUsageBefore : null;
  const after = safeObject(modelUsageAfter) ? modelUsageAfter : null;
  if (!before) issues.push('model-usage-before-missing');
  if (!after) issues.push('model-usage-invalid');
  const modelUsage = {};
  if (before && after) {
    const allModels = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const model of allModels) {
      if (!MODELS.has(model)) { issues.push('model-usage-model-unknown'); continue; }
      if (!Object.hasOwn(before, model)) { issues.push('model-usage-baseline-missing'); continue; }
      if (!Object.hasOwn(after, model)) { issues.push('model-usage-row-missing'); continue; }
      const delta = deltaRow(after[model], before[model]);
      if (!delta) { issues.push('model-usage-delta-invalid'); continue; }
      modelUsage[model] = {
        input: delta.inputTokens,
        cacheRead: delta.cacheReadInputTokens,
        cacheWrite5m: delta.cacheCreationEphemeral5mInputTokens,
        cacheWrite1h: delta.cacheCreationEphemeral1hInputTokens,
        cacheWrite: delta.cacheCreationEphemeral5mInputTokens + delta.cacheCreationEphemeral1hInputTokens,
        output: delta.outputTokens,
        reportedCostUSD: delta.costUSD,
      };
    }
  }

  let overhead = null;
  let main = null;
  let reportedModelUsageCostUSD = null;
  const usageIssues = issues.some((issue) => issue.startsWith('model-usage'));
  if (streamTurnMatches && before && after && !usageIssues && !issues.includes('aggregate-overflow')) {
    for (const model of Object.keys(streamByModel))
      if (!Object.hasOwn(modelUsage, model)) issues.push('model-usage-row-missing');
    const aggregate = blank();
    let reportedCost = 0;
    let sumSafe = true;
    for (const row of Object.values(modelUsage)) {
      sumSafe &&= add(aggregate, row);
      reportedCost += row.reportedCostUSD;
      sumSafe &&= Number.isFinite(reportedCost);
    }
    if (!sumSafe) issues.push('aggregate-overflow');
    if (sumSafe && !issues.includes('model-usage-row-missing')) {
      const residual = Object.fromEntries(USAGE_FIELDS.map((key) => [key, aggregate[key] - stream[key]]));
      if (Object.values(residual).some((value) => value < 0)) issues.push('model-usage-below-stream');
      else {
        const perModelOverhead = {};
        for (const [model, row] of Object.entries(modelUsage)) {
          const request = streamByModel[model] ?? blank();
          const extra = { input: row.input - request.input, cacheRead: row.cacheRead - request.cacheRead,
            cacheWrite: row.cacheWrite - request.cacheWrite, output: row.output - request.output };
          if (Object.values(extra).some((value) => value < 0)) issues.push('model-usage-model-disagreement');
          perModelOverhead[model] = extra;
        }
        if (!issues.includes('model-usage-model-disagreement')) {
          main = {
            ...stream,
            byModel: streamByModel,
            cacheWriteClass: residual.cacheWrite === 0
              ? Object.fromEntries(Object.entries(modelUsage).filter(([model]) => Object.hasOwn(streamByModel, model))
                .map(([model, row]) => [model, { fiveMinute: row.cacheWrite5m, oneHour: row.cacheWrite1h }]))
              : null,
          };
          overhead = { ...residual, reportedCostUSD: null, cacheWriteClass: null, byModel: perModelOverhead };
          reportedModelUsageCostUSD = reportedCost;
          if (Object.values(residual).some((value) => value > 0)) issues.push('unassigned-overhead');
        }
      }
    }
  }
  return {
    complete: issues.length === 0 && main !== null,
    main,
    overhead,
    reportedModelUsageCostUSD,
    diagnostics: {
      requests: Array.isArray(requests) ? requests.length : null,
      stream: issues.includes('request-invalid-or-unpaired') || issues.includes('aggregate-overflow') ? null : stream,
      turn: issues.includes('turn-usage-invalid') ? null : turn,
      streamTurnMatches,
      modelUsage,
      issues: [...new Set(issues)],
    },
  };
}
