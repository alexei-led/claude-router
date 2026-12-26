---
worth: maybe
where: lib/route.mjs (continueRoute, replaceWithheld)
added: 2026-12-26
---
# A model that cannot run between two steps can still take the wrong stand-in

Found by review of the image fix in 2.3.0, by reading and with synthetic calls. Each case needs several rare things at
once, and none was seen in a real session.

- **An image arrives on the session's model.** The turn has no tier: its pinned model left `availableModels`, or the
  classifier is out. A tool then returns an image that this model cannot read. The image branch needs `decision.tier`,
  and `replaceWithheld` runs only for a model that is held or not allowed, so the request goes out with the image.
- **The held model also left `availableModels`.** `heldRunning` is false, so the image branch picks the strongest tier
  that reads images and skips the held model's `fallbacks` chain and `cashCapUsd`.
- **The held model also outgrew its window in the same step.** The context branch runs first and picks a tier without
  the chain and the cap.
- **The cap prices another effort.** `underCap` prices the stand-in's own effort. `holdStepEffort` can then keep the
  first request's effort, whose cache can be cold where `effortScope` is `separate`.
- **Replay has no learned cache counts.** `underCap` reads `router.learned`, and the trace does not record it, so a
  replay can pick another stand-in and report a mismatch.
