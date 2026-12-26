---
worth: yes
where: lib/config.mjs:567
added: 2026-11-18
---
# failover and model switches are not checked live on the floor build

The 1.40 live QA ran on 2.1.346, not on `MIN_CLAUDE_CODE`: a local npm policy blocks the floor package's `postinstall`.
Install it with scripts allowed first. Still to check:

- On a managed machine, the builtin security plugin passes `classic.StopFailure` on to Router. It did not in the
  recorded probe, see [compatibility checks](../evaluation.md#compatibility-checks). The overload check depends on it.
- A real overload holds the failed model, and the next turn runs another.
- The model picker turns routing off.
- A desktop that attaches late shows the notice once.
