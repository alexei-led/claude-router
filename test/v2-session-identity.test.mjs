import assert from 'node:assert/strict';
import test from 'node:test';
import { ratingId } from '../lib/session-identity.mjs';

test('strips the context suffix for exact current model identities', () => {
  for (const id of [
    'claude-sonnet-5-5',
    'claude-sonnet-5-5[1m]',
    'openai/gpt-6.2-astra',
    'openai/gpt-6.2-astra[1m]',
    'zai-org/GLM-5.3[1m]',
    'minimax/MiniMax-M3.1-Flash[1m]',
    'moonshotai/Kimi-K3.1-Pro[1m]',
  ])
    assert.equal(ratingId(id).endsWith('[1m]'), false, id);
});

test('strips hf only for exact evidence-attested aliases', () => {
  assert.equal(ratingId('hf:moonshotai/Kimi-K3.1-Pro'), 'moonshotai/Kimi-K3.1-Pro');
  assert.equal(ratingId('hf:moonshotai/Kimi-K3.1-Pro[1m]'), 'moonshotai/Kimi-K3.1-Pro');
  assert.equal(ratingId('hf:zai-org/GLM-5.3'), 'zai-org/GLM-5.3');
  assert.equal(ratingId('hf:zai-org/GLM-5.3-Flash'), 'zai-org/GLM-5.3-Flash');
  assert.equal(ratingId('hf:openai/gpt-6.2-astra'), 'openai/gpt-6.2-astra');
  assert.equal(ratingId('hf:deepseek-ai/DeepSeek-V4.1-Flash-1214'), 'deepseek-ai/DeepSeek-V4.1-Flash-1214');
  assert.equal(ratingId('hf:MiniMax-M3.1-Flash'), 'MiniMax-M3.1-Flash');
});

test('does not normalize synthetic IDs or unrecognized HF deployments', () => {
  for (const id of ['syn:large:vision', 'syn:large:vision[1m]', 'hf:unknown-org/model-v1'])
    assert.equal(ratingId(id), id);
  assert.notEqual(ratingId('hf:deepseek-ai/DeepSeek-V4.1-Flash-1214'), 'deepseek-flash');
  assert.equal(ratingId('hf:deepseek-ai/DeepSeek-V4.1-Flash-1017'), 'deepseek-ai/DeepSeek-V4.1-Flash-1017');
});
