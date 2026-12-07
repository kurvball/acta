# Changelog

Every version of Acta, newest first.

## 1.3.2

_Released 2026-12-07._

### Patch Changes

- Each release's log shows npm's own notices when it publishes: the registry, the provenance statement, and a publish npm staged. Nothing in the package changes.

## 1.3.1

_Released 2026-12-06._

### Patch Changes

- Acta is published on npm as `@kurvball/acta`, with provenance: install it with `pnpm add @kurvball/acta`. Each GitHub Release still carries the tarball. Nothing else changes.

## 1.3.0

_Released 2026-12-06._

### Minor Changes

- A run's `told` can carry `turn`, the name of the role's later turn its rendering is for, such as a person's correction or a fresh start from notes, as Cast 1.8.0's `toldLink` records it. `acta check --strict` accepts it, `acta otel export` writes it as `acta.told.turn`, and the canonical form keeps it within `told`, which it already kept whole: `CANONICAL_VERSION` stays 2.

## 1.2.0

_Released 2026-12-06._

### Minor Changes

- The record holds what a desktop app that runs agent sessions needs, all as additions to version 1: every record valid before stays valid, and `acta check --strict` knows each new field and event.

  - **Rate limits.** `limit.reported` records a usage window: `window` (`five_hour`, `seven_day`, or the source's word), `utilization` and `threshold` as fractions, `resets` and `status` (`allowed`, `warning`, `rejected`). The run model keeps each window's latest report in `Run.limits`. `agentSdkReader` reads the Agent SDK's `rate_limit_event`, which it dropped before.
  - **Sessions and projects.** A run's start can carry `name` (a short name beside the title), `kind` (`path`, `fix`, `spike`, `set-up` or another word), `project` and `origin` (`{ run, session?, turn? }`, the record it was started from). Every reader takes them as options.
  - **Needs.** `ask.opened` can say who the ask is `for` (a speaker), its `consequence` and when it `goesAhead`. New events record how a host handles an open ask: `ask.deferred` (with `until`), `ask.resumed`, `ask.reminded` (`to`, `by`) and `ask.relayed` (`to`, `by`). `ask.closed` can carry a `reason`, such as `merged-untried`; readers give the asks a host restart cut off the reason `host-restarted`.
  - **Who answered.** An answer can carry a `speaker` beside `by`, and any speaker an `onBehalfOf`: an agent standing in for a person is `{ kind: 'agent', name, onBehalfOf }`.
  - **Memory.** A document's section keeps who changed it in `changedBy`; the transcript readers set it on the sections an agent's edit changed, and `docFromMarkdown` takes it as a fifth argument. `session.started` marks a fresh start inside the same record: the new session id and the `notes` it began from, kept in `Run.sessions`.
  - `agentSdkReader` gains `withdrawn`, `deferred`, `resumed`, `reminded`, `relayed` and `fresh`, and options on `asked` (`for`, `consequence`, `goesAhead`) and `answered` (`speaker`, `reason`).

  `CANONICAL_VERSION` is now 2: the canonical form keeps an ask's `for`, `consequence` and `reason`, an answer's `speaker`, a speaker's `onBehalfOf` and a section's `changedBy`. A record that holds none of them gives the same form as before but for its `version`; compare forms made by the same version.

  Without content, `acta otel export` leaves out the new free text and people's names, a teammate's included.

### Patch Changes

- Acta assumes no POSIX paths or shell: a step's label is its path inside the run's folder when that folder is a Windows one too, scrubbing removes the user's name from a Windows project folder (`C--Users-<name>-…`), and installing, building and the smoke test run on Windows, which CI now checks.

## 1.1.0

_Released 2026-12-04._

### Minor Changes

- `acta mcp` serves check, canonical, record and otel as MCP tools on stdio, each answering with the JSON its command prints, by the family's MCP contract; and `skill/acta/SKILL.md`, in the package and at the docs' `/SKILL.md`, teaches an agent the loop: record a run, check it, compare two runs by their canonical forms, and send one to a tracing tool.

## 1.0.0

_Released 2026-12-04._

### Major Changes

- Acta 1.0.0: the record, the run model, the canonical form and their schemas are stable. Within version 1 they only grow, by optional fields and new event types; anything else is a major release with its upgrade guide. Nothing changes from 0.4: the upgrade guide says what a tool may notice.

### Minor Changes

- Readers write what a host used to patch in: `told` is an option of `claudeCodeReader`, `fromClaudeCode`, `agentSdkReader` and the Messages API reader; `prompt(text, { speaker })` names a prompt's own speaker; and `agentSdkReader({ resume: record })` goes on with a record after a host restart, with no second `run.started`, new turn ids, and its first events ending what the restart cut off with the reason `host-restarted`. A response's `turn.usage` is written once, not once per content block.

## 0.4.0

_Released 2026-12-04._

### Minor Changes

- Export to OpenTelemetry and back: `toOtlp` and `acta otel export` write a record as OTLP/JSON spans by the GenAI conventions (a run is invoke_agent, a model call chat, a tool step execute_tool), with content only on request; `fromOtlp` and `acta otel import` read spans back into a record, whole when Acta wrote them and by the conventions when another tool did. A record exported with content and imported back has the same canonical form.

## 0.3.0

_Released 2026-12-04._

### Minor Changes

- Read the Agent SDK and the Messages API: `agentSdkReader` records a live Agent SDK stream with the host's own facts (the prompt, permission and input asks with their answers, checkpoints, rewinds and interrupts), and `fromMessages` and `messagesReader` record Messages API exchanges, whole or streamed. Records gain ask kinds and permission details, multiple-choice answers, todo lists, checkpoints, compaction and partial streaming text, and the Claude Code reader writes todo lists, compaction and ask kinds too.

## 0.2.0

_Released 2026-12-04._

### Minor Changes

- Compare two runs: `acta canonical` and `canonical()` give the form two runs of the same work share, with its schema, test vectors and the algorithm specified in the docs. Records now hold tool calls and their slots, text by response, each call's usage, model, provider and finish, reasons, structured output, the working folder, exit codes and changed files. `acta check --strict` lists fields and event types version 1 doesn't know.

## 0.1.0

_Released 2026-12-04._

### Minor Changes

- The ground: the record of an agent's run, moved from Oriel. A record is `{ version: 1, source, title?, events }`, and `replay` folds it into the run model. `fromClaudeCode` and `claudeCodeReader` read Claude Code and Agent SDK transcripts with their sub-agents, `fromSnapshots` reads whole-text snapshots, and `docFromMarkdown` and `markdownFromDoc` read and write documents. Every reader scrubs by default. `acta record` writes a scrubbed record, and `acta check` validates one against its schema and fails on anything scrubbing would remove. The schemas in `schema/v1/` each stand alone and only grow within version 1.
