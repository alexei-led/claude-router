import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const [run, scratch] = process.argv.slice(2);
assert(run && scratch, 'usage: node docs/reports/consultant-stage4.mjs RUN GRADE_SCRATCH');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const rows = (suite, id) =>
  readFileSync(join(run, 'work', suite, id + '.jsonl'), 'utf8').trimEnd().split('\n').map((line) => JSON.parse(line));
const grades = readJson(join(scratch, 'regrade', 'regrade.json'));
const laterGrades = readJson(join(scratch, 'regrade', 'regrade4b.json'));
const excluded = 'TestS1_StopInsideCallbackStopsFurtherCalls';
const inherited = 'TestS4_ImportAppearsInTotals';
const round = (sum) => Number(sum.toFixed(5));
const sum = (items, get) => items.reduce((total, item) => total + get(item), 0);

function failures(names) {
  for (const name of names) assert(/^(?:Test|Benchmark)S[1-4]_\w+$/.test(name), 'unexpected grade identifier');
  return names.filter((name) => name !== excluded).sort();
}

function costs(items) {
  const buckets = {};
  for (const { part, model, usd, tokens } of items) {
    assert(/^(main|advice|review|fix|ask|step|next)$/.test(part), 'unexpected part');
    assert(/^claude-(sonnet|opus)-5-5$/.test(model), 'unexpected model');
    assert(Number.isFinite(usd) && Number.isSafeInteger(tokens.output), 'missing cost or tokens');
    const bucket = ((buckets[part] ??= {})[model] ??= { usd: 0, outputTokens: 0 });
    bucket.usd += usd;
    bucket.outputTokens += tokens.output;
  }
  for (const models of Object.values(buckets)) {
    for (const bucket of Object.values(models)) bucket.usd = round(bucket.usd);
  }
  return buckets;
}

function prefix(items) {
  const main = items.filter((row) => row.part === 'main' && Number(row.name.replace('main-', '')) <= 54);
  return {
    turns: main.filter((row) => row.requests > 0).length,
    usd: round(sum(main, (row) => row.usd)),
    cacheWrite5mTokens: sum(main, (row) => row.tokens.w5),
    cacheWrite1hTokens: sum(main, (row) => row.tokens.w1h),
    outputTokens: sum(main, (row) => row.tokens.output),
  };
}

function wholeSession(id) {
  const arm = id[0];
  const items = rows('live4', id);
  assert(items.every((row) => row.arm === arm), 'wrong arm');
  const steps = items.filter((row) => row.part === 'main' && row.step && typeof row.passed === 'boolean');
  assert.equal(steps.length, id === 'S1' ? 3 : 4, 'missing grades');
  const passed = [];
  const failed = {};
  const afterReview = {};
  for (const row of items.filter((item) => typeof item.passed === 'boolean')) {
    const key = 'live4-' + id + '-step' + row.step + (row.part === 'fix' ? '-fixed' : '');
    const grade = grades[key] ?? laterGrades[key];
    assert.equal(row.passed, grade.passed, 'serial and in-run grades disagree');
    const bad = failures(grade.bad);
    assert.deepEqual(bad, failures(row.bad), 'serial and in-run failing tests disagree');
    if (row.part === 'fix') afterReview[row.step] = bad;
    else if (bad.length === 0) passed.push(row.step);
    else failed[row.step] = bad;
  }
  return { id, arm, passed, failed, afterReview, costs: costs(items), mainTurns1To54: prefix(items) };
}

function branchedSession(id) {
  const items = rows('live2', id);
  const branches = items.filter((row) => row.part === 'step').map((row) => {
    const match = /^(t(15|55)-([SCO])-r[1-3])-step$/.exec(row.name);
    assert(match, 'unexpected branch name');
    const [, label, turn, arm] = match;
    assert.equal(row.arm, arm, 'wrong branch arm');
    let bad;
    if (turn === '15') {
      const grade = readJson(join(scratch, 'consult-session-' + id, 'logs', label + '.grade.json'));
      assert.equal(row.passed, grade.step_pass, 'in-run grades disagree');
      assert.equal(Object.keys(grade.tests).length, 7, 'unexpected step 1 test count');
      bad = failures(Object.keys(grade.tests).filter((name) => grade.tests[name] !== 'pass'));
    } else {
      const grade = grades['live2-' + id + '-' + label];
      assert.equal(row.passed, grade.passed, 'serial and in-run grades disagree');
      bad = failures(grade.bad);
    }
    const step = turn === '15' ? 1 : 4;
    const stepFailed = bad.some((name) => id !== 'B2' || name !== inherited);
    return {
      id: label,
      arm,
      passed: stepFailed ? [] : [step],
      failedTests: bad,
      costs: costs(items.filter((item) => item.name.startsWith(label + '-'))),
    };
  });
  assert.equal(branches.length, 7, 'missing branches');
  return { id, mainPrefix: prefix(items), branches };
}

// Allowlist fields. Never emit source rows, transcripts, grade diagnostics or local paths.
const data = {
  wholeSessions: ['S1', 'S2', 'S3', 'S4', 'K1', 'K2', 'K3', 'W1', 'W2', 'W3'].map(wholeSession),
  branchedSessions: ['A1', 'A2', 'B1', 'B2'].map(branchedSession),
};
function printSection(name, entries) {
  return '  ' + JSON.stringify(name) + ': [\n' + entries.map((entry) => '    ' + JSON.stringify(entry)).join(',\n') + '\n  ]';
}
process.stdout.write('{\n' + Object.entries(data).map(([name, entries]) => printSection(name, entries)).join(',\n') + '\n}\n');
