---
worth: yes
added: 2026-12-20
---
# One unusable classifier answer can keep Auto at high effort

In Auto selected from the pane, or with another effort-first policy, one missing or uncertain
classifier answer can strand the higher effort. When Router has voted for a lower demand but
a move gate still holds the old effort, a turn with no usable answer can return `same-route`.
That decision accepts the lower demand without lowering effort. Later easy turns no longer
see a drop to act on. This was reproduced through the hook on v2.0.1 without the Claude Code
tool-step effort hold, so fixing that hold alone does not fix this case.

A tested fix keeps the drop pending until there is usable evidence or the effort actually
drops. It is held because the full candidate failed the hard-turn quality gate: more later
hard turns start at low effort, and Auto can [wait too long to promote to the stronger
model](auto-effort-step-stalls-at-large-context.md). Fix that delay first, then rerun the
hard-turn quality gate with the pending-drop fix. Keep the usual move checks.
