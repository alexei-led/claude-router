---
worth: yes
where: hooks/native-router.mjs:1862
added: 2026-12-27
---
# a resumed session can lose its saved mode, and a huge one-line prompt its keyword

Two leftovers of the 2.4.0 review.

Pruning lists the dead `mode:`, `routing-mode:` and setup keys at session start and deletes them later, in the fold. A session among them that is resumed before its key is deleted reads its saved mode, then loses it, so the next reload falls back to the setup, project or profile. It needs more than 100 saved modes. Read from the code, not reproduced. A fix must not delete a key that a running session uses.

The keyword is read from the masked copy of the prompt (`maskedClip`, `lib/facts.mjs`). A one-line prompt of about 140,000 characters with an `Authorization:` value shrinks to the cut marker alone, so its keyword is lost; one of 14,000 characters keeps it. Whether a slash command is lost the same way was not tested. A fix must not send anything the mask removes.
