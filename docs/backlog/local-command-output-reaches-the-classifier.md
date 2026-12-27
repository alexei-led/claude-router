---
worth: yes
where: lib/facts.mjs:58
added: 2026-12-27
---
# the output of a local command reaches the classifier as user dialogue

Claude Code writes a local command such as `/reload-plugins` into the conversation as user messages wrapped in `<command-name>` and `<local-command-stdout>` tags. `lib/facts.mjs` strips only `<system-reminder>` blocks, so that text counts as recent user dialogue in the classifier request. 2.3.1 did the same: it has the same filter. Read from the code, not checked in a live session. A fix drops those wrappers, keeps what a person typed, and first records the exact message shapes from a real transcript.
