---
worth: yes
where: hooks/native-router.mjs:925
added: 2026-12-27
---
# a flush can overwrite a trace it cannot read, written between its two store scans

The trace flush merges with what the first scan read, evicts, reads the traces again and then writes. The second scan only rejects values that could not be read and applies the size limits (`traceAdmission`). If another process replaced the destination between the scans with a record this version cannot read, the write replaces it, which the recorder otherwise promises not to do. It needs a second writer; only Shadow diagnostics are lost. A fix compares the destination with the record the merge accepted and defers or repeats the merge. Add a harness case that replaces the destination between the scans.
