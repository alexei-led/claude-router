---
worth: later
where: hooks/native-router.mjs:4888
added: 2026-12-13
---
# each route line keeps a state record until the session ends

`$.state` has no delete, so every placed row leaves its record behind. `/router line all` adds one per routed turn.

Unknown: the real size in a long session. A record holds seven small fields, so measure before bounding it.
