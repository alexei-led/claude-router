---
worth: yes
where: hooks/native-router.mjs:791
added: 2026-12-15
---
# no hook test covers a trace flush that merges a foreign record

`mergeHeld` takes in a record that another session wrote. The reset, eviction and failed-write races have hook tests;
this path has none. Write it before fixing `unreadable-trace-blocks-export`, which changes the same function.
