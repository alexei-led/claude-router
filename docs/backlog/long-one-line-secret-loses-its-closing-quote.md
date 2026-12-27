---
worth: yes
where: lib/facts.mjs:140
added: 2026-12-27
---
# a very long one-line secret can reach the classifier in part

Security. `maskedClip` masks a text of more than twice its window (`maxTextChars` + 65,536, about 66,700 characters by default) at its two ends only. In a one-line JSON text such as `{"password":"…140,000 characters…"}` the cut drops the closing quote the JSON pattern needs, so the start of the password stays in the clipped head and is sent. Reproduced with `maskedClip` at the default limit: a 140,000-character value leaks, one of 70,000 does not, because the whole text is then masked. A fix must leave no part of an unfinished secret in the kept head, keep the masking time bounded, and add this case to the tests.
