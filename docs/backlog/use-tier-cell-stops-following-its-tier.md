---
worth: later
where: lib/config.mjs:528
added: 2026-12-26
---
# A model picked in a cell that uses its tier copies the tier's effort

In the Routes tab, set a cell to **Use tier model**, pick another model there, then change the tier's effort. The cell
keeps the old effort, while a cell that never had an override follows the tier. `editActivity` copies the whole tier
route on purpose: with only the model saved, the merge would take the effort of the built-in cell below the override
instead of the tier's. A fix needs a stored form that says "this model, the tier's effort". Settle first whether
anybody expects the cell to follow.
