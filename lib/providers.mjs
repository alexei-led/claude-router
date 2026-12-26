import { listPrice } from './prices.mjs';

// Execution presets, not classifier services. Prices are API list-price estimates, never a plan bill.
// What these starting routes do and do not claim is in docs/providers.md#built-in-defaults.
const EFFORTS = ['low', 'high', 'max'];
// The host keeps the cache on its own. `lifetimeMs` is how long, measured on real sessions (a hit is a read of at least
// 80% of the previous prompt); `lookbackRequests: null` means no limit on how many other requests may come between.
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const AUTOMATIC = {
  mode: 'automatic',
  effortScope: 'unknown',
  writeMultiplier: {},
  ttlMs: {},
  warmMarginMs: 0,
  lookbackRequests: null,
  lifetimeMs: HOUR,
};
// The effort of a preset's strongest routes: the top level Router may pick on whatever model the route ends up on
// (`asRun`, lib/config.mjs), so `max` on the presets' own models and a lower level on another family's. No file may hold
// it, so it also tells an effort the person inherited from a `max` they wrote.
export const PRESET_TOP = 'preset-top';
const route = (model, effort) => ({ model, effort });
const agents = (light, heavy) => ({
  types: { Explore: light, Plan: 'classify', 'general-purpose': 'classify', 'workflow-subagent': 'classify' },
  light,
  standard: heavy,
  heavy,
  heavyMass: 0.8,
});

export const PROVIDER_DEFAULTS = {
  minimax: {
    models: {
      flash: {
        id: 'MiniMax-M4[1m]',
        ...listPrice('MiniMax-M4[1m]'),
        contextWindow: 1_000_000,
        billing: 'credits',
        // xhigh is documented but some Claude Code versions serialize it as high; use max instead.
        efforts: ['low', 'medium', 'high', 'max'],
        capability: {},
        strength: 1,
        imageInput: true,
      },
    },
    routes: {
      micro: route('flash', 'low'),
      low: route('flash', 'medium'),
      medium: route('flash', 'high'),
      high: route('flash', PRESET_TOP),
    },
    activities: Object.fromEntries(
      ['code', 'debug', 'plan', 'review'].map((a) => [a, { medium: route('flash', PRESET_TOP) }]),
    ),
    subagents: agents('flash', 'flash'),
    cache: AUTOMATIC,
  },
  mimo: {
    models: {
      flash: {
        id: 'mimo-v2.6-flash[1m]',
        ...listPrice('mimo-v2.6-flash[1m]'),
        contextWindow: 1_000_000,
        billing: 'credits',
        // The Anthropic endpoint documents binary thinking, not granular effort. Keep its default thinking.
        efforts: [],
        capability: {},
        strength: 1,
        imageInput: true,
      },
      pro: {
        id: 'mimo-v2.6-pro[1m]',
        ...listPrice('mimo-v2.6-pro[1m]'),
        contextWindow: 1_000_000,
        billing: 'credits',
        efforts: [],
        capability: {},
        strength: 2,
        imageInput: true,
      },
    },
    routes: {
      micro: route('flash', null),
      low: route('flash', null),
      medium: route('pro', null),
      high: route('pro', null),
    },
    activities: Object.fromEntries(['ops', 'explore', 'docs'].map((a) => [a, { medium: route('flash', null) }])),
    subagents: agents('flash', 'pro'),
    cache: AUTOMATIC,
  },
  kimi: {
    // One model throughout the conversation: K3-family thinking/signatures must survive tool continuations.
    models: {
      k3: {
        id: 'kimi-k3.1-pro[1m]',
        ...listPrice('kimi-k3.1-pro[1m]'),
        contextWindow: 1_048_576,
        billing: 'credits',
        efforts: EFFORTS,
        capability: {},
        strength: 1,
        imageInput: true,
        // Its preserved thinking and signatures are readable only by this model, so a chain cannot hand its history over.
        requiresOwnHistory: true,
      },
    },
    routes: {
      micro: route('k3', 'low'),
      low: route('k3', 'high'),
      medium: route('k3', 'high'),
      high: route('k3', PRESET_TOP),
    },
    activities: Object.fromEntries(
      ['code', 'debug', 'plan', 'review'].map((a) => [a, { medium: route('k3', PRESET_TOP) }]),
    ),
    subagents: agents('k3', 'k3'),
    // Moonshot's own API keeps a cache for five minutes unless the request asks for more.
    cache: { ...AUTOMATIC, lifetimeMs: 5 * MINUTE },
  },
  deepseek: {
    models: {
      flash: {
        id: 'deepseek-flash[1m]',
        ...listPrice('deepseek-flash[1m]'),
        contextWindow: 1_000_000,
        billing: 'credits',
        efforts: EFFORTS,
        capability: {},
        strength: 1,
        imageInput: true,
      },
    },
    routes: {
      micro: route('flash', 'low'),
      low: route('flash', 'high'),
      medium: route('flash', 'high'),
      high: route('flash', PRESET_TOP),
    },
    activities: Object.fromEntries(
      ['code', 'debug', 'plan', 'review'].map((a) => [a, { medium: route('flash', PRESET_TOP) }]),
    ),
    subagents: agents('flash', 'flash'),
    // DeepSeek's own API: its documentation says hours to days, and replies read the cache 100% of the time after 3 hours.
    cache: { ...AUTOMATIC, lifetimeMs: 24 * HOUR },
  },
  zai: {
    models: {
      flash: {
        id: 'glm-5.3-flash[1m]',
        ...listPrice('glm-5.3-flash[1m]'),
        contextWindow: 1_000_000,
        billing: 'credits',
        efforts: EFFORTS,
        capability: {},
        strength: 1,
        imageInput: true,
      },
      glm: {
        id: 'glm-5.4[1m]',
        ...listPrice('glm-5.4[1m]'),
        contextWindow: 1_000_000,
        billing: 'credits',
        efforts: EFFORTS,
        capability: {},
        strength: 2,
        imageInput: true,
      },
    },
    routes: {
      micro: route('flash', 'low'),
      low: route('flash', 'high'),
      medium: route('glm', 'high'),
      high: route('glm', PRESET_TOP),
    },
    activities: {
      ...Object.fromEntries(['code', 'debug', 'plan', 'review'].map((a) => [a, { medium: route('glm', PRESET_TOP) }])),
      ...Object.fromEntries(
        ['ops', 'explore', 'docs'].map((a) => [
          a,
          { medium: route('flash', 'high'), high: route('flash', PRESET_TOP) },
        ]),
      ),
    },
    subagents: agents('flash', 'glm'),
    cache: AUTOMATIC,
  },
};

