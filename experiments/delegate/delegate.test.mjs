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
