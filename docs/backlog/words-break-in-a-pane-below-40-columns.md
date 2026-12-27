---
worth: later
where: lib/ui/terminal/usage.mjs
added: 2026-12-27
---
# words still break in a pane narrower than 40 columns

Claude Code lets a docked pane go down to 24 columns. All tabs draw there, but an opened breakdown row in Usage breaks model and activity names (`Opu / s / 5.5`), since its name column is 3 cells wide, and its count and cost run together. The Policy tab splits a word, and classifier picker rows are cut. Seen live on 2.1.358 at 24 columns; at 32 the opened rows are whole. The width check in `test/ui-golden.test.mjs` starts at 40. A fix puts the figures under the name, as the cost table does, and lowers that start.
