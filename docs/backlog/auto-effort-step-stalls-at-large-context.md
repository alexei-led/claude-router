---
worth: yes
where: lib/episode.mjs:49
added: 2026-12-20
---
# Auto can try higher effort and then wait too long to move to the stronger model

Balanced Auto (the pane's `episode` policy) can raise the working model's effort first.
After that trial, the stronger model is still the target, but the switch has to pass the
upgrade check each turn. In `lib/auto-engine.mjs`, the estimated switch cost raises the
minimum probability. Several answers just below that bar do not add up: only the
current answer contributes probability to the move check.

Deterministic hook reproduction on v2.0.1 and with the Auto effort-hold changes:

1. Use `autoPolicy: "episode"` in Balanced with only Sonnet and Opus available
   (seen with 5.5; the defaults are now 5.6 at the same prices).
   Supply Sonnet ratings `low: 1, high: 2, xhigh: 2.5` and Opus `xhigh: 3`.
2. Give the hook a measured 350,000-token context and a `low` answer (probability 1)
   for the first coding prompt. Then give it a `high` answer (0.99 `high`, 0.01
   `medium`) for coding in the `produce` phase. It goes from Sonnet low to Sonnet
   xhigh for the first hard turn, with Opus xhigh as the target.
3. Give it six more hard prompts with 0.84 `high` and 0.16 `medium`. All six
   keep Sonnet xhigh (`upgrade-pending`). At 350,000 tokens, 0.87 still waits and
   0.88 moves on the first follow-up. At 10,000 tokens, 0.84 moves on that follow-up.

This is a routing reproduction with fake classifier answers and usage, not a model-quality
measurement. A fix must let sustained hard work reach the stronger route without
letting one noisy answer trigger an expensive switch. Keep the switch-cost and eligibility
checks. Retest short bursts and sustained work at both context sizes, then retest the
[held fix for dropped demand](auto-drop-lost-after-unusable-advice.md).
