import assert from 'node:assert/strict';
import test from 'node:test';
import { applyEvidenceOverlay } from '../lib/evidence-apply.mjs';
import {
  aggregateProbe,
  gradeAnswer,
  isSaturated,
  mergeProbe,
  probeCapability,
  validateProbeManifest,
} from '../lib/evidence-probe.mjs';

const task = (check) => ({ check });

test('an answer is graded by the task check', () => {
  assert.equal(gradeAnswer(task({ kind: 'exact', expected: '42' }), ' 42 '), true);
  assert.equal(gradeAnswer(task({ kind: 'exact', expected: '42' }), '41'), false);
  assert.equal(gradeAnswer(task({ kind: 'json-equal', expected: { a: 1 } }), '{"a":1}'), true);
  assert.equal(gradeAnswer(task({ kind: 'json-equal', expected: { a: 1 } }), '{"a":2}'), false);
  assert.equal(gradeAnswer(task({ kind: 'json-equal', expected: { a: 1 } }), 'not json'), false);
  assert.equal(gradeAnswer(task({ kind: 'contains', expected: 'fix' }), 'the fix is in'), true);
  assert.equal(gradeAnswer(task({ kind: 'regex', expected: '^ok$' }), 'ok'), true);
  assert.equal(gradeAnswer(task({ kind: 'regex', expected: '[' }), 'anything'), false);
  assert.equal(gradeAnswer(task({ kind: 'exact', expected: '42' }), ''), false);
});

test('capability is the highest tier that clears the bar, with a half-step for a partly adequate next tier', () => {
  const tiers = (passed, attempts) => ({ passed, attempts });
  assert.equal(probeCapability({ micro: tiers(3, 3), low: tiers(3, 3), medium: tiers(3, 3), high: tiers(3, 3) }), 3);
  assert.equal(probeCapability({ micro: tiers(3, 3), low: tiers(3, 3), medium: tiers(3, 3) }), 2);
  assert.equal(probeCapability({ micro: tiers(3, 3), low: tiers(3, 3), medium: tiers(2, 3) }), 1.5);
  assert.equal(probeCapability({ micro: tiers(1, 3), low: tiers(3, 3) }), 1);
  assert.equal(probeCapability({ micro: tiers(3, 3), low: tiers(1, 3) }), 0);
  assert.equal(probeCapability({ micro: tiers(3, 3), medium: tiers(3, 3) }), 2);
  assert.equal(probeCapability({ micro: tiers(2, 2) }), null);
  assert.equal(probeCapability({}), null);
  assert.equal(isSaturated({ micro: tiers(3, 3), high: tiers(3, 3) }), true);
  assert.equal(isSaturated({ micro: tiers(3, 3), high: tiers(2, 3) }), false);
  assert.equal(isSaturated({ micro: tiers(2, 2) }), false);
});

test('a probe manifest is validated before any model runs', () => {
  const manifest = {
    version: 1,
    tasks: [
      {
        id: 'code-micro-1',
        activity: 'code',
        tier: 'micro',
        prompt: 'Sum 2 and 3. Return JSON {"sum": n}.',
        check: { kind: 'json-equal', expected: { sum: 5 } },
        estimateUsd: 0.01,
      },
    ],
  };
  assert.equal(validateProbeManifest(manifest), manifest);
  assert.throws(() => validateProbeManifest({ version: 2, tasks: manifest.tasks }), /version 1/);
  assert.throws(() => validateProbeManifest({ version: 1, tasks: [] }), /non-empty/);
  assert.throws(
    () => validateProbeManifest({ ...manifest, tasks: [{ ...manifest.tasks[0], activity: 'chat' }] }),
    /unknown activity/,
  );
  assert.throws(
    () => validateProbeManifest({ ...manifest, tasks: [{ ...manifest.tasks[0], tier: 'extreme' }] }),
    /tier/,
  );
});

test('a task check of every kind needs an expected value', () => {
  const base = { id: 'code-micro-1', activity: 'code', tier: 'micro', prompt: 'p', estimateUsd: 0.01 };
  assert.throws(
    () => validateProbeManifest({ version: 1, tasks: [{ ...base, check: { kind: 'contains' } }] }),
    /check.expected is required/,
  );
});

test('a row with no effort aggregates under the default column', () => {
  const rows = ['micro', 'low', 'medium'].flatMap((tier) =>
    [true, true, true].map((passed) => ({ model: 'mimo-v2.6-flash', effort: null, activity: 'code', tier, passed })),
  );
  const probe = aggregateProbe(rows, { checked: '2026-11-22' });
  assert.equal(probe['mimo-v2.6-flash'].capability.default.code, 2);
  assert.equal(probe['mimo-v2.6-flash'].probe.default.activities.code.attempts, 9);
});

