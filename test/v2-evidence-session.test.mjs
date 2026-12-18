import assert from 'node:assert/strict';
import test from 'node:test';
import { EVIDENCE } from '../lib/evidence.mjs';
import { applyBundledEvidence, applyEvidenceOverlay } from '../lib/evidence-apply.mjs';

const seeded = (id, efforts, capability, autoPolicy = 'session', userFile = null) =>
  applyBundledEvidence({ autoPolicy, models: { model: { id, efforts, capability } } }, userFile).models.model
    .capability;

test('bundled Anthropic ratings require session policy', () => {
  const id = 'claude-sonnet-5-5';
  assert.deepEqual(seeded(id, ['high', 'xhigh', 'max'], {}), EVIDENCE[id].capability);
  assert.deepEqual(seeded(id, ['high', 'xhigh', 'max'], {}, 'classic'), {});
});

test('bundled current-model coverage is exact and limited to supported efforts', () => {
  for (const [id, effort] of [
    ['claude-fable-5-2', 'xhigh'],
    ['claude-haiku-5-5', 'high'],
    ['claude-opus-5-5', 'high'],
    ['gpt-6.2-astra', 'max'],
    ['glm-5.3', 'max'],
    ['kimi-k3.1-pro', 'max'],
  ]) {
    const result = seeded(id, [effort], {});
    assert.deepEqual(result, { [effort]: EVIDENCE[id].capability[effort] }, id);
  }
  assert.deepEqual(seeded('deepseek-flash', ['max'], {}), {});
  assert.deepEqual(
    seeded('deepseek-ai/DeepSeek-V4.1-Flash-1017', ['max'], {}).max,
    EVIDENCE['deepseek-flash'].capability.max,
  );
  assert.deepEqual(seeded('claude-sonnet-5-5', ['low'], {}), {});
  assert.deepEqual(seeded('claude-sonnet-5-5-fast', ['high'], {}), {});
});

test('existing preset efforts are retained and bundled data fills only missing efforts', () => {
  const existing = { high: { default: 0, code: 0 } };
  const result = seeded('claude-sonnet-5-5', ['high', 'max'], existing);
  assert.deepEqual(result.high, existing.high);
  assert.deepEqual(result.max, EVIDENCE['claude-sonnet-5-5'].capability.max);
});

test('a profile declaration including an empty capability map denies all bundled cells', () => {
  const base = { autoPolicy: 'session', models: { model: { id: 'gpt-6.2-astra', efforts: ['max'], capability: {} } } };
  assert.deepEqual(applyBundledEvidence(base, { models: { model: { capability: {} } } }).models.model.capability, {});
  assert.deepEqual(
    applyBundledEvidence(base, { models: { model: { capability: { max: 0 } } } }).models.model.capability,
    {},
  );
});

test('unversioned DeepSeek Flash cannot inherit the 1017 bundled or alias overlay rating in session mode', () => {
  const id = 'deepseek-flash';
  const config = { autoPolicy: 'session', models: { model: { id, efforts: ['high', 'max'], capability: {} } } };
  assert.deepEqual(applyBundledEvidence(config).models.model.capability, {});
  const overlay = {
    entries: {
      'DeepSeek-V4.1-Flash-1017': {
        aliases: ['DeepSeek-V4.1-Flash-1017', 'deepseek-flash'],
        capability: { high: { default: 3 }, max: { default: 3 } },
      },
    },
  };
  assert.deepEqual(applyEvidenceOverlay(config, overlay).models.model.capability, {});
  const classic = { ...config, autoPolicy: 'classic' };
  assert.deepEqual(applyEvidenceOverlay(classic, overlay).models.model.capability, {
    high: { default: 3 },
    max: { default: 3 },
  });
});

test('overlay outranks bundled cells while untouched bundled efforts remain', () => {
  const id = 'claude-sonnet-5-5';
  const config = { autoPolicy: 'session', models: { model: { id, efforts: ['high', 'max'], capability: {} } } };
  const bundled = applyBundledEvidence(config);
  const overlay = { entries: { [id]: { capability: { high: { default: 0.5 } } } } };
  const result = applyEvidenceOverlay(bundled, overlay);
  assert.deepEqual(result.models.model.capability.high, { default: 0.5 });
  assert.deepEqual(result.models.model.capability.max, EVIDENCE[id].capability.max);
});
