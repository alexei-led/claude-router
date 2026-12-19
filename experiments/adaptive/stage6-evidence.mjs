import { requireFact as check, sonnet, opus } from './stage6-client.mjs';

export const limits = { requests: 3000, input: 400000000, output: 4000000, usd: 150, jev: 400, ms: 28800000 };
const validCount = (n) => Number.isSafeInteger(n) && n >= 0;
const fields = ['input', 'read', 'write', 'output'];
const sum = (rows, k) => rows.reduce((n, r) => n + r[k], 0);
const allowed = (arm, id) => id === sonnet || (arm !== 'native' && id === opus);

// A stream can emit several assistant fragments for one request. The final delta,
// not message_start or the last text fragment, contains the output counter.
export function observedRequests(events, arm) {
  const requests = [],
    seen = new Set();
  let current = null;
  for (const event of events) {
    if (event.type !== 'stream_event') continue;
    const e = event.event;
    if (e.type === 'message_start') {
      const m = e.message;
      check(!current && m.id && !seen.has(m.id) && allowed(arm, m.model), 'stream identity');
      seen.add(m.id);
      current = { id: m.id, model: m.model, usage: { ...m.usage }, final: false };
    }
    if (e.type === 'message_delta') {
      check(current && validCount(e.usage?.output_tokens), 'stream delta');
      Object.assign(current.usage, e.usage);
      current.final = true;
    }
    if (e.type === 'message_stop') {
      check(current?.final, 'missing final usage');
      const u = current.usage;
      const read = u.cache_read_input_tokens ?? 0,
        write = u.cache_creation_input_tokens ?? 0;
      check([u.input_tokens, read, write, u.output_tokens].every(validCount), 'stream tokens');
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
  const replies = new Map(
    events
      .filter((e) => e.type === 'assistant' && e.message?.model !== '<synthetic>')
      .map((e) => [e.message.id, e.message.model]),
  );
  check(
    !current &&
      requests.length > 0 &&
      replies.size === requests.length &&
      [...seen].every((id, i) => replies.get(id) === requests[i].model),
    'unpaired reply',
  );
  return requests;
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
    check(Number.isFinite(r.costUSD) && Math.abs(r.costUSD - price) < 1e-6, 'list price mismatch');
    out.input += fresh + read + short + long;
    out.read += read;
    out.write += short + long;
    out.output += r.outputTokens;
    out.usd += r.costUSD;
  }
  check(
    out.usd > 0 && Number.isFinite(result.total_cost_usd) && Math.abs(out.usd - result.total_cost_usd) < 1e-6,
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
      at: now,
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
      d.route?.startsWith(requests[0].model + '@') &&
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

// Strict reconciliation for Stage 7. Inputs are normalized numeric evidence; no request text is accepted or returned.
const MODELS = new Set(['claude-sonnet-5-5', 'claude-opus-5-5']);
const TOKEN_FIELDS = ['input', 'cacheRead', 'output'];
const count = (n) => Number.isSafeInteger(n) && n >= 0;
const safeObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

const blank = () => ({ input: 0, cacheRead: 0, cacheWrite: 0, output: 0 });
function add(target, row) {
  target.input += row.input;
  target.cacheRead += row.cacheRead;
  target.cacheWrite += row.cacheWrite;
  target.output += row.output;
}
const same = (a, b) => TOKEN_FIELDS.every((key) => a[key] === b[key]) && a.cacheWrite === b.cacheWrite;
const nonnegativeDiff = (after, before) => {
  const delta = {};
  for (const key of ['inputTokens', 'cacheReadInputTokens', 'cacheCreationEphemeral5mInputTokens', 'cacheCreationEphemeral1hInputTokens', 'outputTokens']) {
    const a = after?.[key], b = before?.[key] ?? 0;
    if (!count(a) || !count(b) || a < b) return null;
    delta[key] = a - b;
  }
  const cost = after?.costUSD, priorCost = before?.costUSD ?? 0;
  if (!Number.isFinite(cost) || cost < 0 || !Number.isFinite(priorCost) || priorCost < 0 || cost < priorCost) return null;
  delta.costUSD = cost - priorCost;
  return delta;
};

/**
 * Reconcile final request stream counters with one turn's aggregate usage and cumulative modelUsage deltas.
 * Request rows: {id, model, final:true, usage:{input,cacheRead,cacheWrite,output}}.
 * turnUsage uses the same four keys; modelUsageBefore/After are cumulative CLI maps by exact model id.
 * Returns only sanitized numeric diagnostics. Any issue means the Stage 7 caller must stop and mark incomplete.
 */
export function reconcileUsage({ requests, turnUsage, modelUsageBefore, modelUsageAfter }) {
  const issues = [];
  const requestTotals = blank();
  const byRequestModel = {};
  const ids = new Set();
  if (!Array.isArray(requests) || requests.length === 0) issues.push('requests-missing');
  else for (const row of requests) {
    const usage = row?.usage;
    if (!row || typeof row.id !== 'string' || !row.id || row.replyId !== row.id || row.replyModel !== row.model || ids.has(row.id) || !MODELS.has(row.model) || row.final !== true || !safeObject(usage) || !['input', 'cacheRead', 'cacheWrite', 'output'].every((key) => count(usage[key]))) {
      issues.push('request-invalid-or-unpaired');
      continue;
    }
    ids.add(row.id);
    const normalized = { input: usage.input, cacheRead: usage.cacheRead, cacheWrite: usage.cacheWrite, output: usage.output };
    add(requestTotals, normalized);
    byRequestModel[row.model] ??= blank();
    add(byRequestModel[row.model], normalized);
  }

  const turn = blank();
  if (!safeObject(turnUsage) || !['input', 'cacheRead', 'cacheWrite', 'output'].every((key) => count(turnUsage[key]))) {
    issues.push('turn-usage-invalid');
  } else Object.assign(turn, turnUsage);
  const streamTurnMatches = issues.length === 0 && same(requestTotals, turn);
  if (issues.length === 0 && !streamTurnMatches) issues.push('stream-turn-disagreement');

  const before = safeObject(modelUsageBefore) ? modelUsageBefore : null;
  const after = safeObject(modelUsageAfter) ? modelUsageAfter : null;
  if (!before) issues.push('model-usage-before-missing');
  if (!after) issues.push('model-usage-invalid');
  const deltaByModel = {};
  if (after && before) for (const model of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (!MODELS.has(model)) { issues.push('model-usage-model-unknown'); continue; }
    const delta = nonnegativeDiff(after[model], before[model]);
    if (!delta) { issues.push('model-usage-delta-invalid'); continue; }
    deltaByModel[model] = {
      input: delta.inputTokens,
      cacheRead: delta.cacheReadInputTokens,
      cacheWrite5m: delta.cacheCreationEphemeral5mInputTokens,
      cacheWrite1h: delta.cacheCreationEphemeral1hInputTokens,
      cacheWrite: delta.cacheCreationEphemeral5mInputTokens + delta.cacheCreationEphemeral1hInputTokens,
      output: delta.outputTokens,
      costUSD: delta.costUSD,
    };
  }

  let overhead = null;
  let main = null;
  let knownSpendUSD = null;
  if (streamTurnMatches && before && after && !issues.some((issue) => issue.startsWith('model-usage'))) {
    const aggregate = blank();
    let cost = 0;
    for (const value of Object.values(deltaByModel)) {
      aggregate.input += value.input;
      aggregate.cacheRead += value.cacheRead;
      aggregate.cacheWrite += value.cacheWrite;
      aggregate.output += value.output;
      cost += value.costUSD;
    }
    const residual = {
      input: aggregate.input - requestTotals.input,
      cacheRead: aggregate.cacheRead - requestTotals.cacheRead,
      cacheWrite: aggregate.cacheWrite - requestTotals.cacheWrite,
      output: aggregate.output - requestTotals.output,
    };
    if (Object.values(residual).some((n) => n < 0)) issues.push('model-usage-below-stream');
    else {
      main = {
        ...requestTotals,
        byModel: byRequestModel,
        cacheWriteClass: residual.cacheWrite === 0
          ? Object.fromEntries(Object.entries(deltaByModel).map(([model, value]) => [model, { fiveMinute: value.cacheWrite5m, oneHour: value.cacheWrite1h }]))
          : null,
      };
      overhead = { ...residual, costUSD: null, cacheWriteClass: null, byModel: {} };
      knownSpendUSD = cost;
      for (const [model, value] of Object.entries(deltaByModel)) {
        const requested = byRequestModel[model] ?? blank();
        const extra = {
          input: value.input - requested.input,
          cacheRead: value.cacheRead - requested.cacheRead,
          cacheWrite: value.cacheWrite - requested.cacheWrite,
          output: value.output - requested.output,
        };
        if (Object.values(extra).some((n) => n < 0)) { issues.push('model-usage-model-disagreement'); break; }
        overhead.byModel[model] = extra;
      }
      if (Object.values(residual).some((n) => n > 0)) issues.push('unassigned-overhead');
    }
  }

  const complete = issues.length === 0 && main !== null;
  return {
    complete,
    main,
    overhead,
    knownSpendUSD,
    diagnostics: {
      requests: Array.isArray(requests) ? requests.length : null,
      stream: issues.includes('request-invalid-or-unpaired') ? null : requestTotals,
      turn: issues.includes('turn-usage-invalid') ? null : turn,
      streamTurnMatches,
      modelUsage: deltaByModel,
      issues: [...new Set(issues)],
    },
  };
}
