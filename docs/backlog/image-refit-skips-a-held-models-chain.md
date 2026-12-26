---
worth: later
where: lib/route.mjs:956
added: 2026-12-26
---
# A text-only model held mid-turn loses its fallback chain when the conversation has images

`continueRoute` moves a turn off a text-only model when a tool returns an image, before it looks at holds. If that
model is also held, the image branch has already picked the strongest tier that reads images, with reason
`model-unavailable`, so `replaceWithheld` never runs: the model's `fallbacks` and `cashCapUsd` are not used.

Example: a medium turn on a text-only GLM, a subagent holds GLM, a tool returns an image, GLM's fallback is Haiku on the
plan, `high` is Opus on credits, 600,000 tokens. Opus runs for an estimated $4.80 write, over the $2 cap, though Haiku
could take the turn. A fix must try the chain first and keep the image branch for a model that is not held.

Two more turns reach the same order, both with an image in the conversation:

- The running model reads images, and the conversation outgrows its window onto a held tier. If no tier reads images,
  the turn goes to the session's model, though the held model's chain names one that could take it.
- A pinned model leaves `availableModels` between two steps, with nothing held. `replaceWithheld` returns the session's
  model without asking whether it reads images, though another tier could take the turn.
