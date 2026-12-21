---
worth: later
where: lib/consultant.mjs
added: 2026-12-21
---
# Cap consultant output at the selected model's limit

Claude Code 2.1.332 documents a tool-less completion limit of the lower of the model's own output limit and 64,000 tokens, but does not expose the per-model limit to a Mod. Router applies the host ceiling and its own price and context checks. A model with a smaller output limit can reject a consultation that would otherwise fit; Router continues without advice. Use a host-provided limit if one becomes available. Verify it on a supported smaller-output model without probing or retrying on users' live turns.