test('graded rows aggregate per activity, effort and tier, and merge over a benchmark prior', () => {
  const rows = [
    { model: 'glm-5.3', effort: 'max', activity: 'code', tier: 'micro', passed: true },
    { model: 'glm-5.3', effort: 'max', activity: 'code', tier: 'micro', passed: true },
    { model: 'glm-5.3', effort: 'max', activity: 'code', tier: 'micro', passed: true },
    { model: 'glm-5.3', effort: 'max', activity: 'code', tier: 'low', passed: true },
    { model: 'glm-5.3', effort: 'max', activity: 'code', tier: 'low', passed: true },
    { model: 'glm-5.3', effort: 'max', activity: 'code', tier: 'low', passed: false },
    { model: 'glm-5.3', effort: 'max', activity: 'code', tier: 'medium', passed: false },
    { model: 'glm-5.3', effort: 'max', activity: 'code', tier: 'medium', passed: false },
    { model: 'glm-5.3', effort: 'max', activity: 'code', tier: 'medium', passed: false },
    { model: 'glm-5.3', effort: 'max', activity: 'docs', tier: 'micro', passed: true },
    { model: 'glm-5.3', effort: 'max', activity: 'docs', tier: 'micro', passed: true },
    { model: 'glm-5.3', effort: 'max', activity: 'docs', tier: 'micro', passed: true },
  ];
  const probe = aggregateProbe(rows, { checked: '2026-11-22', aliases: { 'glm-5.3': ['glm-5.3', 'zai-org/GLM-5.3'] } });
  assert.equal(probe['glm-5.3'].capability.max.code, 0.5);
  assert.equal(probe['glm-5.3'].capability.max.docs, 0);
  assert.equal(probe['glm-5.3'].probe.max.activities.code.attempts, 9);
  assert.deepEqual(probe['glm-5.3'].aliases, ['glm-5.3', 'zai-org/GLM-5.3']);

  const prior = {
    'glm-5.3': {
      aliases: ['glm-5.3'],
      capability: { max: { default: 1, code: 1, docs: 1 }, low: { default: 0.5 } },
      scores: { max: { intelligence: 31.7 } },
      confidence: { max: 'low', low: 'low' },
      sources: ['artificial_analysis'],
    },
  };
  mergeProbe(prior, probe);
  // A benchmark prior is never replaced: probe values only fill cells the prior leaves unknown.
  assert.deepEqual(prior['glm-5.3'].capability.max, { default: 1, code: 1, docs: 1 });
  assert.deepEqual(prior['glm-5.3'].probeDisagreements, [{ effort: 'max', activity: 'docs', probe: 0, prior: 1 }]);
  assert.deepEqual(prior['glm-5.3'].capability.low, { default: 0.5 });
  assert.deepEqual(prior['glm-5.3'].sources, ['artificial_analysis', 'probe']);
  assert.equal(prior['glm-5.3'].confidence.max, 'low');
  // A model the benchmark overlay does not have takes the probe values.
  const unknown = {};
  mergeProbe(unknown, probe);
  assert.deepEqual(unknown['glm-5.3'].capability.max, { default: 0.5, code: 0.5, docs: 0 });
});

test('a launch error measures nothing and a large disagreement keeps the benchmark prior', () => {
  const rows = [];
  const add = (tier, passed) => rows.push({ model: 'm', effort: 'high', activity: 'code', tier, passed });
  for (let i = 0; i < 3; i += 1) add('micro', true);
  for (let i = 0; i < 3; i += 1) add('low', true);
  add('medium', true);
  add('medium', false);
  add('medium', false);
  for (let i = 0; i < 3; i += 1) add('high', true);
  rows.push({ model: 'm', effort: 'high', activity: 'code', tier: 'high', passed: null });
  const probe = aggregateProbe(rows, { checked: '2026-11-22' });
  assert.equal(probe.m.capability.high.code, 3);
  assert.equal(probe.m.probe.high.activities.code.attempts, 12);
  const prior = { m: { aliases: ['m'], capability: { high: { code: 2 } }, scores: {}, confidence: { high: 'low' } } };
  mergeProbe(prior, probe);
  assert.equal(prior.m.capability.high.code, 2);
  assert.deepEqual(prior.m.probeDisagreements, [{ effort: 'high', activity: 'code', probe: 3, prior: 2 }]);
});

test('a saturated probe keeps the benchmark prior for that cell', () => {
  const rows = [];
  for (const activity of ['code', 'docs']) {
    for (const tier of ['micro', 'low', 'medium', 'high']) {
      for (let i = 0; i < 3; i += 1) rows.push({ model: 'm', effort: 'high', activity, tier, passed: true });
    }
  }
  const probe = aggregateProbe(rows, { checked: '2026-11-22' });
  assert.deepEqual(probe.m.capability.high, {});
  assert.equal(probe.m.probe.high.activities.code.saturated, true);
  const prior = { m: { aliases: ['m'], capability: { high: { code: 1 } }, scores: {}, confidence: { high: 'low' } } };
  mergeProbe(prior, probe);
  assert.deepEqual(prior.m.capability.high, { code: 1 });
});

