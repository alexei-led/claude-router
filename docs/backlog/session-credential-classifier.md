---
worth: later
where: lib/classifier-apis.mjs:283
added: 2026-12-13
---
# classify with the session credentials, without a separate key

A 1.41 candidate: the 1.40 spike ended in a conditional go for an opt-in prototype, with no change to the default.
Blocked by `model-complete-untested-on-floor`.

Unknown, and to be measured before any design, in the terminal and on desktop:

- p50 and p95 latency for a short structured answer on the fastest allowed model, cold starts and failures included.
- Routing quality against the current classifier. Validate every response.
- Who is billed: subscription, API key, and the limits of each.
- Whether the call fires Router's own `turn.*` or `agent.*` hooks and recurses.

Live or billed runs need the maintainer's approval. A design must keep these:

- Session credentials do not mean Anthropic. A configured provider or gateway can receive the text, so keep the provider
  boundaries. Build the text through `stateOf` so that masking applies; masking is pattern-based, not a guarantee.
- A turn without advice behaves as it does today.

If the measurements fail, Ollama stays the explicit zero-key option. Do not select it automatically without measuring
detection first: it needs a running server and a pulled model, a cold load can exceed its 5-second timeout, and a
reachable server does not prove that the model is installed or warm.
