---
worth: yes
added: 2026-12-26
---
# tests do not notice some removed guards in the hook

A fault check ran 10,228 small faults in `hooks/native-router.mjs` against the unit suite, before and after it was
trimmed. Both suites passed 3,409 of them. Most were not sorted, and many change nothing a person can see. These do:

- the `learned` cache facts passed to the main turn's facts and to the early classification.

The trimmed suite also no longer notices these, which the larger one did:

- a re-run that was rejected counts towards the re-run limit;
- a dropped `await` in `showAccountHold` and before the route line is placed. The old suite failed without naming a test;
- the reset of the offline replay (`0d327960`, `c62b0b70`).

A fix adds one test for the first item. Do not chase the count of the rest.
