---
worth: yes
where: lib/ui/model/format.mjs:26
added: 2026-12-13
---
# tests set `process.env.TZ` because formatters take no zone

`clockText`, `lib/costs.mjs:181`, `lib/usage.mjs:171`, `lib/decisions.mjs:600` and `lib/holds.mjs:39` use the process
zone, so 15 test files set `process.env.TZ`. Pass the zone in.
