# Acta

[Docs](https://acta.kurvball.ca) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) ·
[Changelog](CHANGELOG.md) · [Plan](docs/plans/v1.md)

Acta is the record of an agent's run: one JSON format for what an agent did, from its turns and tool calls to the asks
where it waited on a person, the runs it forked and the documents it wrote. Its readers write that record from Claude
Code transcripts, a live Agent SDK stream, Messages API exchanges and whole-text snapshots, and scrub home folders, email addresses and secrets out of
it by default. Acta runs nothing itself: no agent loop, no model call, no fetch.

```console title="Terminal"
$ pnpm exec acta record session.jsonl > session.json
Recorded 6 turns, 5 steps and 2 sub-agents from session.jsonl.
Scrubbed 3 home paths, 0 email addresses and 0 secrets.
$ pnpm exec acta check session.json
session.json passes: the schema takes it, and scrubbing changes nothing.
```

`replay(record)` folds a record into the run model: the runs, their turns and steps, the asks and the documents, at any
moment. The JSON Schemas in `schema/v1/` each stand alone, so a tool can keep a copy and validate with it.

## Status

Acta is being built toward 1.0.0, as [docs/plans/v1.md](docs/plans/v1.md) says. It started as Oriel's recording
model, moved out so that the record has an address of its own.

## Install

Install Acta from npm:

```sh title="Terminal"
pnpm add @kurvball/acta
```

With npm, `npm install @kurvball/acta`, then `npx --no-install acta`. Acta needs Node 22.18 or later for the `acta`
command. From 1.3.1 on, each version is published by Acta's release workflow with
[provenance](https://docs.npmjs.com/generating-provenance-statements): its npm page names the commit and the workflow
run that built it. Each [GitHub Release](https://github.com/kurvball/acta/releases) also carries the package's tarball,
older versions' included.

## The name

The Acta Diurna were Rome's daily record of what happened: the things done, in Latin _acta_.

## Licence

MIT, © 2026 Kurvball. See [LICENSE](LICENSE).
