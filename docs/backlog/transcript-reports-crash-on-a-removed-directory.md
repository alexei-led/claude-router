---
worth: later
where: experiments/cache-economics/cache-economics.mjs
added: 2026-12-27
---
# a transcript report crashes when a project directory goes away mid-run

`transcriptFiles` lists a directory and then reads each entry, so a session directory removed in between (a worktree
cleanup) stops the run with `ENOENT: ... scandir`. Seen twice with `experiments/delegate/delegate.mjs`, which reuses it;
a second run passed. `later`: skip the missing entry if it happens often enough to get in the way.
