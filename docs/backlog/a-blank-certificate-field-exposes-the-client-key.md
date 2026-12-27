---
worth: yes
where: lib/redact.mjs:87
added: 2026-12-27
---
# a blank `client-certificate-data:` line exposes the client key below it

The kubeconfig rule in `redactSecrets` lets a value stand on the line after its name. When `client-certificate-data:` is blank and the next line is `client-key-data: LS0t…`, it takes the second name for the value, so the classifier gets `client-certificate-data: [redacted] LS0t…` with the key in it. Reproduced on a short text with a made-up key; 2.3.1 has the same rule. A blank field written as `""` is safe, and so is a filled one.

In a scratch copy, refusing a value that starts with `client-` fixed it: add `(?!["']?client-)` before the value. A fix must keep a value on the next line masked, and the rule must stay the last one in `redactSecrets`.
