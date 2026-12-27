---
worth: yes
where: lib/auto-engine.mjs:370
added: 2026-12-27
---
# Auto can move from a plan account at 90% onto a cheaper one at 100%

`preferredPool` sets aside the accounts near their limit (85% or more) only when some plan route stays under it. When every plan account is at 85% or more, none is set aside, so a move at unchanged or lower demand can go from an account at 90% to a cheaper one with a used-up limit, which then fails. Read from the code.

`facts.planFull` names the used-up accounts, so a fix can exclude their routes whenever another eligible route is left. It must keep a route when every account is full, and must not take a regenerating budget for a full one (`lib/quota.mjs`).
