import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyEvidenceOverlay, parseEvidenceOverlay } from '../lib/evidence-apply.mjs';

const model = (extra = {}) => ({ id: 'test-model', efforts: ['low', 'high'], capability: {}, ...extra });
const config = (models) => ({ provider: 'anthropic', models });
const overlay = (entries) => ({
  checked: '2026-11-22',
  source: 'https://artificialanalysis.ai/',
  tier: 'free',
  entries,
});
const entry = (aliases, capability) => ({
  aliases,
  capability,
  scores: {},
  confidence: {},
  sources: ['artificial_analysis'],
});

test('an overlay seeds a model matched by a canonical id or alias', () => {
  const seeded = { low: { default: 1, code: 1.5 }, high: { default: 2, code: 2.5 } };
  for (const [configuredId, key, aliases] of [
    ['glm-5.3[1m]', 'glm-5.3', ['zai-org/GLM-5.3']],
    ['zai-org/GLM-5.3[1m]', 'glm-5.3', ['zai-org/GLM-5.3']],
    ['glm-5.3[1m]', 'zai-glm-5.3', ['glm-5.3[1m]']],
  ]) {
    const result = applyEvidenceOverlay(
      config({ glm: model({ id: configuredId }) }),
      overlay({ [key]: entry(aliases, seeded) }),
    );
    assert.deepEqual(result.models.glm.capability, seeded, `${key} / ${configuredId}`);
  }
});

// Legacy policies match an id by its spelling as written, then without a leading `hf:`.
const kimiRating = { low: { default: 1 }, high: { default: 2 } };
const flashRating = { low: { default: 0 }, high: { default: 1 } };
const hfEvidence = {
  'kimi-k3.1-pro': entry(['moonshotai/Kimi-K3.1-Pro'], kimiRating),
  'deepseek-flash': entry(['deepseek-ai/DeepSeek-V4.1-Flash-1017'], flashRating),
};
const legacyCapability = (id, entries) =>
  applyEvidenceOverlay(config({ m: model({ id }) }), overlay(entries)).models.m.capability;

test('a legacy policy rates an hf-prefixed id through its alias without the prefix', () => {
  assert.deepEqual(legacyCapability('hf:moonshotai/Kimi-K3.1-Pro', hfEvidence), kimiRating);
});

test('a legacy policy rates an hf-prefixed id with [1m] through its alias without the prefix', () => {
  assert.deepEqual(legacyCapability('hf:moonshotai/Kimi-K3.1-Pro[1m]', hfEvidence), kimiRating);
});

test('a legacy policy rates an hf-prefixed attested build through its own alias', () => {
  assert.deepEqual(legacyCapability('hf:deepseek-ai/DeepSeek-V4.1-Flash-1017', hfEvidence), flashRating);
});

test('a legacy policy rates an alias that is spelled with hf: by that exact spelling', () => {
  const spelled = { 'kimi-k3.1-pro': entry(['hf:moonshotai/Kimi-K3.1-Pro'], kimiRating) };
  assert.deepEqual(legacyCapability('hf:moonshotai/Kimi-K3.1-Pro', spelled), kimiRating);
});

test('a legacy policy leaves another build of the same model unrated', () => {
  assert.deepEqual(legacyCapability('hf:deepseek-ai/DeepSeek-V4.1-Flash-1214', hfEvidence), {});
});

test('a legacy policy leaves an unattested hf deployment unrated', () => {
  assert.deepEqual(legacyCapability('hf:unknown-org/model-v1', hfEvidence), {});
});

test('a legacy policy never reads a syn: alias as an hf: one', () => {
  assert.deepEqual(legacyCapability('syn:kimi-k3.1-pro', hfEvidence), {});
});

test('a legacy policy rates an hf-prefixed -fast id through a base alias spelled with hf:', () => {
  const spelled = { 'kimi-k3.1-pro': entry(['hf:moonshotai/Kimi-K3.1-Pro'], kimiRating) };
  assert.deepEqual(legacyCapability('hf:moonshotai/Kimi-K3.1-Pro-fast', spelled), kimiRating);
});

