---
worth: yes
where: lib/ledger-fold.mjs:37
added: 2026-12-26
---
# a session's routing mode override stays in the store for good

`/router mode` writes `routing-mode:<session id>` to `$.store`. Only `/router mode default` (and a switch of setup)
deletes it. `deadKeys` prunes the `mode:` and `setup-use:` keys of old sessions, not these, so the store file, which
every store call reads whole, grows with each session that set a mode. Pass the `routing-mode:` prefix to `deadKeys`
in `refreshAfterStart`, and keep the current session's key.
