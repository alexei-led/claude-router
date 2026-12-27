# Contributing

This guide is for people and for AI coding agents. [AGENTS.md](AGENTS.md) is the short rule list; this file is the full one.

## What this is

Router is a Claude Code Mod: hooks that choose the model and effort of each turn. It has zero runtime npm dependencies. All engine calls live in `hooks/native-router.mjs`; the logic lives in `lib/`. Dev tools are installed under `tools/`, never at the repo root.

## Set up and commands

You need Node 22 or newer (CI runs 24.15.0), `claude` on `PATH`, and `gitleaks` for the git hooks.

1. Run `npm run setup` once per clone. It installs Biome and TypeScript into `tools/` and turns on the git hooks. A new worktree needs no setup: the hooks, `check`, `typecheck` and `format` install missing or old tools themselves.
2. Start Claude Code with the checkout as a plugin. Load only one copy of Router in a session:

   ```sh
   claude --plugin-dir "$PWD" --model claude-haiku-5-5
   ```

3. In Claude Code, run `/plugin configure router` and save your classifier key.

Do not run `npm install` at the root. The root has no lockfile, so Claude Code installs no packages with the plugin. A test fails if a root lockfile appears.

```mermaid
flowchart LR
  E["Edit"] --> T["npm test"]
  T --> C["git commit<br/>Biome fixes, types, ShellCheck, gitleaks"]
  C --> P["git push<br/>npm run verify, gitleaks, PR rules"]
  P --> R["Pull request<br/>CI and PR rules"]
  classDef stay fill:#f1f5f9,stroke:#64748b,color:#0f172a
  classDef core fill:#ecfdf5,stroke:#059669,color:#064e3b
  class E,T stay
  class C,P,R core
```

Every day:

| Command | What it does |
| --- | --- |
| `npm test` | Unit tests, 8 s limit each |
| `npm run verify` | All of CI: `check`, `typecheck`, `test`, `pack:dry`, `validate`, `test:plugin`. Pre-push runs it |
| `npm run check` | Biome lint and format. A warning fails |
| `npm run format` | Fixes format, import order and what Biome can fix safely. The commit does this for staged files |
| `npm run typecheck` | `tsc` over `lib/` and `hooks/` |
| `npm run validate` | `claude plugin validate` on both manifests |
| `npm run test:plugin` | Engine tests, `test/*.test.ts`. The engine refuses some faults that unit tests miss |
| `npm run pr:check` | The PR rules: a CHANGELOG line, and no version change. Pre-push runs it as a warning |
| `npm run live` | Drives a real Claude Code session in agterm with this checkout. The `live-check` skill says how |

Only when the named thing changed:

| Change | Run |
| --- | --- |
| Terminal UI | `npm run docs:images`, then commit `docs/*.svg`. `npm test` fails when a picture is stale |
| Desktop UI (`lib/ui/graphical/`, `lib/ui/model/`) | `npm run docs:desktop-images`, then commit `docs/images/*.png`. Needs Chrome (`CHROME` names the binary). ImageMagick shrinks the files |
| Modes or default routes | `npm run docs:modes`. `npm test` fails when the matrix in `docs/routing.md` is stale |
| A provider | `npm run test:providers`. Loopback API, no credentials, no paid calls |
| Vendor prices | `npm run prices:check`. Add `-- --write` to update `lib/prices.mjs` |
| Activity probe results | `npm run probe:results` |

The commit stages its own fixes. It only checks a file that also has unstaged edits, and every file of a `git commit <path>`, so it never commits an edit you left out.

If a hook fails, it names the fix. Do not skip it with `--no-verify`, because CI runs the same checks.

**Claude Code floor.** The minimum version is `MIN_CLAUDE_CODE` in `lib/config.mjs`, the one place it is written: tests and CI read it from there, so never repeat the number. CI installs exactly that build for `validate` and `test:plugin`. Never use an engine API that exists only in a newer build. `test:plugin` uses the `claude` on your `PATH`, so a green run on a newer build does not prove the floor.

## Architecture

Read [docs/architecture.md](docs/architecture.md) first, in particular Responsibilities and UI layout. The dependency direction is one way:

```
hooks/native-router.mjs  ->  lib/*.mjs  ->  lib/ui/model/  ->  lib/ui/terminal/ | lib/ui/graphical/
```

