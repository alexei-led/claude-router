---
worth: yes
where: hooks/native-router.mjs:7008
added: 2026-12-13
---
# the transcript can show `/router` without its arguments

After `/router pin high` the reply is correct, but the echoed command can lose `pin high`.

Try the command while idle. Then test without `immediate` and without `argumentHint`, one at a time, with a reload
between changes. If neither helps, report it upstream.
