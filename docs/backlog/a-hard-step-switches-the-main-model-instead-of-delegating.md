---
worth: yes
added: 2026-12-27
---
# a hard step switches the main model where a subagent could take it

The bet the maintainer chose to prototype on 2026-12-27, under `experiments/`, with no change to the defaults. A switch
of the main model on a large context pays a full cache write, and again on the way back. A fresh subagent on the
stronger model starts with a small context and leaves the main cache in place.

Take a few hard turns from history, run both ways, and compare the graded result and the cost. Drop it if quality is
lower, or the brief has to be nearly as large as the context. See also
[the move to Opus without a measured gain](auto-switches-to-opus-without-measured-gain.md).

2026-12-27: [the offline cost harness](../../experiments/delegate/README.md) is built. On recorded turns, delegating was
cheaper on most turns of 7 or more requests and on few shorter ones, with a modeled subagent. Open: a paired live run
for quality and the real brief size (billed, so it needs the maintainer's yes), and a signal for a long step before it
starts.
