---
worth: yes
added: 2026-12-26
---
# Auto finds no eligible route above 160K tokens on a custom endpoint

10 Auto decisions ended `no-route-native`. All had a context of 160K tokens or more, and every other decision in the
same sessions was at 158K or less. The sessions used a custom endpoint with a token credential. Turns rated demand 3
ran on the session model, Sonnet 5.6 `medium`.

Every Claude model in the default catalog has a 1M window, so the 80% `context-full` rule does not explain 160K.
The cause is unknown. Auto rows do not store why each candidate was excluded; only shadow rows have `blocked`. Record
it first, then reproduce.
