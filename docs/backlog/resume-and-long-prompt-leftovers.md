---
worth: yes
where: lib/facts.mjs
added: 2026-12-27
---
# a keyword glued to a huge word is lost

A leftover of the 2.4.0 review.

The keyword is read from the masked copy of the prompt (`maskedClip`, `lib/facts.mjs`). In a one-line prompt of more than about 133,000 characters, the word at the masking cut is dropped whole, since it can be half a secret. A keyword with no space after it is part of that word when what follows has no space either, or is one masked value: `maxthink:` and 140,000 characters of base64, or `maxthink:{"token":"…"}`, shrink to the cut marker alone. A keyword or a slash command with a space after it is kept. A fix must not send anything the mask removes.
