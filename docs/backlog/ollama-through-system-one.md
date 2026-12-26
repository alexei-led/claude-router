---
worth: later
where: lib/classifier-apis.mjs:253
added: 2026-12-14
---
# try the System One adapter with Ollama

P1. Ollama uses its own chat adapter, which asks for the route and the activity in two requests. Try the existing
`system-one` adapter at `/v1/systemone`, and keep the chat path for other models.

Unknown: whether it is better. Compare tier, activity, phase, continuation, and cold and warm latency.
