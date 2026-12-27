---
worth: yes
where: lib/ui/model/band.mjs:471
added: 2026-12-27
---
# the note about a file sent for a subagent disappears in a narrow band

The agent band keeps the file note only where the whole line fits; otherwise it drops it. No decision row shows what was sent for a subagent, so on a narrow terminal the person cannot learn that a file left the session. A fix keeps a shorter note, or records it where `/router decisions` can show it.
