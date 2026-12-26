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