| You change                | Put it in                                                                                   |
| ------------------------- | ------------------------------------------------------------------------------------------- |
| A routing rule            | `lib/policy.mjs`, `lib/route.mjs`, `lib/activity.mjs`; docs in `docs/routing.md` and `docs/architecture.md` |
| A config key              | `DEFAULTS` and validation in `lib/config.mjs`; document it in `docs/configuration.md`        |
| A `/router` word          | One row in `lib/subcommands.mjs`, one `case` in `runSubcommand` in the hook                  |
| A pane tab                | `lib/panel.mjs` tab table, a model in `lib/ui/model/`, a renderer in `terminal/` and `graphical/` |
| A band segment            | `lib/ui/model/band.mjs`; the band renderers only draw segments                               |
| A colour                  | `lib/ui/tokens.mjs`                                                                          |

Rules that keep the layers apart:

- `lib/` is pure: no `$`, no Node built-ins, `fetch`, `process` or timers (the hook passes them in; Biome refuses them in `lib/**`), no module state.
- `$` is never passed across an import. Every function that takes `$` lives in `hooks/native-router.mjs`; the engine does not follow `$` into an imported function (see the comment at the top of the hook).
- Models are plain data and renderers draw them. A renderer in `terminal/` or `graphical/` takes every fact from the model it draws, not from the loaded config or the `view` state; if it needs a fact, the model carries it. Shared constants such as `TIERS` may be imported.
- Every colour comes from `lib/ui/tokens.mjs`. A renderer that writes its own colour escapes the theme.
- A `ui.render` hook is pure: it writes no state while it draws.
- One source of truth per rule. `SUBCOMMANDS` feeds the command, its argument hint and its typeahead; add to the table, not to three places.

## Code style

