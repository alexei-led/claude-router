---
worth: yes
where: lib/cache-loss.mjs:43
added: 2026-12-27
---
# a slow reply can be counted as an expired cache

`observeRouted` passes the time the reply arrived to `cacheLossOf` and `compareYours`, but a cache is warm or cold when
the request is sent. With a 5-minute lifetime, a rewrite on a request sent inside it, answered after it, is named
`ttl` instead of `unexplained`. Seen by reading the code while fixing the same error in the compaction shadow, which now
uses the send time; not reproduced for these two. A fix must keep the reply time for the day and hour a usage record is
kept under, and check what `lastAt` should then be measured from.
