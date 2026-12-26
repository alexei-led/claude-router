import assert from 'node:assert/strict';
import test from 'node:test';
import { answering, CONFIG, drain, harness, JEV_KEY, start, step } from './harness.mjs';
import { assistant, jevResponse, toolResult, user } from './helpers.mjs';
import { eachRow } from './table.mjs';

test('a same-turn legacy reload ignores older edits', () =>
  eachRow(
    [false, true],
    (hasPrompt) => `same-turn legacy reload ignores older edits (prompt=${hasPrompt})`,
    async (hasPrompt) => {
      const h = harness(JEV_KEY);
      h.model('claude-sonnet-5-6');
      h.files.set(CONFIG, JSON.stringify({ activityRouting: 'on', policy: { reviewEveryRequests: 0 } }));
      answering(h, jevResponse('medium', { medium: 1 }, 0, { ops: 1 }, 'execute'));
      await start(h);
      await drain(h.step({ ...step, model: 'claude-sonnet-5-6' }));
      const state = new Map(structuredClone([...h.state]));
      const saved = state.get('loops:main').value;
      delete saved.historyCursor;
      saved.observedFrom = 0;
      const reload = harness(JEV_KEY, h.preferences, state);
      for (const [path, content] of h.files) reload.files.set(path, content);
      reload.model('claude-sonnet-5-6');
      reload.messages(async () => [
        ...(hasPrompt ? [user('Earlier')] : []),
        assistant('edit', ['Edit']),
        toolResult('ok'),
        ...(hasPrompt ? [user('Read only')] : []),
      ]);
      await drain(reload.step({ ...step, model: 'claude-sonnet-5-6', index: 1, messageCount: 4 }));
      assert.equal(reload.loop().decision.activity, 'ops');
    },
  ));