- ESM `.mjs` with JSDoc types; model a value that can be missing as missing. The format, lint and type rules live in `biome.json` and `tsconfig.json`.
- A name says what the thing means. A comment says why, not what.
- No speculative options, flags or compatibility shims. Delete dead code; never comment it out. No `TODO` in place of in-scope work: put deferred work in [`docs/backlog/`](#backlog).
- An error names the setting, never its value. Never log or show a key.

## Tests

- Name a test as a sentence of behaviour: `a resumed subagent keeps its first spawn's model`.
- One area per file, named after the unit: `test/<unit>.test.mjs`.
- A matrix is one test over a table with `eachRow` from `test/table.mjs`, which runs every row and names each wrong one.
- A test must earn its place: it catches a fault a user would notice that no other test, golden, type check or lint rule catches. No styling props and no restated constants. Do not test one rule both in `lib/` and again through the hook without a reason. Keep one golden per state, not per width.
- Use the helpers in `test/harness.mjs`: `harness()` (the engine stand-in), `recorder`, `quiet`, `find`, `texts`, `press`. Its element stubs refuse what the engine refuses; do not hand-roll your own.
- Mock only boundaries: network, files, clock, processes. Inject `now`; never wait on a real timer, and never depend on the time zone or machine load. A test with a real child process needs a generous deadline.
- A bug fix starts with a regression test that fails for the right reason. Run it before the fix and read the failure.
- Assert what a person sees: the label equals what pressing the button runs.
- Goldens pin terminal output (`test/fixtures/ui-golden/*.txt`) and routing decisions (`test/fixtures/route-golden.json`). Each row of the routing golden pins a decision that no other row pins. Change them only for an intended UI or routing change: `UPDATE_GOLDEN=1 node --test test/ui-golden.test.mjs test/route-golden.test.mjs`, and name the changed files in the PR.

## Lessons from review

- A label or doc that names a model must be tested against what actually runs. Pin labels went wrong more than once (`CHANGELOG.md` 1.25.0, Fixed).
- Fixing the quoted line is not enough. Search for the same construct everywhere.
- Measure through the hook before you assume a rule holds; a unit test of `lib/` does not prove what the engine does.
- `shownConfig` is the mode-adjusted display config. Do not read it where the configured route runs.
- `turn.start` also fires for subagents. Check `agentId` (the hook starts a main turn only when it is undefined).
- A resumed subagent's spawn can only be refused: it keeps the model of its first spawn.
- A workflow agent's own type does not apply: it is always `workflow-subagent` (`lib/subagents.mjs`).
- `$.store` is one JSON file per plugin: every `get`, `set`, `delete` and `keys` re-reads and parses all of it, and one plugin's store calls run one at a time. A store read in `ui.press`, `ui.render`, `session.start` or `turn.step` holds every other store call behind it, and a 3,000-key store once made `session.start` take 18 s. Keep reads off those paths, read in slices, and never scan every key per turn; `test/hook-ledger-fold.test.mjs` counts the calls.
- Model slots (routes, fallbacks, classifier pins, docs and tests) name only the newest model of each family. Replace a superseded model instead of keeping it beside the new one, and prefer another family's newest over an older model of the same family. Model IDs that Claude Code itself sends stay as the engine sends them.
- Before you delete a `lib/` export or parameter, grep `experiments/` as well. `experiments/mod-router/scripts/trace-eval.mjs` passes `decide()`'s `costs` parameter, and `npm test` runs its tests; removing that parameter once broke two of them.

## Agent skills

Project skills live in `.agents/skills/<name>`, where Pi and Codex find them; `.claude/skills/<name>` links there for Claude Code. `live-check` drives a real session, and `deliver` takes finished work to a release. A skill holds judgment; its commands live in `scripts/`. Delete a skill that no session uses.

## Backlog

`docs/backlog/<slug>.md` holds one deferred bug or idea. Larger work gets a plan in `docs/plans/`. The slug names the problem, not the file it is in.

```markdown
---
worth: yes
where: lib/redact.mjs:22
added: 2026-12-14
---
# the classifier mask misses names such as `myapikey`

What is wrong or missing, how you know, and what a fix must keep.
```

- `worth` is `yes` (worth doing, even if blocked), `later` (the body names what would settle it) or `no` (the body says why not, so nobody raises it again).
- `where` is `path:line`; leave it out when the item has no one place. `added` never changes.
- Before you add an item, search `docs/backlog/` for the same problem and update that file instead.
- Delete the file in the commit that ships the work.

## Pull requests

- Branch from `main` (a `git worktree` is fine). One concern per PR; small commits with conventional prefixes (`fix:`, `feat:`, `docs:`, `test:`, `refactor:`) and a body that says why.
- A user-visible change adds a line to `CHANGELOG.md` under `## Unreleased` (create it if absent), in the user's words; label the PR `skip-changelog` only when it changes `lib/` or `hooks/` and users cannot see the change. Don't bump the version: the maintainer cuts releases.
- Update the docs your change makes stale: the table in [Where each fact lives](#where-each-fact-lives) names the owner of each fact.
- `main` takes changes only through a PR, admins included, once the checks of `ci.yml` and `pr-rules.yml` pass; branch protection enforces this, not the git hooks. Fork PRs need a maintainer to approve the first CI run.

## Releases

The maintainer cuts releases; an agent prepares one only when asked. `npm run release -- prepare|tag|wait|install X.Y.Z` (`scripts/release.mjs`) runs in a `release/X.Y.Z` worktree made from `origin/main`. It edits only local files, refuses while another release PR is open, and prints each next step, so every push, merge and tag stays the maintainer's call. `install` is the exception: it updates the copies of the plugin on your machine. Merge the release PR as a merge commit (`gh pr merge <n> -R alexei-led/claude-router --merge`), because `tag` looks for that merge commit. `release.yml` checks the tag against `main`, `package.json` and the dated changelog section before it publishes; the early `E404 No match found` in its log is the pre-publish check, not a failure.

Don't merge a content PR into `main` while a release PR from an older `main` is open.

## Where each fact lives

Each doc has one reader and owns its facts. Update the owner and link to it from other docs. Do not copy the fact.

| Doc | Owns |
| --- | --- |
| [README](README.md) | What Router is, why to use it, how to install it |
| [User guide](docs/user-guide.md) | Controls, band, pane, commands, troubleshooting |
| [How routing works](docs/routing.md) | Tiers, activities, modes, engines, the default matrix |
| [Configuration](docs/configuration.md) | Every setting, its default and its precedence |
| [Providers](docs/providers.md) | Provider presets, model IDs, custom profiles |
| [Model evidence](docs/evidence.md) | Where a model's capability rating comes from |
| [Architecture](docs/architecture.md) | Event flow, modules, state, failure handling, cost rules |
| [Auto engine](docs/auto-engine.md) | The algorithm of the `auto` engine |
| [Evaluation](docs/evaluation.md) | What is measured, traces and replay |
| [Recorded evidence](experiments/mod-router/README.md) | Probe and acceptance results |
| [Cache economics](experiments/cache-economics/README.md) | Measure cache hits, returns and TTL cost on your own transcripts |
| [Delegating a hard step](experiments/delegate/README.md) | Switching the main model against a subagent, by list cost |
| [Plans](docs/plans) | Open work only. Delete a plan when its work ships |
| [Backlog](docs/backlog) | Deferred bugs and ideas, one file each ([format](#backlog)) |
| [Changelog](CHANGELOG.md) | User-visible changes by version |
