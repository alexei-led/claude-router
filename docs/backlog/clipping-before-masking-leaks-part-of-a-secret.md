---
worth: yes
where: lib/facts.mjs:59
added: 2026-12-27
---

# clipping a long text before masking can send part of a secret to the classifier

`extractFacts` clips the prompt and each dialogue turn to `context.maxTextChars` (head and tail), and the secret
patterns run on the clipped text. A clip that removes the start of a secret leaves a tail that no pattern knows.

Reproduced on 2026-12-27 with a made-up PEM block in a 900+ character prompt and a limit of 240: the `BEGIN` line was
cut, and the key body and `END` line stayed. Masking the whole text first and clipping after left no key body.
`docs/architecture.md` and `docs/configuration.md` already say that clipping can cause a miss.

A fix masks before it clips, everywhere a text is clipped for a model outside the session: the main turn, the subagent
spawn text, the named file and the consultant packet (check each; only the first two calls of `clip` above were read).
It must keep `context.redactSecrets: false` working and keep the cost of masking a very long text bounded. The
`pi-model-router` sibling masks first and carries private-key block state across parts
(`extensions/privacy/classifier-text.ts`).
