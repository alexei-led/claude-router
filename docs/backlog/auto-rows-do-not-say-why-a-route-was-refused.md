---
worth: yes
where: lib/decisions.mjs:224
added: 2026-12-26
---
# Auto rows do not say why a route was refused

Ten `no-route-native` decisions above 160K tokens, and a fallback to the lowest effort, both came from profile
settings: a declared 200K `contextWindow` and a `capability: {}`. Nothing in the decision rows showed it, because only
shadow rows keep `blocked`, `incumbentCap` and `profile`. `no-route-native` also has no sentence in `lib/display.mjs`.

Record those fields in Auto rows too, with the probability of each tier and the count of rated, unrated and excluded
routes. Decide separately whether to keep the current route when every candidate fails only `context-full` and the
session model's window is no larger.
