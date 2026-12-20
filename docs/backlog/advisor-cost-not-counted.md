---
worth: later
where: lib/savings.mjs:68
added: 2026-12-20
---
# the report leaves out what Claude Code's advisor costs

When the main model uses Claude Code's advisor, the API response includes the advisor's tokens in a separate
`usage.iterations` entry. In local host probes, the usage exposed to the Mod contained only the main model's tokens;
`serverToolUses` identified the advisor. Router prices the top-level usage counts and does not read `serverToolUses` or
`iterations`, so `/router report`, the band and the savings omit that cost.

On 2.1.332 and 2.1.353 with a scripted local API, Router reported $0.007000 and Claude Code's session usage reported
$0.507. The token counts were made up, so the ratio is not typical or evidence of a real bill.

`later`: worth doing if people use the advisor together with Router. At minimum, mark the reply's cost as incomplete
when `serverToolUses` identifies an advisor. Investigate whether an accurate separate advisor cost is available to the
Mod; the change in session cost also includes concurrent agents and cannot safely be attributed to the advisor alone.
Do not count an advisor as a routing decision, a saving or a loss. Price replies without an advisor as today.
