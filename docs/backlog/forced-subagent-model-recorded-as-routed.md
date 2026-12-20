---
worth: yes
where: hooks/native-router.mjs:3927
added: 2026-12-20
---
# with a forced subagent model, the record names Router's pick instead of the model that ran

`CLAUDE_CODE_SUBAGENT_MODEL_FORCE` together with `CLAUDE_CODE_SUBAGENT_MODEL` beats the model Router sends at
`agent.spawn`. `noteSpawn` still stores `decision.model` as `routedModel`, although `result.model` names the model the
agent started on.

Seen on 2.1.332 and 2.1.353 with a scripted local API, `general-purpose` mapped to `opus` and Haiku forced: the request
and `result.model` were `claude-haiku-5-5`; the store had one agent under `claude-opus-5-5`, moved up. The cost was
right ($0.002), because replies are priced by their own model.

Not affected: `CLAUDE_CODE_SUBAGENT_MODEL` without the force variable (Router's model runs), and a model outside
`availableModels` (Router sends no model override and records the model that ran).

A fix must keep these:

- Record `result.model` when it is there, and count a move only when Router's model is the one that started.
- `docs/architecture.md` says that a spawn hook's model beats `CLAUDE_CODE_SUBAGENT_MODEL`. That holds only without the
  force variable.
