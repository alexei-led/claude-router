---
worth: yes
where: hooks/native-router.mjs:5823
added: 2026-12-25
---

# "invalid router configuration" does not say what is wrong

`configurationError` turns every `loadConfig` failure into "invalid router configuration", so the file and the failed
key are lost. One common cause is a config that is newer than the installed plugin: dotfiles that set `consultant`
(2.1.0) on a machine that still runs an older Router, which answers `consultant is not a known key` for every router
file. The person cannot tell this from a typo.

Name the router file and the setting, and for an unknown key say that the plugin may be older than the file. A fix must
keep errors free of setting values, including those that `JSON.parse` quotes from the file.
