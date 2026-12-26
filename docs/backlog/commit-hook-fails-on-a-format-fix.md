---
worth: yes
where: scripts/git-hooks/pre-commit:34
added: 2026-12-15
---
# the commit hook rejects a hook-file change that only needs formatting

`biome check --write` on an unformatted `hooks/native-router.mjs` fixes the format, then reports `suppressions/unused`
on `biome-ignore` comments it did not change (lines 4782 and 7900 at 2.2.2), so `--error-on-warnings` fails the commit. It happened 5 times out of 5. The same
check without `--write`, or a second run on the fixed file, is clean: the warnings are false.

The fixed file is left unstaged, so the next commit needs `git add` first. Running `biome check --write` without
`--error-on-warnings` and then a plain `biome check --error-on-warnings` would avoid both.

The same happened on 2026-12-26 with `test/hook-failover.test.mjs`: the fixing run reported
`lint/nursery/useAwaitThenable` on an untouched line, and the plain check of the formatted file was clean.
