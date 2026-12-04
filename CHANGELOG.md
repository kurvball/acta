# Changelog

Every version of Acta, newest first.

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
