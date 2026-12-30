---
worth: yes
where: hooks/native-router.mjs:1921
added: 2026-12-30
---

# a pane opened from the band by keyboard does not take keys

Seen on Claude Code 2.1.358 in a 45-column fullscreen terminal. `Ctrl+X Tab` focuses the band and Enter on **Router**
opens the pane, but a digit typed next goes into the prompt, and one more `Ctrl+X Tab` did not change that. A pane
opened with `/router` takes digits. On a phone the band's button is the obvious way in.

Unknown: whether `$.ui.open` with `focus: true` is refused while the band holds the keys, or the engine moves them
back. Wider terminals were not tried.
