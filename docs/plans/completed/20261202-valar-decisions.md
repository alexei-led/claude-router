# Valar Decisions classifiers

## Overview

Add `valar-joey` (`Valar Joey`, `joey-1`) and `valar-elephant` (`Valar Elephant`, `elephant-1`) to Router's built-in classifier catalog. They are opt-in alternatives to Jev, the Clef variants, OpenAI, and Ollama. Jev stays the default. One configured classifier supplies advice per decision; switching a classifier does not switch the execution provider. No ensemble, cross-classifier fallback, new execution preset, policy retuning, or version bump.

Release acceptance is a mergeable, unmerged PR for the tested head, with both real Valar models checked through the branch in Claude Code's terminal UI, required CI checks green, and a complete passing revmux review using Codex work credentials.

## Context and evidence

- [Valar Decisions API](https://docs.valarhq.ai/api-reference/decisions-api/create-a-decision) documents bearer auth, `POST https://api.valarhq.ai/v1/decisions`, `{model, state, questions}`, named `answers`, and arbitrary structured descriptions in `criteria`. Generation models are rejected. `asap` is the default; slower windows hold the synchronous call and are unsuitable for Router's per-decision deadline.
- [Valar models](https://docs.valarhq.ai/models.md) lists both IDs. [Published prices](https://docs.valarhq.ai/pricing-for-agents.md) at discovery show Now input rates of $0.01 and $0.035 per million tokens respectively, with zero-priced output; the [model listing API](https://docs.valarhq.ai/api-reference/models-api/list-the-models-you-can-call) is the authoritative rate card for the caller. Don't hardcode prices or claim one model is more accurate or faster.
- `lib/classifier-apis.mjs` already builds and parses the matching `system-one` format. OpenAI's similarly named protocol is different. `lib/classifier-client.mjs` already bounds the response and deadline, retries eligible failures, and passes normal error codes to existing health/fallback handling. `lib/ui/model/` builds display data for both renderers from the classifier catalog.
- The [ValarCode Claude Code setup guide](https://docs.valarhq.ai/valarcode/claude-code.md) describes proxy-held credentials and direct custom headers. [Coding key provisioning](https://docs.valarhq.ai/valarcode/key-automation.md) does not promise Decisions access. A compatible existing Valar API key can be supplied explicitly; same-account or working generation authentication alone does not establish Decisions entitlement.
- Discovery found a work-profile Valar router file and an agterm session candidate. No credentials, prompt history, or provider responses were retrieved. `revmux config` lists `codex-only`, not `codex-work`; the existing Codex work home and `codex-only` preflight were found. `codex login status` reports a ChatGPT login with the work home. This confirms local login and binaries, not model access, quota, or review completion.

## Solution overview

**Reuse the wire adapter, not another provider's secret slot.** Both entries use `api: 'system-one'`, the canonical Valar Decisions endpoint, one sensitive `valar_api_key` option, and a 3,000 ms initial deadline, subject to live results. Leave `asap` implicit; no new request fields, headers, or runtime dependency. Keep the shared policy and failure handling unchanged. Do not claim idempotency: inherited transient retries may incur another decision charge.

**Explicit credential reuse only.** Use standard option precedence: a nonblank plugin value, `VALAR_API_KEY`, then `CLAUDE_PLUGIN_OPTION_VALAR_API_KEY`. Do not read `OPENAI_API_KEY`, Claude auth/custom headers, the ValarCode proxy, keychain, or CLI auth caches as fallbacks. To reuse a key already supplied by a work-profile launcher, expose that same approved secret as `VALAR_API_KEY` within the isolated launch, not in shell argv, a repo file, or the terminal buffer. If a coding key gets `401`/`403`, or a model gets `404`, distinguish auth from model entitlement; use a Decisions-entitled key or report that gate blocked. Never rebind an OpenAI slot or switch accounts silently.

**Keep the existing trust boundary.** The defaults send the dedicated key as a bearer only to the built-in Valar endpoint. An explicitly edited, trusted profile can override endpoints or map its own credentials, as it can for Jev and Clef; project files cannot change those bindings. Document that a trusted endpoint override receives the configured key and prompt data. Do not introduce a subprocess transport to bypass an engine refusal.

**Use existing UI.** Add catalog rows and a `Valar API key` setup label via the view model, not a new tab or provider-specific renderer. Verify the two IDs remain selectable and distinguishable in compact panes and display `api.valarhq.ai` as destination, with the actual model on the active card. Both rows show the shared missing-key or ready state; latency and health stay keyed by classifier ID. No dataset score badge unless a committed probe legitimately provides it.

## Development and testing approach

Use tests first for the new wire/config/credential behavior and behavior assertions for UI. Mock only system boundaries. Use `test/harness.mjs` for hook and UI coverage and native plugin tests where the host matters. Run the relevant tests after each task, fix failures before proceeding, and update checkboxes and scope as work completes. No authenticated calls in CI. Keep engine calls in `hooks/native-router.mjs`, keep `lib/` pure, and respect `MIN_CLAUDE_CODE`.

## Implementation steps

### Task 1: Register both Decisions models in the catalog

**Files:** `.claude-plugin/plugin.json`, `lib/config.mjs`, `test/config.test.mjs`, `test/classifier-apis.test.mjs`.

- [x] Declare the sensitive `valar_api_key` option and pin both model IDs, endpoint, initial deadline, and shared option in the catalog. Jev stays the default in built-in and custom execution profiles.
- [x] Test the catalog bindings for both IDs and one documented Valar-shaped response through the existing System One parser, including `noul` and optional activity/phase. Reuse existing adapter edge-case coverage rather than repeating its matrix.
- [x] Run config and adapter tests.

### Task 2: Resolve the dedicated Valar credential

**Files:** `hooks/native-router.mjs`, `test/hook-credentials.test.mjs`, `test/classifier-client.test.mjs` if existing HTTP coverage misses a Valar status.

- [x] Add literal environment lookups in the hook. Reuse the existing bearer transport, deadline, retry, and health logic.
- [x] Test option/env precedence and whitespace, missing key with no Valar call, and that configured OpenAI and Valar credentials send only their own bearer and model to the selected built-in endpoint. Test a rejected Valar request keeps the existing baseline without sending it to Jev or Clef; reuse existing auth, transient HTTP and timeout coverage where applicable.
- [x] Run focused hook and transport tests.

### Task 3: Verify selection, setup, and rendering on both surfaces

**Files:** `lib/ui/model/frame.mjs`, `test/key-help.test.mjs`, `test/ui-classifier-terminal.test.mjs`, `test/ui-classifier-graphical.test.mjs`, `test/hook-pane.test.mjs`, `test/ui-surfaces.test.ts`, relevant `test/fixtures/ui-golden/` fixtures.

- [x] Use the existing rows, selection action and secure key setup. Only change renderer layout if compact-width tests show a real clipping issue.
- [x] Test selection of each row, active model/destination, shared missing-key versus ready state, setup/edit instructions using only `valar_api_key`, and switching back to an existing classifier without stale health or response state.
- [x] Test compact terminal and graphical layouts and verify the Classifier tab in the existing native-engine surface suite. Update intentional goldens with `UPDATE_GOLDEN=1` and inspect their diffs.
- [x] Run focused UI tests and `npm run test:plugin`.

### Task 4: Document setup, data handling, and validation

**Files:** `README.md`, `docs/configuration.md`, `docs/user-guide.md`, `docs/native-router.md`, `docs/architecture.md`, `CHANGELOG.md`, `docs/*.svg` and `docs/images/*.png` when rendered output changes.

- [x] Document both models, dedicated key/precedence, one active classifier, explicit reuse and entitlement caveat, the text exchanged, and the existing fallback. Keep prices linked rather than embedded. Add one `Unreleased` entry; no version bump.
- [x] Verify configuration examples resolve through `loadConfig`, and regenerate changed docs screenshots using the project scripts. Keep the existing probe CLIs out of the live gate: the single-call script can print a raw error body, and the bulk activity script bills multiple calls and writes result files. Neither requires a change in this feature.

### Task 5: Verify release acceptance

**Files:** this plan; any code or tests changed by verified findings.

- [x] Run `npm run setup` if needed, then `npm run check`, `npm run typecheck`, `npm test`, `npm run validate`, `npm run test:plugin`, `npm run pack:dry` and `git diff --check`. Confirm required CI on `MIN_CLAUDE_CODE`; if the local engine is newer, do not infer floor compatibility from that run. Run `npm run test:providers` if execution-provider behavior changes.
- [x] Verify live advice and generation for both models and record sanitized evidence and deviations from the original checklist. Move this plan to `docs/plans/completed/` before pinning the review head. Record the final reviewed SHA and CI result in the PR, not a later plan commit. Repeat affected checks and the review if findings change the head.

## Implementation evidence

- Config, wire, hook, UI, and native-engine tests passed. The full local gate passed on Claude Code 2.1.334; CI checks the actual version floor. No execution-provider code changed.
- A direct synthetic probe using the existing Valar credential returned HTTP 200 and parsed advice for Joey (578 ms) and Elephant (243 ms).
- A fresh agterm session used a disposable copy of the Valar execution profile. Profile selection followed by `/reload-plugins` showed each exact classifier ID and `api.valarhq.ai`; automated pane tests covered row selection and native-engine tests covered graphical rendering. Two synthetic generation turns per classifier completed on the configured DeepSeek execution model with live advice, no classifier failures, and reported waits of 683/226 ms (Joey) and 247/246 ms (Elephant). The copied profile then returned to Jev. No normal settings or other sessions were changed.
- **Not verified live:** clicking the rows and saving the project override was in the original live checklist. The live smoke used a disposable profile and reload instead. Automated pane tests exercise selection, save and Undo; the native-engine tests verify the graphical rows. The manual row-selection check remains uncovered by this smoke.

## Post-completion / external gates

**Live Valar and agterm.** Use one approved, matching Claude work Valar profile as the source for a separate agterm session, loading only the worktree Router. Start in a clean test directory or worktree with a disposable profile/config overlay; verify the expected provider and Valar execution baseline, with no reused conversation, existing session edits, or changes to normal installed plugins/profile settings. Pass secrets through the existing secure launcher or plugin option, never CLI arguments, agterm command strings, logs, screenshots or source. Send only synthetic text. If the approved existing Valar key is available as a direct bearer, run one synthetic probe per ID using the branch's request builder and parser in a scratch script. Pin the official URL, disable redirects, require 2xx plus parsed advice, and report only status, normalized answer, and elapsed milliseconds; never dump a provider body or exception details. A standalone probe does not prove Router's actual deadline. For each model, observe the correct host/model in `/router` → Classifier, submit a synthetic routing turn and a continuation, and verify classifier health/latency, an advice-backed decision rather than a baseline fallback, and a completed generation turn through the unchanged Valar execution profile. To cover the live project-override path separately, select each row from the pane and verify the save notice and Undo. Switch back to the original configured classifier and verify its row without sending old work text. Sample several comparable turns if timing approaches the deadline; document observations and change the default only if justified. Missing-key and timeout paths must pass in deterministic tests; a service denial or unavailable session is not live success. Retain only sanitized model IDs, counts, outcomes and timing; remove only temporary overrides we created.

**Codex work review.** Read revmux's linked-worktree and invocation guidance, select the installed `codex-only` roster with `CODEX_HOME` set to the verified work profile, confirm account readiness without inspecting auth files, and preflight that exact setup. Use a pinned base/head range and scratch review outputs, no Valar secrets in reviewer env or context. Complete the review with no degraded sources and no unresolved verified actionable findings; exit 1 is a findings report, not a tool error. Resolve verified findings with tests, then run a fresh round on the resulting head. A quota/auth error or degraded round blocks reporting a pass; do not substitute a personal profile.

**PR.** Commit to `feat/valar-decisions`, push that branch only, and open the authorized PR against `main` once local gates pass. Include sanitized live evidence, check results, and the revmux reviewed SHA. Watch required checks with a bounded waiter; check mergeability and required-review status on the same head and report any blocker. If rebasing or fixes change the reviewed code, repin and rerun the relevant checks and review before calling it ready. If a Decisions entitlement, agterm, CI, or review gate cannot be satisfied, report it as blocked; an already-open PR remains draft or explicitly not release-ready. Do not merge, tag, publish a release, or bump the version.
