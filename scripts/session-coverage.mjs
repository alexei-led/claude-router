// Read-only inventory. Never import user code, read credentials or print private scores.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CODEX_EVIDENCE_IDS } from '../lib/codex-evidence.mjs';
import { EFFORTS, loadConfig } from '../lib/config.mjs';
import { applyBundledEvidence, applyEvidenceOverlay, parseEvidenceOverlay } from '../lib/evidence-apply.mjs';
import { PROVIDER_DEFAULTS } from '../lib/providers.mjs';

function overlay() {
  try {
    const data = parseEvidenceOverlay(
      readFileSync(join(homedir(), '.config', 'claude-router', 'evidence.local.mjs'), 'utf8'),
    );
    if (!data?.entries) throw new Error('invalid overlay');
    return data;
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw new Error('Cannot read local evidence overlay');
  }
}
const local = overlay();
const rows = [];
for (const provider of ['anthropic', 'openai', ...Object.keys(PROVIDER_DEFAULTS), 'gateway']) {
  const config =
    provider === 'openai'
      ? {
          provider,
          autoPolicy: 'session',
          models: Object.fromEntries(CODEX_EVIDENCE_IDS.map((id) => [id, { id, efforts: EFFORTS }])),
        }
      : provider === 'gateway'
        ? {
            provider,
            autoPolicy: 'session',
            models: Object.fromEntries(
              [
                'hf:deepseek-ai/DeepSeek-V4.1-Flash-1214',
                'hf:zai-org/GLM-5.3-Flash',
                'zai-org/GLM-5.3',
                'glm-5.4',
                'hf:moonshotai/Kimi-K3.1-Pro',
              ].map((id) => [id, { id, efforts: ['low', 'high', 'max'] }]),
            ),
          }
        : loadConfig({ provider, userFile: { autoPolicy: 'session' } });
  const base = applyBundledEvidence(config);
  const effective = applyEvidenceOverlay(base, local);
  for (const [alias, spec] of Object.entries(config.models)) {
    const efforts = spec.efforts.length ? spec.efforts : ['default'];
    const covers = (model, key) =>
      Number.isFinite(model.capability?.[key]) || Number.isFinite(model.capability?.[key]?.default);
    rows.push({
      provider,
      id: spec.id,
      slots: efforts.length,
      shipped: efforts.filter((e) => covers(base.models[alias], e)).length,
      provisional: effective.models[alias].provisional ?? [],
      effective: efforts.filter((e) => covers(effective.models[alias], e)).length,
      unknown: efforts.filter((e) => !covers(effective.models[alias], e)),
    });
  }
}
console.log(
  JSON.stringify(
    {
      scope: 'default ratings only; OpenAI and gateway slots are hypothetical until confirmed by your gateway',
      local: !!local,
      rows,
    },
    null,
    2,
  ),
);