test('a legacy policy rates an hf-prefixed -fast id through its base alias without the prefix', () => {
  assert.deepEqual(legacyCapability('hf:moonshotai/Kimi-K3.1-Pro-fast', hfEvidence), kimiRating);
});

test('a -fast id takes the base entry only when no entry names it exactly', () => {
  const base = { high: { default: 2 } };
  const fast = { high: { default: 1 } };
  const cases = [
    ['base key', 'glm-5.3-fast[1m]', { 'glm-5.3': entry([], base) }, base],
    ['base alias', 'zai-org/GLM-5.3-fast[1m]', { 'glm-5.3': entry(['zai-org/GLM-5.3'], base) }, base],
    ['exact key', 'glm-5.3-fast', { 'glm-5.3': entry([], base), 'glm-5.3-fast': entry([], fast) }, fast],
    [
      'exact alias over base key',
      'zai-org/GLM-5.3-fast',
      { 'zai-org/GLM-5.3': entry([], base), other: entry(['zai-org/GLM-5.3-fast[1m]'], fast) },
      fast,
    ],
    [
      'exact entry without a usable cell',
      'glm-5.3-fast',
      { 'glm-5.3': entry([], base), 'glm-5.3-fast': entry([], {}) },
      {},
    ],
    ['another suffix', 'glm-5.3-turbo', { 'glm-5.3': entry([], base) }, {}],
    ['suffix inside the id', 'glm-5.3-fast-preview', { 'glm-5.3': entry([], base) }, {}],
    ['no reverse match', 'glm-5.3', { 'glm-5.3-fast': entry([], fast) }, {}],
    ['one suffix only', 'glm-5.3-fast-fast', { 'glm-5.3': entry([], base) }, {}],
  ];
  for (const [name, id, entries, expected] of cases) {
    const result = applyEvidenceOverlay(config({ glm: model({ id }) }), overlay(entries));
    assert.deepEqual(result.models.glm.capability, expected, name);
  }
});

test('a user-declared capability map wins over the base entry of a -fast id', () => {
  const declared = { low: 0.5 };
  const result = applyEvidenceOverlay(
    config({ glm: model({ id: 'glm-5.3-fast', capability: { ...declared } }) }),
    overlay({ 'glm-5.3': entry([], { high: { default: 3 } }) }),
    { models: { glm: { capability: declared } } },
  );
  assert.deepEqual(result.models.glm.capability, declared);
});

test('a user-declared capability map wins in full and other models still seed', () => {
  const declared = { low: 0.5 };
  const result = applyEvidenceOverlay(
    config({ glm: model({ capability: { ...declared } }), opus: model({ id: 'opus' }) }),
    overlay({
      'glm-5.3': entry(['test-model'], { high: { default: 3 } }),
      opus: entry(['opus'], { high: { default: 2 } }),
    }),
    { models: { glm: { capability: declared } } },
  );
  assert.deepEqual(result.models.glm.capability, declared);
  assert.deepEqual(result.models.opus.capability, { high: { default: 2 } });
});

test('only the efforts a configured model supports are seeded, and preset seeds stay', () => {
  const result = applyEvidenceOverlay(
    config({ glm: model({ efforts: ['medium', 'high'], capability: { medium: 1 } }) }),
    overlay({ 'glm-5.3': entry(['test-model'], { low: { default: 1 }, high: { default: 2 } }) }),
  );
  assert.deepEqual(result.models.glm.capability, { medium: 1, high: { default: 2 } });
});

test('a model with no efforts takes the default capability column', () => {
  const result = applyEvidenceOverlay(
    config({ flash: model({ efforts: [], capability: {} }) }),
    overlay({ flash: entry(['test-model'], { default: { default: 2, ops: 2.5 }, high: { default: 3 } }) }),
  );
  assert.deepEqual(result.models.flash.capability, { default: { default: 2, ops: 2.5 } });
});

