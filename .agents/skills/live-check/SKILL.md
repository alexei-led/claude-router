---
name: live-check
description: Check Router in a real Claude Code session in agterm, with the plugin loaded from this checkout. Use when asked to validate, test or try a change live, in agterm or with real Claude, and before a release that changes the hook, the band or the pane. NOT for unit or engine tests (npm test, npm run test:plugin), and NOT for driving other agterm sessions (agterm).
---

# Live check

Needs agterm. The session runs on Haiku and each prompt is a real, paid turn.

```sh
npm run live -- start                 # add claude arguments after it, such as --continue
npm run live -- say "/router"         # sends a prompt or a command, waits, prints the screen
npm run live -- click "Usage"         # a button drawn as [ Usage ]
npm run live -- screen
npm run live -- stop                  # always, also after a failure
```

When `start` says that a session is still open, it can belong to another checkout: ask the person before you stop it.

1. List what the change should show: a band segment, a pane line, a route or a toast. Check each one, and one case that must not change.
2. After an edit, `stop` and `start` again: the session runs a copy of the plugin.
3. Read the route and its reason from the `router decision` lines of the debug log that `start` names. A toast is gone in seconds, so look for `$.ui.toast` there.
4. Report what you saw for each item, with the line from the screen or the log. Say what you did not check.

- To force a setting, write `~/.cache/router-live/project/.claude/router.local.json` before `start` and delete it after. `{"routingEngine":"shadow"}` records what classic Auto would pick (to check Auto itself, set `"auto"`); `{"classifiers":{"jev":{"timeoutMs":1}}}` makes the classifier fail.
- To keep Claude's model for a check, run `npm run live -- say "/router off"` after `start`. `shadow` does not do this: the table engine still routes every turn.
- Save in the pane keeps the override in the plugin store for the live project, and later live checks from any checkout start with it. Press Save only to test saving, then remove it with **Clear overrides** and **Clear all**.
- Do not confirm a `/model` switch: it saves the model as the person's default in `~/.claude/settings.json`. To test a switch, open `/model` and press Esc, or press `s` for this session only.
- Press **Keep**, never **Delete**, after **Delete history**: the records are shared with other checkouts.
- A Select control shows no focus in the text, so ask the person to use it. Folder trust is also theirs to accept.
