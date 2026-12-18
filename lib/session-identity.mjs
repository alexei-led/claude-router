// Identity used only for local evidence/AA rating lookup. Never rewrite the model id sent to a provider.
import { EVIDENCE } from './evidence.mjs';
import { canonicalModel } from './providers.mjs';

const evidenceAliases = new Set([
  ...Object.values(EVIDENCE).flatMap((entry) =>
    Array.isArray(entry.aliases) ? entry.aliases.map((alias) => canonicalModel(alias)) : [],
  ),
  // Public Synthetic model-card ID; deliberately distinct from the evidence's 1017 alias.
  'deepseek-ai/DeepSeek-V4.1-Flash-1214',
]);

// A Hugging Face prefix is not a generic namespace alias. Strip it only when its exact, versioned suffix is attested
// by a current evidence entry. Unknown deployments, including a different DeepSeek build, remain distinct.
export function ratingId(id) {
  if (typeof id === 'string' && id.startsWith('syn:')) return id;
  const canonical = canonicalModel(id);
  if (typeof canonical !== 'string' || !canonical.startsWith('hf:')) return canonical;
  const suffix = canonicalModel(canonical.slice(3));
  return suffix !== 'deepseek-flash' && evidenceAliases.has(suffix) ? suffix : canonical;
}
