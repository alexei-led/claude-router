import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderBand } from '../lib/band.mjs';
import { DEFAULTS } from '../lib/config.mjs';
import { ELEMENTS, quiet, texts } from './harness.mjs';
import { eachRow } from './table.mjs';

for (const surface of ['terminal', 'desktop']) {
  for (const columns of [60, 120]) {
    test(`${surface} band shows the pending effort and cache policy at ${columns} columns`, () => {
      const view = { mode: 'auto', phase: 'ready', pendingEffort: { id: 'model-a', effort: 'high', cache: 'shared' } };
      const tree = renderBand(ELEMENTS, DEFAULTS, view, null, { surface, columns }, quiet);
      const shown = texts(tree).join(' ');
      assert.match(shown, /→.*model a.*high/i);
      assert.match(shown, /cache.*shared/i);
    });
  }
}

test('each band surface shows the pending effort and cache policy', async () =>
  eachRow(
    ['terminal', 'desktop'],
    (surface) => `${surface} shows a named Claude model and cache hint at narrow width`,
    async (surface) => {
      const view = {
        mode: 'auto',
        phase: 'ready',
        pendingEffort: { id: 'claude-haiku-4-5-20251001', effort: 'high', cache: 'shared' },
      };
      const shown = texts(renderBand(ELEMENTS, DEFAULTS, view, null, { surface, columns: 60 }, quiet)).join(' ');
      assert.match(shown, /haiku 4\.5.*high.*cache shared/i);
    },
  ));
