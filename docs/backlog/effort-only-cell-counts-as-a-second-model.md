---
worth: yes
where: lib/costs.mjs:59
added: 2026-12-26
---
# An override that sets only an effort counts as a second model

`isEffortOnly` collects `route.model` from every activity cell. A cell with only an `effort` has none, so `undefined`
counts as a second model. In a DeepSeek profile with `activities.docs.high` set to `{ "effort": "max" }`, every route
still runs Flash, but Usage shows a savings comparison and the band loses the effort mix. Read the model from the
resolved route. Found in review, not reproduced here.
