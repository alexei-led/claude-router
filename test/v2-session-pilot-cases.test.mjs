import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { sessionPilotCases } from '../experiments/adaptive/session-pilot-cases.mjs';

test('three public multi-turn tasks contain bounded complete cumulative Go files', () => {
  assert.equal(sessionPilotCases.length, 3);
  assert.equal(new Set(sessionPilotCases.map(({ id }) => id)).size, 3);
  for (const item of sessionPilotCases) {
    assert.deepEqual(Object.keys(item).sort(), ['id', 'starter', 'turns']);
    assert.equal(item.turns.length, 4);
    assert.match(item.starter, /^package checkpoint\n/);
    assert.ok(Buffer.byteLength(item.starter) < 8192);
    for (const turn of item.turns) {
      assert.deepEqual(Object.keys(turn).sort(), ['checks', 'prompt', 'reference']);
      assert.equal(typeof turn.prompt, 'string');
      assert.ok(turn.prompt.length > 0);
      assert.equal(turn.reference === null, turn.checks === null);
      for (const file of [turn.reference, turn.checks]) {
        if (file === null) continue;
        assert.match(file, /^package checkpoint\n/);
        assert.ok(Buffer.byteLength(file) < 8192);
        assert.doesNotMatch(file, /(?:go:build|\+build|import\s+"C"|os\/exec|net\/http)/);
      }
      if (turn.checks) assert.match(turn.checks, /func Test[A-Za-z0-9_]+\(t \*testing\.T\)/);
    }
    assert.equal(item.turns[0].checks, null);
    assert.ok(item.turns[1].checks);
    assert.equal(item.turns[2].checks, null);
    assert.match(item.turns[2].prompt, /independent/i);
    assert.ok(item.turns[3].checks);
  }
});

test('the public pilot is frozen', () => {
  const digest = createHash('sha256').update(JSON.stringify(sessionPilotCases)).digest('hex');
  assert.equal(digest, 'f4d95507f8624070072b20c009c9f230aa8e60aea22687522a6d9b3abfab2ce2');
});