// A provider is an identifier, never a path. Unknown providers may supply a complete standalone profile.
export function providerName(value) {
  if (value == null || value === '') return 'anthropic';
  if (typeof value !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(value))
    throw new Error('invalid router provider identifier');
  return value;
}

export function providerFile(value) {
  const provider = providerName(value);
  return provider === 'anthropic' ? 'router.json' : `${provider}-router.json`;
}

// The band's name for a profile other than ~/.claude/router.json: the config folder, without its leading dot, unless it
// is ~/.claude, then the provider unless it is Anthropic. Two accounts that run the same provider stay apart:
// "claude-team · model-proxy" and "model-proxy". Null for the default profile.
export function profileLabel(dir, home, provider) {
  const folder = dir.replace(/\\/g, '/').replace(/\/+$/, '');
  const homePath = (home ?? '').replace(/\\/g, '/').replace(/\/+$/, '');
  const named = folder !== `${homePath}/.claude` ? folder.slice(folder.lastIndexOf('/') + 1).replace(/^\./, '') : '';
  return [named, provider === 'anthropic' ? '' : provider].filter(Boolean).join(' · ') || null;
}

export const canonicalModel = (id) => (typeof id === 'string' ? id.replace(/\[1m\]$/, '') : id);

// The models Router never picks by itself are told by their own id: an alias is free text, and a short effort list says
// nothing about the family.
export const isFable = (id) => /(?:^|[./:])(?:claude-)?fable(?:-|$)/i.test(canonicalModel(id) ?? '');
// GLM, Kimi, DeepSeek and MiniMax offer no xhigh, so their `max` is the ordinary level after high.
export const ordinaryMax = (id) => /(?:^|[./:])(?:deepseek|glm|kimi|minimax)(?:[-.]|$)/i.test(canonicalModel(id) ?? '');

export function executionDefaults(provider, defaults) {
  if (provider === 'anthropic') return defaults;
  return {
    ...defaults,
    models: {},
    routes: {},
    activities: {},
    subagentRouting: 'off',
    subagents: { types: {}, light: '', standard: '', heavy: '', heavyMass: 0.8 },
    cache: AUTOMATIC,
    ...(Object.hasOwn(PROVIDER_DEFAULTS, provider) ? { subagentRouting: 'on', ...PROVIDER_DEFAULTS[provider] } : {}),
  };
}
