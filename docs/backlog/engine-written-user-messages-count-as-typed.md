---
worth: yes
where: lib/facts.mjs:334
added: 2026-12-27
---
# messages Claude Code writes itself still count as what a person typed

`userText` drops only the wrappers of local and `!` commands. Claude Code also writes user messages that nobody typed: the body of a loaded skill (the block after `<command-message>`), `<task-notification>` and `<teammate-message>` reports. They still enter the classifier's recent dialogue and the consultant's recent messages. `promptIndex` reads any user message without a tool result as the start of a turn, these and the local command wrappers included, so a command run while a turn works can move where the turn's activity is counted from. `editsOpen` uses the same boundary since 2026-12-29: the feedback of a blocking Stop hook after an edit could hide that edit and let a cheaper move leave an expired cache. Read from local transcripts and the code, not checked in a live session. A fix first records which of these the engine marks, and whether a model turn can follow a `!` command with no typed prompt.
