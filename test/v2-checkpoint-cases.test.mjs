import assert from 'node:assert/strict';
import test from 'node:test';
import { checkpointCases } from '../experiments/adaptive/checkpoint-cases.mjs';

test('four public checkpoint cases expose complete bounded Go files', () => {
  assert.equal(checkpointCases.length, 4);
  assert.equal(new Set(checkpointCases.map(({ id }) => id)).size, 4);
  for (const item of checkpointCases) {
    assert.deepEqual(Object.keys(item).sort(), ['checks', 'id', 'prompt', 'reference', 'starter']);
    for (const field of ['id', 'prompt', 'starter', 'reference', 'checks']) {
      assert.equal(typeof item[field], 'string', `${item.id}.${field}`);
      assert.ok(item[field].trim().length > 0, `${item.id}.${field}`);
    }
    for (const field of ['starter', 'reference', 'checks']) {
      assert.ok(Buffer.byteLength(item[field]) <= 8192, `${item.id}.${field}`);
      assert.match(item[field], /^package checkpoint\n/);
      assert.doesNotMatch(item[field], /(?:go:build|\+build|import\s+"C"|os\/exec|net\/http)/);
    }
    assert.match(item.checks, /func Test[A-Za-z0-9_]+\(t \*testing\.T\)/);
    assert.notEqual(item.starter, item.reference);
  }
});

test('the tasks cover concurrency, diagnosis, recovery and precise reporting', () => {
  assert.deepEqual(
    checkpointCases.map(({ id }) => id),
    ['counter', 'parse-limit', 'retry', 'report'],
  );
  for (const item of checkpointCases) assert.match(item.prompt, /\S/);
});
