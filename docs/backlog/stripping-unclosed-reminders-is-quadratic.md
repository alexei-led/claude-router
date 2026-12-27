---
worth: later
where: lib/facts.mjs:8
added: 2026-12-27
---
# removing system reminders takes seconds on text with many unclosed tags

The `REMINDER` expression in `stripReminders` scans to the end of the text from every opening tag that has no closing one, so its time grows with the square of the text. A review measured 1.3 s for 850 KB of unclosed tags; 850 KB of `<system-reminder>` alone took 5.8 s on a later run. It runs in the hook on message text. Such text is unlikely in real sessions, such as a pasted file that quotes the tag many times. A fix is a linear scan with `indexOf`, or stopping at the last closing tag; it must remove the same spans.
