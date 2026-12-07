# Releasing Acta

Acta releases with [Changesets](https://github.com/changesets/changesets). Each pull request carries a small file
saying what it changes and how much; a release gathers those files into a version and a changelog section. Nobody
edits the version in `package.json` or `CHANGELOG.md` by hand. This pipeline is Ashlar's, copied; the differences are
named where they are.

**Why changesets, and not a changelog edited in each pull request:** several agent sessions may work on Acta at once.
When each one adds its line under the same heading, every merge after the first conflicts. A changeset is a file of its
own in `.changeset/`, so parallel pull requests never touch the same lines.

## What a release is

- **A version** follows [semantic versioning](https://semver.org/spec/v2.0.0.html): `major.minor.patch`.
- **A tag** `vX.Y.Z` on the commit that holds that version.
- **A GitHub Release** for the tag, its notes the version's section of `CHANGELOG.md`, with the package's tarball
  (`kurvball-acta-X.Y.Z.tgz`, what `pnpm pack` makes) attached.
- **The docs** on GitHub Pages, at https://acta.kurvball.ca, built from the release's tag, once Pages is on.
- **npm**: the same version of `@kurvball/acta`, published through npm's trusted publishing with provenance, while the
  `NPM_PUBLISH` switch is on; see [Switches](#switches).

The private docs package, `acta-docs`, is never versioned or tagged (`ignore` in `.changeset/config.json`).

## What counts as breaking

Tools and products write records, read them, keep copies of the schemas and call the library. So these are Acta's
public API:

- **The JSON**, as `schema/v1/*.schema.json` describes it: the record, the run model and the canonical form, every
  field, every event type and every closed list of words.
- **The canonical algorithm**, as its reference page specifies it: two records that were equal stay equal. Any change
  to a rule that changes a form raises `CANONICAL_VERSION`, which every form carries, even in a minor release, so a
  tool never compares forms made by different rules.
- **The exports** from `@kurvball/acta` and its subpaths, and what each one means: the types, the reducer, the readers,
  `canonical`, scrubbing and the OpenTelemetry mapping.
- **What a reader produces** from the same input, and what scrubbing removes.
- **The command and its options**: `acta record`, `acta check`, `acta canonical`, `acta otel` and `acta help`, every
  flag, every `--json` shape, and the exit codes (0 when all is well, 1 when a record fails its check or a file can't
  be read, 2 when the command is wrong).

| Change                                                                                                                                                                                            | Bump      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| A JSON field or event type removed or renamed; a closed list that changes; a canonical rule that makes equal records differ; an export removed or renamed; an exit code that means something else | **major** |
| A new optional field, event type, open word, export, reader, flag or command; a reader that fills a field it left empty                                                                           | **minor** |
| A fix that keeps every name, shape and meaning; a scrubbing gap closed                                                                                                                            | **patch** |

A JSON shape that changes is a major release **and a new schema folder**: `schema/v1/` stays as it is, and the new
shape goes in `schema/v2/`, with the record's `version` raised. Never edit a v1 schema to change a shape; adding an
optional field is the only edit a v1 schema takes.

## Every pull request

1. Make the change on its own branch.
2. Add a changeset. Without prompts, as an agent does:

   ```bash
   pnpm changeset add --minor @kurvball/acta -m "Steps takes a quiet depth, one busy line with Stop."
   ```

   `--patch` or `--major` instead, as [What counts as breaking](#what-counts-as-breaking) says. The message is what
   users read in the changelog: say what changed for them. It writes `.changeset/<random-name>.md`, which you commit
   with the change. A person can run `pnpm changeset` and answer its questions instead.

   A change no user would notice (tests, CI, the release machinery) still needs one, empty:

   ```bash
   pnpm changeset --empty
   ```

   A pull request that touches only `docs/` needs none: the docs package is never released.

   An empty changeset changes no version. While only empty ones are waiting, the Release workflow opens no Version
   Packages pull request and releases nothing (its log says "All changesets are empty. Not creating PR"); they stay in
   `.changeset/` until the next real release deletes them.

3. Open the pull request. CI runs `changeset status --since=origin/<base>` and fails when the pull request has no
   changeset. It also runs Rehearse on the output contracts in `contracts/`: each command's JSON (`check`,
   `canonical`, `record`, `otel export`) on fixed input, compared with the base branch. A change there fails CI until
   the pull request's changeset announces it, in a fenced `announce` block after the summary, one scenario a line,
   each line ending with ` — why` when the summary doesn't say it (an empty changeset must):

   ````markdown title=".changeset/canonical-todos.md"
   ---
   '@kurvball/acta': minor
   ---

   The canonical form keeps each todo's state.

   ```announce
   rehearse: contracts/canonical.rehearse.yaml
   ```
   ````

   [Rehearse's changesets reference](https://rehearse.kurvball.ca/reference/changesets/) has the rest. The release
   drops the block from the changelog. The same comparison runs locally:
   `pnpm exec rehearse compare --base origin/main --announce-from changesets 'contracts/**'`.

   The "Private names" workflow checks the tracked files, the pull request's title, body and branch, and every commit
   message, again on every edit (`scripts/private-names.ts`; AGENTS.md says why).

A changeset written by hand quotes the scoped name:

```markdown
---
'@kurvball/acta': minor
---

`Steps` takes a quiet depth, one busy line with Stop.
```

## Release from `main`

1. **Merge pull requests into `main` as usual.** On every push to `main`, the Release workflow
   (`.github/workflows/release.yml`) looks at `.changeset/`. While changesets are waiting, it opens or updates one pull
   request, **Version Packages (main)**, from the branch `changeset-release/main`. That pull request runs
   `pnpm release:version`: `changeset version` raises `package.json`, writes the new section into `CHANGELOG.md` and
   deletes the changesets, then `scripts/changelog.ts` puts the section under the changelog's introduction and adds its
   release date beneath its `## X.Y.Z` heading.
2. **Read the Version Packages pull request.** Its diff is the release: the new version and its changelog section. Edit
   the changelog wording on that branch if it needs it. If GitHub calls it behind `main`, the workflow's run for the
   newest push is still going or failed: wait for it, or re-run it, rather than merging a release that lacks the newest
   changes.
3. **Wait for its checks.** GitHub doesn't run workflows by itself for a pull request that a workflow opens with
   `GITHUB_TOKEN`, so the Release workflow starts CI and the name check on its branch (`gh workflow run`). They show
   on the pull request's commit. A `pull_request` run held for approval (`action_required`, no jobs) is GitHub holding
   the bot's own event: ignore it. If no dispatched run shows, start them yourself:
   `gh workflow run ci.yml --ref changeset-release/main` and the same for `names.yml`.
4. **Merge it** with a merge commit. The push to `main` runs the Release workflow again. With no changesets left, it
   runs `pnpm release:publish` (`scripts/release.ts`), which:
   - stops with an error if the tag `vX.Y.Z` exists on another line (a release branch already shipped that version):
     add a changeset so this branch gets the next one;
   - packs the tarball;
   - tags the commit `vX.Y.Z` and pushes the tag, unless it is there;
   - creates the GitHub Release with the version's changelog section as its notes and the tarball attached, marked as
     the latest release, unless it exists;
   - publishes to npm only when that switch is on, under the dist-tag `latest`, with provenance, unless that version is
     there;
   - writes the tag to the file `CHANGESETS_OUTPUT` names, as a `git-tag` event, which is how the Changesets action
     learns that something was released (its `published` output);
   - then, from `main` and while `DOCS_PAGES` is `true`, the Release workflow's `docs` job calls `docs.yml` with the
     new tag, which builds the docs from it and deploys them to GitHub Pages.

Each step skips only itself when it is already done, so **a release that fails halfway is finished by re-running the
Release workflow** on the Version Packages merge commit (Actions › Release › Re-run jobs).

To see what a release would do without doing it, from a checkout of the merged commit:

```bash
node scripts/release.ts --dry-run
```

## Hotfix

**If `main` holds nothing you need to hold back**, a hotfix is an ordinary patch release: fix it on a branch,
add a `patch` changeset, merge, then merge the Version Packages pull request. Done.

**If `main` holds unreleased work that mustn't ship yet** (a major change waiting, for instance), fix the
released line on its own branch:

1. Branch from the last tag of that line, named for its major version:

   ```bash
   git fetch --tags
   git switch -c release/1.x v1.0.0
   git push -u origin release/1.x
   ```

   If `release/1.x` already exists, use it: `git switch release/1.x && git pull`.

2. Fix it on a branch off `release/1.x`, with a `patch` changeset, and open the pull request **into
   `release/1.x`**. CI runs on it, and checks the changeset against `release/1.x`.
3. Merge it. The Release workflow runs on `release/1.x` as it does on `main`: it opens **Version Packages
   (release/1.x)** from `changeset-release/release/1.x` into `release/1.x`, and starts CI on it.
4. Merge that pull request. The workflow tags `v1.0.1` and creates its GitHub Release, **not** marked as the
   latest (`--latest=false`), so `main`'s newest release keeps that place. When npm is on, it publishes under
   the dist-tag `release-1.x`, never `latest` (npm refuses a dist-tag such as `v1` that reads as a version
   range).
5. Bring the fix forward to `main`: open a pull request from a branch off `main` that cherry-picks the fix's
   commit (not the version commit):

   ```bash
   git switch -c forward/fix-name main
   git cherry-pick <the fix's commit>
   ```

   Keep the changeset the cherry-pick brought with it; add one only if it brought none.

   Changesets makes one bump from every changeset waiting, so two patches still make one patch. If `main` has
   not released since the line was cut and everything waiting on it is a patch, its next Version Packages
   pull request shows the very version the hotfix took (`1.0.1`), and the release would stop with the "exists
   on another line" error. Before merging that pull request, raise one waiting changeset to `minor` (edit its
   front matter on `main`), so `main` ships `1.1.0`. If it was merged anyway, nothing was tagged: add a
   changeset and the next Version Packages pull request moves past the taken version.

   `main` then ships the fix in its next release, and `CHANGELOG.md` on `main` gains that release's section;
   the hotfix's own section stays on `release/1.x` and in its GitHub Release.

## Switches

Both are written into the Release workflow and off until their repository variable says otherwise.

### npm

Acta publishes through npm's [trusted publishing](https://docs.npmjs.com/trusted-publishers). The release job proves
which workflow it is with GitHub's OIDC token (`id-token: write`), so no npm token is kept anywhere, and npm attaches
provenance naming the commit and the run. The job runs Node 24, whose npm knows how (11.5.1 or later);
`scripts/release.ts` stops before tagging when the npm it finds is older. It runs
`npm publish <tarball> --tag latest --access public --provenance`, or `--tag release-<major>.x` from a `release/*`
branch. The job restores no cache, as npm advises for a job that publishes. The release log shows npm's own notices:
the registry it published to, the provenance statement and its transparency log entry, and a publish npm staged.

npm links a trusted publisher only to a package that exists, so the first version goes out with a token, once. It
waits for the visibility change: provenance needs a public repository, and with `NPM_PUBLISH` on a release tags and
creates its GitHub Release before it publishes, so a publish that fails leaves the version on GitHub only, until the
Release workflow is re-run.

1. Make the repository public, as [Going public](#going-public) says.
2. Make sure the `kurvball` organization on npm owns the `@kurvball` scope, and that your account may publish to it.
3. Create a granular access token on npmjs.com that may read and write packages (all packages, or the `@kurvball`
   scope), with **Bypass two-factor authentication** on and the shortest expiry. Add it as the repository secret
   `NPM_TOKEN`.
4. Add the repository variable `NPM_PUBLISH` = `true`.
5. Merge the waiting Version Packages pull request. The release publishes `@kurvball/acta` with the token, still with
   provenance. npm stages a new package's first version: until a maintainer approves it on npmjs.com, with two-factor
   authentication, the registry lists only a placeholder, `0.0.0-stage`, with `latest` on it, and the placeholder stays
   listed after. Approve it before re-running the Release workflow, which would otherwise try to publish it again.
6. On npmjs.com, open `@kurvball/acta` › **Settings** › **Trusted publishing**, choose **GitHub Actions**, and enter the
   organization `kurvball`, the repository `acta` and the workflow filename `release.yml`, with no environment. Under
   **Allowed actions**, allow **npm publish**: the workflow publishes directly.
7. Delete the token on npmjs.com, and the `NPM_TOKEN` secret. Then choose **Require two-factor authentication and
   disallow tokens** in the package's **Settings** › **Publishing access**.
8. Release again within two days. npm drops a trusted publisher whose first publish doesn't come within two days of
   linking it.

From then on each release publishes through trusted publishing alone. A user pins a release with
`pnpm add @kurvball/acta@1.3.1`, or a line with `@kurvball/acta@^1`.

While `NPM_TOKEN` is unset, the release log warns `Failed to replace env in config: ${NODE_AUTH_TOKEN}`: `setup-node`
writes an `.npmrc` that reads the token, and there is none. Trusted publishing doesn't need it.

### The docs on GitHub Pages

Pages needs a public repository, or GitHub Pro for a private one, so they wait for the public step. To switch them on:

1. Turn Pages on with GitHub Actions as its source: `gh api -X POST repos/kurvball/acta/pages -f build_type=workflow`
   (or **Settings › Pages › Source: GitHub Actions**).
2. Add the repository variable `DOCS_PAGES` = `true`.
3. Deploy once without a release: `gh workflow run docs.yml`.

`.github/workflows/docs.yml` deploys them. It builds the docs from a tag, a branch or a commit (its `ref` input; empty
means the latest release) and deploys `docs/dist`. A release from `main` runs it with the new tag; a person can run it
at any time from `main` (`gh workflow run docs.yml -f ref=v1.0.0`). It builds in one job and deploys in another; if the
deploy fails, re-run the failed jobs only.

The site lives at https://acta.kurvball.ca, at the root, with no base path. At the public step David adds the DNS
record `acta` pointing to `kurvball.github.io`, and sets the custom domain in **Settings › Pages**.
`docs/scripts/build.ts` checks every internal link and asset of the built site: each must lead to a file, and each
`#anchor` to an id on its page, or the build fails.

## Repository settings the workflow needs

- **Settings › Actions › General › Workflow permissions: "Allow GitHub Actions to create and approve pull
  requests"**, so the Release workflow can open the Version Packages pull request. While it is off, the workflow still
  pushes `changeset-release/main` and then fails at "Creating pull request": open the pull request from that branch by
  hand (`gh pr create --base main --head changeset-release/main --title "Version Packages (main)"`), and its CI runs as
  on any pull request.
- Nothing else: the workflow uses `GITHUB_TOKEN`, GitHub's OIDC token to publish, and `NPM_TOKEN` only for the first
  publish.

## Going public

Acta is built to go public in place. The day it does, in this order:

1. Check that `node scripts/private-names.ts`, `node scripts/private-names.ts --commits main` and a look at every
   pull request title and body pass; the CI history says they did.
2. Change the visibility (the owner's act).
3. Add a ruleset on `main`: a pull request, the checks **Node 22**, **Node 24**, **Windows** and **No private project
   names**, merge commits only, no force-push or deletion. (GitHub refuses rulesets on a private repository on the org's plan.)
4. Turn on private vulnerability reporting, Dependabot alerts and secret scanning.
5. Turn on Pages and `DOCS_PAGES`, as above.
6. npm, as above: its first publish comes after the visibility change, since provenance needs a public repository.

## Without the workflow

If the workflow can't run, a person can do the same by hand from a clean checkout of the branch. With `NPM_PUBLISH`
on, the publish fails off GitHub Actions: `publishConfig.provenance` needs the workflow's OIDC token, so re-run the
Release workflow for npm instead.

```bash
pnpm release:version
git commit -am "Version Packages (main)" && git push
pnpm release:publish
```

`release:publish` needs `gh` signed in, with the right to push tags and create releases.
