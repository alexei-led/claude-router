---
worth: yes
where: lib/facts.mjs:244
added: 2026-12-29
---

# files that another tool edits do not count as edits

`completedSince`, `checkFresh` and `editsOpen` see an edit only as `Edit`, `Write`, `MultiEdit`, `NotebookEdit`, an
agent, or a shell write in `Bash`. A tool from a plugin or an MCP server that writes files, such as one that runs
Python, is not seen. A move to a cheaper route can then pass as a checkpoint, or leave a cold cache, while such edits
are unchecked. Seen by reading the code on 2026-12-29; transcripts of that week held calls to a code-running tool in
sessions that route with Auto or Shadow. A fix must not treat every unknown tool as an edit, or a read-only turn would
never reach a checkpoint.
