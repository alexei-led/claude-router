---
worth: yes
where: tsconfig.json:30
added: 2026-12-14
---
# `types/index.d.ts` can drift from the code

The typecheck includes only `lib/` and `hooks/`; plugin validation alone reads `types/index.d.ts`. `RouterActivityMetrics`
drifted unnoticed in 1.40 and was fixed by hand. Add the file to the tsconfig include, or tie the type to the JSDoc of
`readMetrics`. Adding it alone fails with `TS2304: Cannot find name 'StateFamily'`, a host type.
