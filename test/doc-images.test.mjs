import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { pictures } from '../scripts/render-doc-images.mjs';
import { eachRow } from './table.mjs';

test('the pictures in docs show the current terminal UI', async () =>
  eachRow(
    pictures,
    ([file]) => `docs/${file} shows the current terminal UI`,
    async ([file, svg]) => {
      const committed = readFileSync(new URL(`../docs/${file}`, import.meta.url), 'utf8');
      assert.ok(committed === svg, `docs/${file} is stale; run npm run docs:images and commit the pictures`);
    },
  ));
