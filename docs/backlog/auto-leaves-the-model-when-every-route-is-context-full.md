---
worth: later
where: lib/auto-route.mjs:345
added: 2026-12-26
---
# `no-route-native` can leave a session model that fits no better than the refused routes

When every candidate fails only `context-full`, Auto sends the request as Claude Code built it, even when the session
model's window is no larger than the current route's. Keeping the current route might be better then. This was seen as
ten `no-route-native` decisions above 160K tokens on a profile that declared a 200K `contextWindow`.

What would settle it: decision rows that show how often this happens with correct window settings (`auto.blocked`), and
whether the request Claude Code built then succeeds. A change here changes which route runs.
