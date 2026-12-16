# Agent guidance

Guidance for AI agents working in this repository.

## What this repo is

`rs-toolkit` is the npm package `@plainlang/rs-toolkit`. It has two halves:

1. **The installer CLI** (`bin/cli.mjs`): `npx @plainlang/rs-toolkit install|update|uninstall`.
2. **The product** under `content/`: AI-agent skills and rules that teach an agent to author and maintain `***plain` spec files. The CLI copies `content/skills/` and `content/rules/` verbatim into an agent directory, and `content/extensions/<name>/` only when the user selects that extension. There is no build step and no generated output.

`content/skills/regenerate-module/` holds the rs-toolkit regeneration engine. It is an internal skill (`user-invocable: false`) and `regenerate` is its only entry point.

## Commands

```bash
npm test                                                   # full suite
node --test --test-name-pattern="<regex>" "test/**/*.test.mjs"  # one test by name
node --test test/cli.test.mjs                              # one test file
node --test test/regenerate-module/*.test.mjs              # only the regenerate-module script suites
```

- The test runner is Node's built-in `node:test`. Do not add a test framework.
- The scripts in `content/skills/regenerate-module/scripts/` have zero dependencies and must run on Node 18: an agent's host may have an older Node than this repository needs. CI runs their suites on Node 18 and on Windows, so keep the scripts and the suites free of newer APIs.
- When you change a script, update its suite in `test/regenerate-module/`.
- Releases: see [RELEASING.md](RELEASING.md). `package.json` on `main` carries the placeholder version `0.0.0-dev`.

## The installer CLI

`bin/cli.mjs` has zero runtime dependencies and exports its internals for the tests. `test/cli.test.mjs` is the spec for the CLI: update it with every change to install, update or uninstall behavior.

Invariants:

- **install** never overwrites an existing install. It exits 1 and the user runs `update`.
- **update** prunes only files recorded in the install manifest. It never touches the user's own or third-party files.
- **uninstall** deletes only the files in the manifest. It refuses an install that has no manifest.
- **Extensions are never installed by default.** `install --with <name>` copies one, the manifest records it in `extensions`, and `update` keeps it until `update --without <name>`.
- Installing plain-parser (`bin/python-tools.mjs`, `bin/download-uv.mjs`) never fails the install. Integration tests always pass `--skip-plain-parser`.

## Editing `content/`

Everything under `content/` is instructional text that an agent reads, not code. The two exceptions are `content/skills/regenerate-module/scripts/` and `content/skills/load-plain-reference/scripts/check-rs-toolkit-version.mjs`. The second carries its own copy of `compareVersions` from `bin/cli.mjs`, and a test keeps the two identical.

- **`content/skills/load-plain-reference/rules/` is the sole source of truth for writing `.plain`.** Every syntax rule, section-ownership rule, constraint and canonical example belongs in a rule file there. Do not repeat authoring guidance in skills or skill references. The one exception is the rules of an extension, described below.
- **`load-plain-reference` is a router.** Its `SKILL.md` maps the task to the applicable rule files and stays concise. Every file in its `rules/` needs a row in the routing table. A test enforces this, because an unrouted rule is never loaded.
- **An extension is optional content.** `content/extensions/<name>/` mirrors the layout of `content/`. `integrations` ships the `load-integrations` skill, a router like `load-plain-reference` whose own `rules/` is the source of truth for REST API integration specs. Core content must work without it: name the skill ("if `load-integrations` is available") and never one of its files. An extension may link to core rules, as `../../load-plain-reference/rules/<file>.md`. That path resolves once installed, not in the repository.
- **`content/rules/` holds only the `rs-toolkit.md` pointer.** Agents load it in every session, so never put authoring rules there.
- **Example hygiene.** Agents imitate every `.plain` example. A bare-continuation example may appear only in a block labeled BAD, WRONG, `Before:` or `Too complex:`. In every other example each line is a valid `- ` list item, except in `***functional specs***`, where each functionality is a `# <func-id>` heading followed by a free-text body. See `bullet-continuation.md` and `func-specs.md` in the rules.
- **Skills hold procedure, rules hold content.** Each `content/skills/<name>/SKILL.md` has frontmatter with `name` (the directory name) and `description` (a `>-` block that ends in a "Use when…" trigger) and a short imperative body that names the owning rule file instead of restating it. A skill that touches `.plain` content opens with the load-the-rules-first gate; a test enforces the exact sentence. Detail that only some runs need goes in the skill's `references/`. Only `implement-test-scripts` carries an `assets/` directory.
- **The skill surface is small on purpose.** Core ships 12 skills. Do not add one for something a rule file already tells the agent how to write (a concept, a requirement, a linked resource, a module): `add-feature` and `forge-plain` write those from the rules. Every description loads in every session, so keep each to about 350 characters.

### Section ownership

The regeneration engine reads each fact only from its owning section, so a misplaced fact is silently ignored.

| Section | Owns |
|---|---|
| `***definitions***` | concepts as `:CamelCaseToken:` |
| `***implementation reqs***` | how it is built, and everything about `:UnitTests:` |
| `***functional specs***` | what it does: one `# func-id` heading per functionality, each at most 200 changed LOC |
| `***test reqs***` | everything about `:ConformanceTests:` |
| test plain file (`tests/<module>/<func-id>.plain`) | the conformance and acceptance scenarios of one functionality |

For everything else about the `.plain` format, read the rules. For the authoring flow, read `content/skills/forge-plain/SKILL.md`.

## Generated output

Generated output is gitignored and read-only: fix the spec, then regenerate. codeplain writes `plain_modules/<module>/code/` and `plain_modules/<module>/tests/`. The rs-toolkit regeneration engine (`regenerate-module`) writes `plain_module/code/`, `plain_module/tests/`, a copy in `dist/`, and working files in `.rs-toolkit/`. The rules describe the codeplain layout; a skill that reads generated output names both.
