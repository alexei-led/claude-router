---
worth: maybe
where: lib/redact.mjs:33
added: 2026-12-27
---
# part of a secret after `client-key-data: <token>` can leave a very long line

In a line longer than about 133,000 characters that holds `client-key-data: <token>…` with no space before the value, and no `</token>` before the masking cut, the kubeconfig rule takes `<token>` and the first word. `redactCutEnd` then no longer sees an open element, so the rest of its value up to the cut can go to the classifier. A grammar-based generator found it 3 times in 760,000 built cases; no real text of this shape is known.

Masking the open element before the other rules is not the fix: it can take the closing quote of a JSON secret, and the same generators then found 13 to 54 leaks in 100,000 cases. Check any change with generated cases against `redactSecrets` on the whole text, not only with the rows in `test/redact.test.mjs`.
