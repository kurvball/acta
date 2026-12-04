# Changelog

Every version of Acta, newest first.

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
