---
worth: yes
where: lib/policy.mjs:70
added: 2026-12-20
---

# a Table failure below the top tier can still lead to a downgrade

At `medium`, Table leaves a repeated failure unused if `high` sends the same model and effort or needs a different
conversation history. The classifier's low votes can then move the session down while the failure is unresolved.

Reproduced in the hook harness: `medium` and `high` both used Opus at `xhigh`. With an edit between two failed checks,
the second low vote still sent Haiku. The history case follows from the compatibility check in `lib/route.mjs`.

A fix must not consume the failure before it can be used: a later activity label can offer a stronger route, as in
`test/activity.test.mjs`, or a later history can make the stronger route compatible.
