# Contributing to Acta

Thank you for helping. This file says what is likely to be accepted, how to set up, the house rules, and how a change
gets merged. By taking part, you agree to the [Code of Conduct](CODE_OF_CONDUCT.md) and the [AI policy](AI_POLICY.md).
For a security problem, don't open an issue: see [SECURITY.md](SECURITY.md).

## What is likely to be accepted

- A fix for a bug that has an issue, with a test that shows it.
- A reader that misreads its source: a fixture that copies the source's real shape, with nothing real in it.
- A scrubbing gap: a shape of secret or personal data that a record kept.
- Docs that are wrong, unclear or missing.
- A new field, event type or reader only after its proposal passes the belongs test below and its issue is labelled
  `accepted`. Acta stays small on purpose: it records what an agent did and runs nothing. Proposals that make it call a
  model, run agents, fetch, or store records for an app won't be taken.

## Before you write code

1. A question goes to [Discussions › Q&A](https://github.com/kurvball/acta/discussions), and an idea to Discussions ›
   Ideas. When the maintainer agrees with an idea, they open an issue labelled `accepted`.
2. A bug goes to the bug form, which labels it `needs-triage`.
3. A change to the record goes to the "Propose a change to the record" form, which labels it `proposal`.
4. To take an issue, say so on it. If nobody has replied within 7 days, it's yours.

A pull request links its bug or its accepted issue. Docs fixes and typos need no issue.

## The belongs test

A field, an event type or a reader belongs in Acta when all four hold:

1. **Any agent run can have it.** It records something every agent product meets (a turn, a tool call, an ask, a
   fork), not one product's own concept.
2. **It says what happened, not how to show it.** Words for a screen, layout and colour belong to the app that draws
   the record.
3. **It fits v1 by growing it.** It is an optional field or a new event type; a reader that doesn't know it still reads
   the rest.
4. **A real source fills it.** A reader can fill it from Claude Code, the Agent SDK, the Messages API, snapshots or
   OpenTelemetry, and a synthetic fixture shows how.

An accepted change lands with its schema change (generated), a sample, a fixture and a test, its reference entry, and a
`minor` changeset.

## How fast you'll hear back

- An issue or a pull request gets a first reply within 7 days.
- An issue labelled `needs-info` closes after 14 days without an answer; reopen it any time.
- A pull request closes after 30 days without a response to a review.
- A security report: see [SECURITY.md](SECURITY.md).

## Set up

You need Node 22.18 or later, Git, and pnpm (the version `packageManager` names in `package.json`).

```sh title="Terminal"
git clone https://github.com/kurvball/acta.git
cd acta
pnpm install
pnpm test
```

| Command           | What it does                                                                                                                   |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm build`      | Builds `dist/`: JavaScript and type declarations.                                                                              |
| `pnpm test`       | Runs the tests with Vitest, one worker.                                                                                        |
| `pnpm lint`       | Checks private names, no Ashlar baseline, the docs' voice and the committed records, then Prettier, oxlint and `ashlar check`. |
| `pnpm typecheck`  | Runs `tsc --noEmit`.                                                                                                           |
| `pnpm schemas`    | Writes `schema/v1/` from the model; a test fails when they drift.                                                              |
| `pnpm smoke`      | Packs Acta, installs the tarball in a fresh project, loads every export and runs `acta` there.                                 |
| `pnpm docs:build` | Builds the docs site, and fails on any warning or on any internal link or anchor that leads nowhere.                           |

All of them pass before a pull request is merged, and CI runs them on Node 22 and 24. A Windows job runs the
typecheck, the tests, the build and the smoke test, so nothing may assume POSIX paths or a POSIX shell.

## House rules

### Ashlar at zero

`ashlar check` passes with every rule on and no baseline: there is no `ashlar.baseline.json`, and CI fails if one
appears.

### No comments in code

Ashlar's `no-comment` rule fails on any comment in code, tests included. If a line needs explaining, give it a better
name, or write a test that shows what it does. Props are documented on the docs site, and a check fails a prop that has
no row in its reference page.

### The record only grows

Within v1, a change to the record is an optional field or a new event type, and readers ignore what they don't know. The
schemas are generated from the model (`pnpm schemas`), stand alone, and name no private project. A changed shape is a
major release and a new `schema/v2/`.

Each command's JSON is an output contract: CI runs the scenarios in `contracts/` through Rehearse and compares them with
the base branch, and a change there is announced in the pull request's changeset, as RELEASING.md says.

### No private names

Acta was designed beside private projects, and it is meant to be public. No file, path, commit message, branch name,
pull request title or body names them. `scripts/private-names.ts` keeps only a SHA-256 hash of each name and fails CI
when one appears. [AGENTS.md](AGENTS.md) says how to check before you push.

### No real transcripts

A transcript, an Agent SDK stream, a Messages API exchange or a trace may hold secrets and personal data. Tests and
examples use the synthetic fixtures in `test/fixtures/`; never commit a real one, or a record made from one. `pnpm lint`
fails on a tracked file that reads as a transcript outside `test/fixtures/`, and on a committed record that scrubbing
would change.

### Docs in the same pull request

A change that users see, run or read changes the docs in the same pull request, by the docs standard in
[AGENTS.md](AGENTS.md#docs). `pnpm lint` checks what a machine can. A major change also adds its entry to the next
major's upgrade guide, in `docs/src/content/docs/upgrade/`; CI fails without it.

### Commit messages

Say what changed, in plain words, as one sentence. No prefixes such as `feat:`, and no ticket numbers. If the title
can't say why, the body does.

### Versions and the changelog

Every pull request that changes what a user sees adds a changeset: `pnpm changeset`, or without prompts
`pnpm changeset add --patch @kurvball/acta -m "..."`. A change nobody would notice adds an empty one,
`pnpm changeset --empty`. CI fails a pull request that has neither, except one that touches only `docs/`. Never edit the
version in `package.json` or `CHANGELOG.md` by hand: the release does both. [RELEASING.md](RELEASING.md) says how a
release goes and what counts as breaking. Thank an outside contributor by handle in the changeset.

## Branches and pull requests

- One change per pull request, from its own branch off `main`, with the template filled in, CI green and a changeset.
- A pull request is merged with a merge commit: no squash and no rebase, so every commit keeps its message.
- "Allow edits by maintainers" stays on, so the maintainer can finish a branch.
