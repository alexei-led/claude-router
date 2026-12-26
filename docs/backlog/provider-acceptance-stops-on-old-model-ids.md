---
worth: yes
where: experiments/adaptive/stage6-client.mjs:15
added: 2026-12-26
---
# `npm run test:providers` stops before its provider cases

It fails in `runExcursion` with `Stage6: stream identity` on `main` at 2.2.2. `observedRequests` allows only the `sonnet`
and `opus` of `stage6-client.mjs`, which are still `claude-sonnet-5-5` and `claude-opus-5-5`, and the acceptance script
sends the 5.6 models. The DeepSeek, z.ai, MiniMax, MiMo and Kimi cases come later in the script, so they never run,
although CONTRIBUTING names this script as the check for a provider change. Run alone, they pass.

The Stage 6 evidence was recorded on the 5.5 models, so do not change the constants for it. Let the acceptance script
pass the models it allows.
