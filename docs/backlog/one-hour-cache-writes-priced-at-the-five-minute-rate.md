---
worth: yes
where: hooks/native-router.mjs:3825
added: 2026-12-29
---

# one-hour cache writes are priced at the five-minute rate

On 2026-12-29, with 2.4.2, long sessions whose transcripts report `ephemeral_1h_input_tokens` had usage records that
equal their transcript cost with those writes priced at 1.25x input, not 2x. Three sessions matched to the cent
(36.28, 6.77 and 2.73 USD against 42.37, 9.95 and 3.83 USD from the transcripts). Opus spend in those sessions was
understated by 17% to 32%.

One stored trace reply of such a session has `"ttl":"5m"`, so `cacheTtlOf` returned five minutes. The likely cause,
not verified: `subscriber` needs a `five_hour` or `seven_day` entry in `$.session.usage().rateLimits`, and this
account's replies had neither while Claude Code still asked for one hour. A fix must first confirm what `rateLimits`
holds there, and keep five minutes for a session that really writes five-minute entries.
