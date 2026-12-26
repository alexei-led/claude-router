import assert from 'node:assert/strict';
import test from 'node:test';
import { rehearsalGuard } from '../experiments/adaptive/route-rehearsal.mjs';
import { opus } from '../experiments/adaptive/stage6-client.mjs';
import { observedRequests } from '../experiments/adaptive/stage6-evidence.mjs';
import { DEFAULTS } from '../lib/config.mjs';

test('the mock endpoint rejects a missing or duplicate classification, an extra step and late requests', () => {
  const classifier = DEFAULTS.classifiers.jev.model;
  const model = DEFAULTS.models.opus.id;
  const admit = rehearsalGuard(0, false);
  assert.throws(() => admit('main', model, 1));
  admit('classifier', classifier, 2);
  assert.throws(() => admit('classifier', classifier, 2));
  assert.throws(() => admit('main', 'unexpected', 3));
  admit('main', model, 4);
  admit('main', model, 5);
  assert.throws(() => admit('main', model, 6));
  const fixed = rehearsalGuard(0, true);
  assert.throws(() => fixed('classifier', classifier, 1));
  assert.throws(() => fixed('main', model, 30001));
});

test('request accounting ignores assistant fragments and uses final stream counters', () => {
  const usage = { input_tokens: 1, cache_read_input_tokens: 4, cache_creation_input_tokens: 5, output_tokens: 1 };
  const stream = (event) => ({ type: 'stream_event', event });
  const fragment = { type: 'assistant', message: { id: 'a', model: opus, content: [] } };
  const events = [
    stream({ type: 'message_start', message: { id: 'a', model: opus, usage } }),
    fragment,
    fragment,
    stream({ type: 'message_delta', usage: { output_tokens: 7 } }),
    stream({ type: 'message_stop' }),
  ];
  assert.deepEqual(observedRequests(events, 'session'), [{ model: opus, input: 10, read: 4, write: 5, output: 7 }]);
  assert.throws(() => observedRequests(events.slice(0, -1), 'session'));
  assert.throws(() => observedRequests([...events, ...events], 'session'));
});