test('a saturated namespaced Luna probe preserves AA ratings and cost scales for both spellings', () => {
  const luna = {
    aliases: ['gpt-6-luna', 'openai/gpt-6-luna'],
    capability: { high: { default: 2 } },
    scores: { high: { costPerTaskUsd: 4, pricing: { output: 2 } } },
  };
  const entries = { 'gpt-6-luna': luna };
  const rows = Array.from({ length: 3 }, () => ({
    model: 'openai/gpt-6-luna',
    effort: 'low',
    activity: 'code',
    tier: 'high',
    passed: true,
  }));
  mergeProbe(entries, aggregateProbe(rows, { checked: '2026-11-29' }));
  assert.deepEqual(Object.keys(entries), ['gpt-6-luna']);
  assert.equal(luna.probe.low.activities.code.saturated, true);
  for (const id of ['gpt-6-luna', 'openai/gpt-6-luna[1m]']) {
    const config = applyEvidenceOverlay({ models: { luna: { id, efforts: ['low', 'high'] } } }, { entries });
    assert.deepEqual(config.models.luna.capability, { high: { default: 2 } });
    assert.deepEqual(config.models.luna.outputScale, { high: 2 });
  }
});

test('Luna probe aliases share tier counts before ratings and disagreements are computed', () => {
  const rows = [
    ...Array.from({ length: 3 }, () => ({ model: 'gpt-6-luna', passed: true })),
    ...Array.from({ length: 3 }, () => ({ model: 'openai/gpt-6-luna[1m]', passed: false })),
  ].map((row) => ({ ...row, effort: 'high', activity: 'code', tier: 'micro' }));
  const overlayOf = (attempts) => {
    const probe = aggregateProbe(attempts);
    assert.deepEqual(Object.keys(probe), ['gpt-6-luna']);
    const entries = { 'gpt-6-luna': { aliases: ['gpt-6-luna'], capability: { high: { default: 0, code: 2 } } } };
    mergeProbe(entries, probe);
    return entries['gpt-6-luna'];
  };
  const entry = overlayOf(rows);
  assert.equal(entry.probe.high.activities.code.attempts, 6);
  assert.equal(entry.probe.high.activities.code.passRate, 0.5);
  assert.deepEqual(entry.capability.high, { default: 0, code: 2 });
  assert.deepEqual(entry.probeDisagreements, [{ effort: 'high', activity: 'code', probe: 0, prior: 2 }]);
  assert.deepEqual(entry, overlayOf(rows.toReversed()));
});

test('caller-supplied benchmark aliases share probe attempts before minimum-count checks', () => {
  const rows = ['glm-5.3', 'zai-org/GLM-5.3', 'zai-org/GLM-5.3[1m]'].map((model) => ({
    model,
    effort: 'high',
    activity: 'code',
    tier: 'low',
    passed: true,
  }));
  const entries = aggregateProbe(rows, { aliases: { 'glm-5.3': ['glm-5.3', 'zai-org/GLM-5.3'] } });
  assert.deepEqual(Object.keys(entries), ['glm-5.3']);
  assert.equal(entries['glm-5.3'].probe.high.activities.code.attempts, 3);
  assert.equal(entries['glm-5.3'].capability.high.code, 1);
});

test('a probe-only model pools bare and long-context IDs before scoring', () => {
  const rows = [
    ...Array.from({ length: 3 }, () => ({ model: 'custom', passed: true })),
    ...Array.from({ length: 3 }, () => ({ model: 'custom[1m]', passed: false })),
  ].map((row) => ({ ...row, effort: 'high', activity: 'code', tier: 'micro' }));
  const selfAliases = { custom: ['custom'], 'custom[1m]': ['custom[1m]'] };
  const result = aggregateProbe(rows, { aliases: selfAliases });
  assert.deepEqual(Object.keys(result), ['custom']);
  assert.equal(result.custom.probe.high.activities.code.attempts, 6);
  assert.equal(result.custom.probe.high.activities.code.passRate, 0.5);
  assert.equal(result.custom.capability.high.code, 0);
  assert.deepEqual(
    result,
    aggregateProbe(rows.toReversed(), { aliases: { 'custom[1m]': ['custom[1m]'], custom: ['custom'] } }),
  );
});

test('DeepSeek catalog spellings aggregate the same measured effort', () => {
  const rows = [
    'deepseek-v4.1-flash-1017',
    'deepseek-ai/DeepSeek-V4.1-Flash-1017',
    'deepseek/deepseek-v4.1-flash-1017',
    'deepseek-flash',
  ].map((model) => ({
    model,
    effort: 'high',
    activity: 'code',
    tier: 'low',
    passed: true,
  }));
  const result = aggregateProbe(rows);
  // The unversioned id moves between builds, so its runs are not the 1017 build's.
  assert.deepEqual(Object.keys(result), ['deepseek-v4.1-flash-1017', 'deepseek-flash']);
  const entry = result['deepseek-v4.1-flash-1017'];
  assert.equal(entry.probe.high.activities.code.attempts, 3);
  assert.equal(entry.capability.high.code, 1);
});
