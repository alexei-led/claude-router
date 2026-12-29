---
worth: later
where: lib/savings.mjs:184
added: 2026-12-29
---

# the simulated cache of your model does not keep the lifetime it was written under

`compareReply` stores the size and the time of your model's simulated cache, not its lifetime, and judges the old entry
by the lifetime of the current reply. When a session changes between five minutes and one hour, one comparison counts an
expired prefix as readable, or drops one that is still live. Found in review by reading the code; no such change was
seen in local transcripts of 2026-12-22 to 2026-12-29, where every main session wrote one lifetime only. Settled by a
real session that changes, such as a plan that goes into overage. A fix stores the lifetime in the state and still
prices new writes with the current one.
