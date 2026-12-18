// Pure analysis of one synthetic arm. `input` includes both cached reads and writes.
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonnegative = (value) => Number.isFinite(value) && value >= 0;
const tokens = (value) => Number.isSafeInteger(value) && value >= 0;
const modelId = (value) => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}(?:\[1m\])?$/.test(value);
const validRequest = (r) => record(r) && modelId(r.model) && ['input', 'read', 'write', 'output'].every((k) => tokens(r[k])) &&
  Number.isSafeInteger(r.read + r.write) && r.read + r.write <= r.input;
const group = () => ({ count: 0, input: 0, read: 0, write: 0 });

export function analyzeLedger(rows) {
  const issues = new Set();
  const slots = new Map();
  if (!Array.isArray(rows)) { rows = []; issues.add('rows'); }
  for (const row of rows) {
    if (!record(row) || !Number.isSafeInteger(row.turn) || row.turn < 1 || row.turn > 60) { issues.add('turn'); continue; }
    if (slots.has(row.turn)) { slots.set(row.turn, null); issues.add('duplicate'); }
    else slots.set(row.turn, row);
  }
  const totals = { ms: 0, jev: 0, usd: 0 };
  const missingTotals = new Set();
  const modelRequests = Object.create(null);
  const transitions = [], returns = [];
  const distanceGroups = { within6: group(), over6: group() };
  let observedRequests = 0, mixedTurns = 0, previous = null, index = 0, lastSeen = new Map();
  const gap = () => { previous = null; index = 0; lastSeen = new Map(); };
  for (let turn = 1; turn <= 60; turn++) {
    const row = slots.get(turn);
    if (!row) {
      issues.add('missing-turn');
      for (const key of Object.keys(totals)) missingTotals.add(key);
      gap();
      continue;
    }
    for (const key of Object.keys(totals)) {
      if (!nonnegative(row[key]) || !Number.isFinite(totals[key] + row[key])) {
        issues.add(`turn-${key}`);
        missingTotals.add(key);
      } else totals[key] += row[key];
    }
    if (!Array.isArray(row.requests) || !row.requests.length || row.requests.length > 10_000) {
      issues.add('requests'); gap(); continue;
    }
    const inTurn = new Set();
    for (const [position, request] of row.requests.entries()) {
      if (!validRequest(request)) { issues.add('request'); gap(); continue; }
      const { model, input, read, write } = request;
      observedRequests++;
      modelRequests[model] = (modelRequests[model] ?? 0) + 1;
      inTurn.add(model);
      if (previous !== null && previous !== model) {
        transitions.push({ turn, request: position + 1, from: previous, to: model });
        if (lastSeen.has(model)) {
          const requestsAway = index - lastSeen.get(model) - 1;
          returns.push({ turn, request: position + 1, model, requestsAway, input, read, write });
          const bucket = requestsAway <= 6 ? distanceGroups.within6 : distanceGroups.over6;
          bucket.count++;
          bucket.input += input; bucket.read += read; bucket.write += write;
          if (![bucket.input, bucket.read, bucket.write].every(Number.isSafeInteger)) issues.add('overflow');
        }
      }
      lastSeen.set(model, index++);
      previous = model;
    }
    if (inTurn.size > 1) mixedTurns++;
  }
  for (const key of missingTotals) totals[key] = null;
  return { complete: issues.size === 0, issues: [...issues], observedRequests, modelRequests: { ...modelRequests },
    mixedTurns, transitions, returns, distanceGroups, totals };
}
