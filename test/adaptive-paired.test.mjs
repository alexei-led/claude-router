import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const manifest = JSON.parse(await readFile(new URL('../experiments/adaptive/paired-manifest.json', import.meta.url)));
test('manifest cost ceiling is derived from its catalog and caps', () => {
  const { catalogExample, attemptsPerArm, totalArmRuns, tokensPerAttempt } = manifest.caps;
  const prices = Object.values(catalogExample.rates).flatMap((rate) => [rate.input, rate.output]);
  const maxInput = Math.max(...Object.values(catalogExample.rates).map((rate) => rate.input));
  const maxOutput = Math.max(...Object.values(catalogExample.rates).map((rate) => rate.output));
  const base =
    totalArmRuns *
    attemptsPerArm *
    ((tokensPerAttempt.input * maxInput) / 1e6 +
      (tokensPerAttempt.output * maxOutput) / 1e6 +
      catalogExample.cacheWriteUpperBoundPerAttemptUsd);
  const computed = Math.ceil(base * 1.2 * 100) / 100;
  assert.ok(prices.length > 0);
  assert.equal(computed, manifest.spendCeiling.usd);
});
