---
worth: yes
where: hooks/native-router.mjs:1862
added: 2026-12-27
---
# a resumed session can lose its saved mode, and a keyword glued to a huge word is lost

Two leftovers of the 2.4.0 review.

Pruning lists the dead `mode:`, `routing-mode:` and setup keys at session start and deletes them later, in the fold. A session among them that is resumed before its key is deleted reads its saved mode, then loses it, so the next reload falls back to the setup, project or profile. It needs more than 100 saved modes. Read from the code, not reproduced. A fix must not delete a key that a running session uses.

The keyword is read from the masked copy of the prompt (`maskedClip`, `lib/facts.mjs`). In a one-line prompt of more than about 133,000 characters, the word at the masking cut is dropped whole, since it can be half a secret. A keyword with no space after it is part of that word when what follows has no space either, or is one masked value: `maxthink:` and 140,000 characters of base64, or `maxthink:{"token":"…"}`, shrink to the cut marker alone. A keyword or a slash command with a space after it is kept. A fix must not send anything the mask removes.