test('a malformed overlay or entry is ignored and never throws', () => {
  const base = config({ glm: model({ id: 'glm-5.3' }) });
  const before = structuredClone(base);
  for (const bad of [
    null,
    undefined,
    'text',
    [],
    {},
    { entries: null },
    { entries: [] },
    { entries: { glm: null } },
    { entries: { glm: { aliases: 'not-a-list', capability: { high: { default: '2' } } } } },
    { entries: { glm: { aliases: ['glm-5.3'], capability: 'bad' } } },
    { entries: { glm: { aliases: ['glm-5.3'], capability: { high: [] } } } },
  ]) {
    const result = applyEvidenceOverlay(base, bad);
    assert.deepEqual(result, before);
  }
  assert.deepEqual(base, before);
});

test('valid cells survive beside invalid ones in a malformed capability row', () => {
  const result = applyEvidenceOverlay(
    config({ glm: model({ id: 'glm-5.3' }) }),
    overlay({
      glm: entry(['glm-5.3'], {
        low: 'text',
        high: { default: '2', code: -1, debug: 4, ops: 2.5, plan: 0.25, junk: 1 },
      }),
    }),
  );
  assert.deepEqual(result.models.glm.capability, { high: { ops: 2.5 } });
});

test('applying an overlay returns a new config and never mutates the input', () => {
  const base = config({ glm: model({ id: 'glm-5.3' }) });
  const before = structuredClone(base);
  const result = applyEvidenceOverlay(base, overlay({ glm: entry(['glm-5.3'], { high: { default: 2 } }) }));
  assert.notEqual(result, base);
  assert.notEqual(result.models, base.models);
  assert.deepEqual(base, before);
});

test('the generated module text parses without importing it', () => {
  const value = overlay({ glm: entry(['glm-5.3'], { high: { default: 2 } }) });
  const text = [
    '// Generated by scripts/aa-evidence.mjs from the Artificial Analysis free API.',
    `export const EVIDENCE_LOCAL = ${JSON.stringify(value, null, 2)};`,
    '',
  ].join('\n');
  assert.deepEqual(parseEvidenceOverlay(text), value);
  for (const bad of [null, undefined, 42, '', 'export const OTHER = {};', 'export const EVIDENCE_LOCAL = {'])
    assert.equal(parseEvidenceOverlay(bad), null, String(bad));
});

const score = (costPerTaskUsd, output) => ({ costPerTaskUsd, pricing: { input: 1, output } });
const scored = (aliases, scores, capability = {}) => ({ ...entry(aliases, capability), scores });

test('cost per task over the output price projects a relative output volume per configured effort', () => {
  const result = applyEvidenceOverlay(
    config({ glm: model({ id: 'glm-5.3' }) }),
    overlay({ glm: scored(['glm-5.3'], { low: score(1, 4), high: score(6, 4), max: score(40, 4) }) }),
  );
  assert.deepEqual(result.models.glm.outputScale, { low: 0.25, high: 1.5 });
});

test('a model with no efforts takes the default output scale', () => {
  const result = applyEvidenceOverlay(
    config({ flash: model({ efforts: [] }) }),
    overlay({ flash: scored(['test-model'], { default: score(3, 2), max: score(9, 2) }) }),
  );
  assert.deepEqual(result.models.flash.outputScale, { default: 1.5 });
});

test('output scale is cost data, so a user-declared capability map keeps it and its own capability', () => {
  const declared = { low: 0.5 };
  const result = applyEvidenceOverlay(
    config({ glm: model({ capability: { ...declared } }) }),
    overlay({ glm: scored(['test-model'], { high: score(8, 2) }, { high: { default: 3 } }) }),
    { models: { glm: { capability: declared } } },
  );
  assert.deepEqual(result.models.glm.capability, declared);
  assert.deepEqual(result.models.glm.outputScale, { high: 4 });
});

