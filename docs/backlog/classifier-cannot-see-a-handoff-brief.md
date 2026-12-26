---
worth: yes
added: 2026-12-26
---
# a prompt that points to a brief file is rated without the brief

In three months of local sessions, 11% of prompts and 37% of session-opening prompts named a document to read. The
activity came back `uncertain` for 18 of 33 such turn starts and 3 of 75 others.

A local test with `clef-flash` on 90 files, with no correct-tier labels, added up to 4,000 characters of the named file.
The tier changed in 44 cases, mostly upward, `micro` fell from 28 to 9 and `uncertain` activity from 14% to 1%. The top
probability barely moved, so do not use it as the measure.

No classifier API here can call a tool or name a file. All can take one more question, such as whether the context is
enough. Sending file text is a new kind of data for a third party, so it must be off by default, set only in the user
profile, and pass the consultant's secret and path checks. Label real handoffs and compare before release.
