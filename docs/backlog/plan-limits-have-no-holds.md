---
worth: later
where: lib/quota.mjs:1
added: 2026-12-15
---
# a plan account near 100% is not held before it fails

Router reads plan usage (Claude's windows, and Codex and Synthetic through claude-proxy's `/_proxy/quota`) and Auto prefers another account at 85%. Holds still start only after a failure, often without a reset time, so the table engine, pins and a profile with no other route run into the limit. To settle it: see in real sessions whether the 85% preference is enough, then add a pre-emptive hold near 100% that ends at `resets_at`. A reading that is unknown or old must never hold.

The dwell wait also applies to a move away from a full account. Seen on 2026-12-27 in a local rig: the first reading arrived after the first turn had chosen its route, so the session stayed on a 100% account for 8 more requests. Decide whether an account at 100% may skip the wait.

A regenerating budget (Synthetic) needs pacing, not a threshold: compare what is left with the regain rate and spend above a reserve. The quota reply carries `next_regen_at` and `regen_percent`, which Router drops today.

Still unread: Anthropic API key rate limits, prepaid balances (DeepSeek, Kimi, OpenRouter) and the unofficial Z.ai and MiniMax quota endpoints. Unofficial endpoints stay opt-in, in the proxy.
