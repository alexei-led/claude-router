---
worth: yes
where: lib/ui/graphical/now.mjs:392
added: 2026-12-19
---
# The mobile session header clips the band toggle label

In `docs/images/mobile-band-and-now-dark.png`, the **This session** card clips its heading and the **Show session row in band** button label at the right edge. The image at the parent of commit `0a3351b` shows the same clipping, so the Stage 8 picker change did not introduce it.

The image is generated from an HTML approximation, not captured from the real host. Check the same card in the mobile host before treating this as a host defect. If it also clips there, let the heading, hint and toggle fit or wrap at narrow widths. Keep the toggle reachable, its full label legible, and its action unchanged. Add a narrow mobile regression check for both toggle states.
