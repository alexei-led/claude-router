import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ARMS, runArm } from '../experiments/adaptive/auto-gate.mjs';
import { runCases } from '../experiments/adaptive/auto-gate-cases.mjs';
import { load } from '../experiments/adaptive/auto-gate-sim.mjs';

// A small sample of experiments/adaptive/auto-gate.mjs: it still drives this hook. Its limits are not judged here.
test('the Auto gate runs its engines through the hook with no violation', async () => {
  const kit = await load(fileURLToPath(new URL('..', import.meta.url)));
  for (const name of ['episode two', 'classic two', 'table two']) {
    const arm = ARMS.find((a) => a.name === name);
    const { ran, violations, totals } = await runArm(kit, arm, 2);
    assert.equal(ran, true, name);
    assert.deepEqual(violations, [], name);
    assert.ok(totals.hard > 0 && totals.requests > 0, name);
  }
  const { results, violations } = await runCases(kit, ['pin-holds', 'sustained-hard-large']);
  assert.deepEqual(violations, []);
  for (const [name, policies] of Object.entries(results))
    assert.deepEqual(Object.values(policies), [true, true, true, true], name);
});
