---
worth: yes
added: 2026-12-27
---
# a model switch never weighs compacting first

Picked for 2.4.0, in shadow only. A switch writes the whole context to the new model's cache. Compacting first writes
only the summary: at 300K tokens a move from Opus to Sonnet costs about a quarter as much in list price.

Compaction is not free. Count three costs: money, time (44 s median over 305 compactions) and lost decisions and
constraints, which transcripts cannot measure (files read again afterwards were small, about 3,400 tokens on average).
At 300K the money returns after about 9 requests on the same model, at 150K after about 20.

Offer it only when the saving over the expected requests clearly wins, the context is large and the work is at a
natural break, with instructions to keep the goal, the failing check and the edited files. First check that the summary
call reads the warm cache: if it does not, the result reverses. `$.session.compact` runs only between turns and is not
verified on `MIN_CLAUDE_CODE`. Today [Router does not initiate compaction](../auto-engine.md). Start by logging what it
would have done, then compare the predicted and actual cost.

The maintainer chose on 2026-12-27 to keep the compaction window itself as it is.
