---
worth: yes
where: lib/failover.mjs:148
added: 2026-12-26
---
# a local network error or laptop sleep holds the model out

Claude Code reports these as `server_error`, so `classifyFailure` holds the running model and the turn resumes on
another one. Local transcripts from November and December 2026 have 22 model holds. 14 came from client-side errors:
10 "Your computer went to sleep mid-response", 3 "Self-signed certificate detected" and 1 "Connection refused".

Seen on 2.1.1 on 2026-12-26: a laptop slept, Opus `xhigh` was held, and the task continued on Sonnet `low` with a
full cache write of about 177K tokens.

A fix must keep the hold for real provider 5xx errors. The error text is absent on some builds, so the error word
alone must still work there.
