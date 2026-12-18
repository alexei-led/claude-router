import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeLedger } from '../experiments/adaptive/stage6-analysis.mjs';

const req = (model, read = 50, write = 20) => ({ model, input: 100, read, write, output: 10 });
const rows = () =>
  Array.from({ length: 60 }, (_, i) => ({ turn: i + 1, requests: [req('A')], ms: 100, jev: 2, usd: 0.5 }));

test('counts each request in mixed turns and records transitions and observed returns', () => {
  const data = rows();
  data[0].requests = [req('A'), req('B'), req('B'), req('A', 30, 40)];
  data[1].requests = [req('B'), req('B'), req('B'), req('B'), req('B'), req('B'), req('B'), req('A', 10, 70)];
  const result = analyzeLedger(data);
  assert.equal(result.complete, true);
  assert.equal(result.observedRequests, 70);
  assert.equal(result.mixedTurns, 2);
  assert.deepEqual(result.modelRequests, { A: 61, B: 9 });
  assert.equal(result.transitions.length, 4);
  assert.deepEqual(
    result.returns.map((r) => [r.model, r.requestsAway, r.read, r.write]),
    [
      ['A', 2, 30, 40],
      ['B', 1, 50, 20],
      ['A', 7, 10, 70],
    ],
  );
  assert.equal(result.distanceGroups.within6.count, 2);
  assert.equal(result.distanceGroups.over6.count, 1);
  assert.deepEqual(result.totals, { ms: 6000, jev: 120, usd: 30 });
});

test('missing data cannot masquerade as a complete zero-cost run', () => {
  const data = rows();
  data[2].usd = null;
  data[3].requests[0].write = null;
  const result = analyzeLedger(data);
  assert.equal(result.complete, false);
  assert.equal(result.totals.usd, null);
  assert.ok(result.issues.includes('turn-usd'));
  assert.ok(result.issues.includes('request'));
  assert.equal(analyzeLedger(data.slice(1)).complete, false);
  assert.equal(analyzeLedger([...rows(), rows()[0]]).complete, false);
});

test('invalid request gaps do not invent transitions or returns', () => {
  const data = rows();
  data[0].requests = [req('A'), { model: 'B', input: 10, read: 9, write: 9, output: 1 }, req('B')];
  const result = analyzeLedger(data);
  assert.equal(result.complete, false);
  assert.equal(
    result.transitions.some((entry) => entry.turn === 1),
    false,
  );
});

test('rejects malformed and unsafe fields, does not mutate inputs, and keeps elapsed, cost and Jev separate', () => {
  const data = rows();
  const original = structuredClone(data);
  assert.deepEqual(analyzeLedger(data), analyzeLedger(data));
  assert.deepEqual(data, original);
  for (const value of [undefined, null, NaN, -1, Infinity]) {
    const broken = rows();
    broken[0].ms = value;
    assert.equal(analyzeLedger(broken).totals.ms, null);
    assert.equal(analyzeLedger(broken).complete, false);
  }
  assert.equal(analyzeLedger(null).complete, false);
  const empty = rows();
  empty[0].requests = [];
  assert.equal(analyzeLedger(empty).complete, false);
});

test('distance six is included in the short group and seven is not', () => {
  const data = rows();
  data[0].requests = [
    req('A'),
    ...Array.from({ length: 6 }, () => req('B')),
    req('A'),
    ...Array.from({ length: 7 }, () => req('B')),
    req('A'),
  ];
  const result = analyzeLedger(data);
  assert.deepEqual(
    result.returns.filter((r) => r.model === 'A').map((r) => r.requestsAway),
    [6, 7],
  );
  assert.equal(result.distanceGroups.within6.count, 2); // includes the intervening return to B
  assert.equal(result.distanceGroups.over6.count, 1);
});

test('missing turn, classifier volume, or cache counters breaks completeness without inventing continuity', () => {
  const data = rows();
  data[0].requests = [req('A')];
  data[1].requests = [req('B')];
  data[2].requests = [req('A')];
  const partial = analyzeLedger(data.filter((row) => row.turn !== 2));
  assert.equal(partial.complete, false);
  assert.deepEqual(partial.returns, []);
  assert.equal(partial.totals.jev, null);
  const bad = rows();
  bad[0].jev = null;
  assert.equal(analyzeLedger(bad).totals.jev, null);
});