test('a missing, non-positive or non-numeric cost or price gives no output scale', () => {
  for (const [name, row] of Object.entries({
    absent: undefined,
    text: 'text',
    noCost: { pricing: { output: 2 } },
    noPricing: { costPerTaskUsd: 1 },
    zeroCost: score(0, 2),
    negativeCost: score(-1, 2),
    textCost: score('1', 2),
    infiniteCost: score(Number.POSITIVE_INFINITY, 2),
    zeroPrice: score(1, 0),
    negativePrice: score(1, -2),
    textPrice: score(1, '2'),
    nanPrice: score(1, Number.NaN),
    overflow: score(Number.MAX_VALUE, Number.MIN_VALUE),
  })) {
    const base = config({ glm: model() });
    const result = applyEvidenceOverlay(base, overlay({ glm: scored(['test-model'], { high: row }) }));
    assert.deepEqual(result, base, name);
  }
});

test('bundled Codex evidence seeds only measured supported efforts and respects existing capability', async () => {
  const { applyBundledEvidence } = await import('../lib/evidence-apply.mjs');
  const configs = config({
    sol: model({ id: 'openai/gpt-6.2-sol[1m]', efforts: ['high', 'max'] }),
    luna: model({ id: 'gpt-6-luna', efforts: ['high', 'max'] }),
    variant: model({ id: 'openai/gpt-6.2-sol-fast[1m]', efforts: ['max'] }),
    declared: model({ id: 'gpt-6.2-astra', efforts: ['max'], capability: { max: 1 } }),
  });
  const result = applyBundledEvidence(configs);
  assert.deepEqual(Object.keys(result.models.sol.capability), ['max']);
  assert.equal(result.models.sol.capability.max.code, 2);
  assert.deepEqual(result.models.luna.capability, {});
  assert.deepEqual(result.models.variant.capability, {});
  assert.deepEqual(result.models.declared.capability, { max: 1 });
});

test('bundled seeding keeps unsupported efforts unknown and local or declared policy wins', async () => {
  const { applyBundledEvidence } = await import('../lib/evidence-apply.mjs');
  const base = config({
    limited: model({ id: 'gpt-6.2-sol', efforts: ['low', 'high'] }),
    cleared: model({ id: 'gpt-6.2-sol', efforts: ['max'] }),
    local: model({ id: 'gpt-6.2-astra', efforts: ['max'] }),
    unrelated: model({ id: 'claude-sonnet-5-5', efforts: ['high'] }),
  });
  const seeded = applyBundledEvidence(base, { models: { cleared: { capability: {} } } });
  assert.deepEqual(seeded.models.limited.capability, {});
  assert.deepEqual(seeded.models.cleared.capability, {});
  assert.deepEqual(seeded.models.unrelated.capability, {});
  const result = applyEvidenceOverlay(seeded, overlay({ 'gpt-6.2-astra': entry([], { max: { default: 1 } }) }));
  assert.deepEqual(result.models.local.capability, { max: { default: 1 } });
});

test('a Luna overlay rates its exact namespaced ID and does not assume a fast variant uses the same weights', () => {
  const result = applyEvidenceOverlay(
    config({
      luna: model({ id: 'openai/gpt-6-luna[1m]' }),
      fast: model({ id: 'openai/gpt-6-luna-fast[1m]' }),
    }),
    overlay({ 'gpt-6-luna': entry(['openai/gpt-6-luna'], { high: { default: 2 }, max: { default: 3 } }) }),
  );
  assert.deepEqual(result.models.luna.capability, { high: { default: 2 } });
  assert.deepEqual(result.models.fast.capability, {});
});

for (const [name, prior, patch, expected] of [
  ['partial over a scalar', 1, { code: 2 }, { default: 1, code: 2 }],
  ['default over specific ratings', { default: 1, code: 2 }, { default: 3 }, { default: 3 }],
  ['scalar over specific ratings', { default: 1, code: 2 }, 3, 3],
]) {
  test(`local capability precedence: ${name}`, () => {
    const base = config({ m: model({ capability: { high: prior } }) });
    const result = applyEvidenceOverlay(base, overlay({ 'test-model': entry([], { high: patch }) }));
    assert.deepEqual(result.models.m.capability.high, expected);
    assert.deepEqual(base.models.m.capability.high, prior);
  });
}
