---
worth: yes
where: lib/evidence-apply.mjs:81
added: 2026-12-15
---
# Legacy policies do not match `hf:`-prefixed model IDs

Session Auto now resolves attested versions for rating lookup only (`lib/session-identity.mjs` and `test/v2-evidence-session.test.mjs`). This item remains for the older policies, whose behavior is unchanged.

Synthetic (`api.synthetic.new/anthropic`) serves open-weight models under Hugging Face IDs with an `hf:` prefix, for example `hf:moonshotai/Kimi-K3.1-Pro` and `hf:deepseek-ai/DeepSeek-V4.1-Flash-1214`. Its native Messages route accepts only that exact ID, so a profile cannot drop the prefix, and claude-proxy rejects `upstream_model` on native routes.

`exactEntry` compares `canonicalModel(alias) === id`, and `canonicalModel` strips only `[1m]`. The bundled aliases list `moonshotai/Kimi-K3.1-Pro` but not the `hf:` spelling, so every Synthetic route is unrated. Auto then treats them as unknown unless the profile declares `capability` by hand; the user's Synthetic profiles do that today (dotfiles `.chezmoitemplates/synthetic-models`), copying the bundled numbers.

A fix must keep exact matching for other IDs. Options: strip a leading `hf:` in the evidence lookup only, or add the `hf:` spellings to the generated aliases in `scripts/check-evidence.mjs`. The `syn:` aliases (`syn:large:vision` and so on) move to new weights without notice and must stay unmatched.
