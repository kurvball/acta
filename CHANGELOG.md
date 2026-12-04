# Changelog

Every version of Acta, newest first.

## 0.1.0

_Released 2026-12-04._

### Minor Changes

- The ground: the record of an agent's run, moved from Oriel. A record is `{ version: 1, source, title?, events }`, and `replay` folds it into the run model. `fromClaudeCode` and `claudeCodeReader` read Claude Code and Agent SDK transcripts with their sub-agents, `fromSnapshots` reads whole-text snapshots, and `docFromMarkdown` and `markdownFromDoc` read and write documents. Every reader scrubs by default. `acta record` writes a scrubbed record, and `acta check` validates one against its schema and fails on anything scrubbing would remove. The schemas in `schema/v1/` each stand alone and only grow within version 1.
