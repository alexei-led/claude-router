import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { requestsOf } from '../cache-economics/cache-economics.mjs';
import { compare, episodesOf } from './delegate.mjs';

const FIXTURE = fileURLToPath(new URL('./fixture/session.jsonl', import.meta.url));

test('a recorded hard turn is priced both ways at list rates, cache writes and the return included', async () => {
  const requests = await requestsOf(FIXTURE, 0, 'input_tokens', 'last');
  const [episode, ...others] = episodesOf(requests, 'sonnet', 'opus');
  assert.equal(others.length, 0);
  const c = compare(episode, {
    base: 'sonnet',
    strong: 'opus',
    start: 30_000,
    brief: 1500,
    result: 1500,
    reread: 20_000,
  });
  // Switch: Opus writes 102k at 1h, reads and writes on ($1.0778), then Sonnet reads 101k and writes 16k ($0.0741).
  assert.equal(c.switched.toFixed(4), '1.1519');
  // Delegate: brief $0.0291, a 5m Opus subagent from 50k $0.4610, relay $0.0372, next turn on Sonnet $0.0245.
  assert.equal(c.delegated.toFixed(4), '0.5518');
});

test('a request that writes at both cache lifetimes is priced at the long-context rate as one request', () => {
  const at = Date.parse('2026-12-20T12:00:00Z');
  const request = { at, read: 0, input: 0, write: 120_000, w1h: 60_000, output: 0, prompt: 120_000 };
  const back = { ...request, at: at + 1000, write: 0, w1h: 0, read: 0, prompt: 0 };
  const { switched } = compare(
    { before: { ...back, at: at - 1000 }, turn: [request], back, later: 0, ttl: '5m' },
    { base: 'sonnet', strong: 'haiku', start: 0, brief: 0, result: 0, reread: 0 },
  );
  // Haiku's prompt of 120k is over 100k: both writes pay five times the $0.10 input price, at 1.25 and 2.
  assert.equal(switched.toFixed(4), '0.0975');
});
