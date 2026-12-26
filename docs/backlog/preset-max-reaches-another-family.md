---
worth: yes
where: lib/config.mjs:390
added: 2026-12-26
---
# A preset's `max` reaches another family's model

In a DeepSeek, z.ai, Kimi or MiniMax profile, these run a Claude or GPT model at `max`, although nobody wrote it:

- A `models.<alias>.id` that replaces a preset's model, on a built-in `max` route or activity cell.
- A partial route or activity cell that names another model with no `effort`, in the profile, a project local file or a
  stored pane override. A cell the preset lacks takes the effort of its tier's route.

In `auto` a partial cell also reads as the person's own choice (`chosenByPerson`, `lib/auto-engine.mjs`). The reverse
gap exists too: a `max` the person writes on a replaced model, equal to the preset's cell, does not read as theirs, so
`auto` leaves it out.

A fix belongs on the fully resolved (model, effort) pair and must know which layer supplied the effort. Do not rewrite
the merged base route: partial routes and stored patches inherit from it, and an inherited `xhigh` that the model does
not list made 2.1.1 patches and profiles invalid.

A first fix kept a list of the cells whose `max` nobody wrote (`presetMax`) on the config and lowered them in
`resolveRoute`. Routes of profiles without such a cell did not change, but a review found these faults, so it did not
ship. A second attempt must cover them:

- In the pane, pick another family's model for a built-in `max` route, then pick `max`. The effort equals the draft's
  base, so Save stores only the model and `xhigh` runs.
- **Restore default** on a cell with an effort of its own wrote the built-in `max` onto the other family's model.
- A model picked in a **use tier model** cell copied the tier's `max` as the cell's own effort.
- Writing the lowered effort into the draft made a partial cell stop following its tier, so the pane showed a route
  that does not run.
- A lowered built-in cell differs from the raw one, so `auto` took it for a route the person wrote, and then picked
  Fable by itself.

The draft needs to know, per field, whether the person wrote it. Comparing values with a base cannot tell.
