# Session policy: model rating sources

This is an evidence inventory for an opt-in session policy, not a new rating file or a release decision. The current engine, provider profiles and default policy do not change here. The reader is the policy implementer who must decide what can be ranked without treating an unmeasured route as weak.

A **rating** is Router's provisional 0–3 half-step capability prior for an effort and activity. It is not a model's measured probability of success. An **effort** is a request control, not a capability score. Provider documentation, a successful request and a benchmark result do not by themselves establish a Router rating. [Model evidence](../../evidence.md#where-a-capability-comes-from) explains the current precedence and unknown behavior.

## How to read the inventory

- **S**: a shipped, route-derived policy seed. It is a judgment, not a benchmark result. Values are from [`lib/config.mjs`](../../../lib/config.mjs).
- **B**: a low-confidence public-evidence-derived prior that current code can inject. It is not a measured quality level. [`applyBundledEvidence`](../../../lib/evidence-apply.mjs) limits automatic injection to the three IDs in [`BUNDLED_CODEX_IDS`](../../../lib/codex-evidence.mjs), and only when no profile capability or preset map is declared. The configured profile must list the effort.
- **P**: a low-confidence public-evidence-derived prior present in [`lib/evidence.mjs`](../../../lib/evidence.mjs), but **not** injected by the current bundled path for that model. This inventory does not authorize activating it. Some source benchmarks name an effort; others do not. A mapped activity or `default` is a policy interpretation of benchmark data, not a direct measurement of that activity.
- **U**: leave the rating unknown from the checked public sources. It does not mean unsupported or incapable. Do not interpolate an effort, inherit a different model's rating, or rank a model from its price.

The rating after `S`, `B` or `P` is the `default` prior; an activity-specific value can differ. See the exact activity maps and source keys in [`lib/evidence.mjs`](../../../lib/evidence.mjs). A `default` can fill missing activity columns in the engine; it must not be described as a direct measurement of those activities. All `B` and `P` entries below have `low` confidence. Existing profile declarations replace the model's other sources; local overlays can change the result. No local overlay or user profile was inspected, and no Artificial Analysis data is copied here.

## Anthropic preset

All four preset IDs list `low`, `medium`, `high`, `xhigh` and `max` in [`lib/config.mjs`](../../../lib/config.mjs). The model cards below document these controls for the Claude API, subject to their thinking and deployment conditions. Router's own [effort-support fixture](../../../test/fixtures/effort-support.json) identifies which support claims were documented and which had a one-call live probe. Neither source proves this host used a requested effort.

| Exact preset model ID | low | medium | high | xhigh | max | Public record and scope |
| --- | --- | --- | --- | --- | --- | --- |
| `claude-haiku-5-5` | U | S 0 | S 1; P 1 | U | P 1 | Haiku 5.5 card, verified 2026-10-08; [migration](https://platform.claude.com/docs/en/api/migration-2026-10-21); public snapshot has effort-labelled high and max sources. |
| `claude-sonnet-5-5` | U | U | P 2 | P 1.5 | P 2.5 | Sonnet 5.5 card, verified 2026-09-30; [migration](https://platform.claude.com/docs/en/api/migration-2026-10-21); `between_tools` has narrower effort support than adaptive thinking. |
| `claude-opus-5-5` | U | S 2 | P 2.5 | S 3 | P 2.5 | Opus 5.5 card, verified 2026-09-23; [migration](https://platform.claude.com/docs/en/api/migration-2026-10-21). |
| `claude-fable-5-2` | U | U | U | P 2.5 | P 2.5 | Fable 5.2 card, verified 2026-11-09; [model overview](https://platform.claude.com/docs/en/models/fable-5-2/overview). |

The public Fable card and the comment in `lib/config.mjs` describe a FrontierCode comparison at Fable `high`; that is relevant workload evidence, not a Router `high` rating. The seed and public prior for Haiku `high` come from different methods even though their default value matches. Opus `xhigh` S 3 versus `max` P 2.5 is not an ordering proof: they are different methods and data, not a monotonic curve. Do not silently resolve that conflict by filling the gaps.

## Five Codex IDs

These are optional gateway IDs, **not** built-in provider presets. Actual effort support depends on the selected gateway and profile. `low`, `medium`, `high`, `xhigh`, `max` below are the possible Router named slots, not a claim that every gateway accepts every value. The model-card review dates are source review dates, not live verification.

| Exact ID | low | medium | high | xhigh | max | Documented control and source |
| --- | --- | --- | --- | --- | --- | --- |
| `gpt-6.2-sol` | U | U | U | U | B 2 | [OpenAI model page](https://developers.openai.com/api/docs/models/gpt-6.2-sol.md); card verified 2026-11-18 recommends low and medium. The card does **not** verify a complete enum or high/xhigh/max as API settings. |
| `gpt-6.2-astra` | U | U | U | U | B 2.5 | [OpenAI model page](https://developers.openai.com/api/docs/models/gpt-6.2-astra.md); card verified 2026-11-18 has the same enum gap. |
| `gpt-6.1-terra` | U | U | U | U | B 1.5 | [OpenAI model page](https://developers.openai.com/api/docs/models/gpt-6.1-terra.md); card verified 2026-10-27 lists the five named slots plus `none`. |
| `gpt-6.3-astra` | U | U | U | U | U | [OpenAI model page](https://developers.openai.com/api/docs/models/gpt-6.3-astra.md); card verified 2026-12-12 lists the five named slots. No bundled rating. |
| `gpt-6-luna` | U | U | U | U | U | [OpenAI model page](https://developers.openai.com/api/docs/models/gpt-6-luna.md); card verified 2026-12-01 lists the five named slots plus `none`. No bundled rating. |

The `max` B priors come from the committed Terminal-Bench snapshot, not an assertion that a particular endpoint accepts `max`. The bundled map gives the same prior to `default`, `code`, `debug` and `ops`; this does not separately measure diagnosis or production operations. The source is an agent benchmark, not a review or documentation benchmark. A `none` reasoning setting, a model with `efforts: []`, and Router's unresolved session effort are different things. Do not convert one into another or add `none` to a Router profile without an explicit supported mapping.

## Other built-in providers

These are exact IDs and effort lists from [`lib/providers.mjs`](../../../lib/providers.mjs) and [Provider defaults](../../providers.md#model-ids). `[1m]` is a Claude Code context hint. `—` means the preset does not offer that named effort. Preset routes in [Built-in defaults](../../providers.md#built-in-defaults) are starting policies, not implicit numeric capability seeds; all seven models below have empty preset capability maps. The P entries are present in public `lib/evidence.mjs` but are **not** injected by today's bundled Codex-only path.

| Preset ID | low | medium | high | xhigh | max | No-effort `default` | Source and boundary |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `MiniMax-M4[1m]` | U | U | U | — | U | — | M4 card verified 2026-12-11; [MiniMax API guide](https://platform.minimax.io/docs/guides/text-generation.md) lists five efforts. Router omits xhigh because some host builds serialize it as high. The old public MiniMax snapshot is M3.1, not M4. |
| `mimo-v2.6-flash[1m]` | — | — | — | — | — | U | The preset sends no effort. Public snapshot has default-labelled benchmark rows but no capability prior. The local model-card catalog has no exact MiMo record. |
| `mimo-v2.6-pro[1m]` | — | — | — | — | — | P 0 | The preset sends no effort. The snapshot also has explicit per-activity priors; none is a guarantee. Exact MiMo model card not found. |
| `kimi-k3.1-pro[1m]` | U | — | U | — | P 1.5 | — | K3.1 Pro card verified 2026-10-31; [Moonshot release](https://forum.moonshot.ai/t/kimi-k3-1-pro-has-launched-start-exploring-now/629) and direct API controls list low/high/max. Its own-history restriction remains a hard gate. |
| `glm-5.3-flash[1m]` | U | — | U | — | P 0.5 | — | GLM-5.3-Flash card verified 2026-10-28; [Z.ai model guide](https://docs.z.ai/guides/vlm/glm-5.3-flash.md) lists low/high/max on the direct API. |
| `glm-5.4[1m]` | U | — | U | — | U | — | GLM-5.4 card verified 2026-12-12; [Z.ai model guide](https://docs.z.ai/guides/llm/glm-5.4) lists low/high/max. No exact public snapshot entry. |
| `deepseek-flash[1m]` | U | — | U | — | U | — | [DeepSeek updates](https://api-docs.deepseek.com/updates/); the 1214 hosted card verified 2026-12-14 lists low/high/max. The committed snapshot associates this alias with the older 1017 weights: do not transfer its high/max prior without confirming deployment identity. |

The provider [checks](../../../experiments/mod-router/README.md#provider-checks) used small synthetic requests. They establish neither per-effort capability nor repository-task quality. MiniMax checks used M3.1, not M4. The MiMo `default` is a no-routed-effort prior, not a numeric effort or thinking-disabled assertion. The model-card catalog's 1017 and 1214 records explicitly distinguish local 1017 weights from the later hosted `deepseek-flash` alias.

## Gaps and safe handling

1. Keep U cells unknown, including custom models, unlisted efforts, unsupported activity-specific claims, numeric session efforts and unverified gateway transformations. A preset's accepted efforts establish Router configuration, not actual endpoint behavior. Check the selected endpoint and constraints before any later trial.
2. Do not turn P into a shipped rating because it exists in the evidence file. Approve provenance, activity applicability and identity separately; compare against representative work with independent grading. Do not extrapolate from one provider or effort to another.
3. Existing B and S values are priors with different provenance. Preserve user-declared maps and the existing precedence in `lib/evidence-apply.mjs`. Do not silently overwrite a user declaration or merge incompatible scales.
4. Unknown capability must not be read as zero or used as evidence for a downgrade. Keep the current eligibility, history, pins, mode and fallback rules; [Auto target outcomes](../../auto-engine.md#target) describe the actual unknown-only fallback. Evidence coverage does not itself authorize a route, a spending claim or a default change.

Source review: the model-guidance catalog and the exact named records above were read locally; no live endpoint, private profile, private overlay or network was inspected. Review dates describe those records, not current availability. The catalog has no exact MiMo records. The five Codex IDs have no Router provider preset; their listed API support is not proof that a Codex gateway exposes the same controls.
