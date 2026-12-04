---
name: acta
description: Record, check and compare an agent's runs with Acta (@kurvball/acta), the record of what an agent did. Use it in a project that depends on @kurvball/acta or holds Acta records (JSON with "version": 1, "source" and "events"), when a task records a Claude Code or Agent SDK session, checks a record before it is shared, compares two runs of the same work, or sends a run to a tracing tool.
---

# Work with Acta records

A record is what an agent did, as events in time order: `{ version: 1, source, title?, events }`. Acta's readers write
it, scrubbed of home folders, email addresses and secrets; `acta check` says whether it is safe and well formed. Acta
runs nothing itself.

Each step below goes through the `acta` MCP server when the client has it (`npx --no-install acta mcp`), or through
the command when it doesn't: `--json` for `check` and `canonical`, `--compact` for `record` and `otel`. Both answer
with the same JSON.

## The loop

1. **Record the run.** From a Claude Code or Agent SDK transcript: the `record` tool with `transcript` (and `title`,
   `details` to keep tool results), or `acta record <transcript.jsonl> --compact > run.json`. The tool answers with the
   record and writes no file: save its answer as `run.json`, since the next steps read a file. A host on the Agent SDK
   writes its records as it runs, with `agentSdkReader` from `@kurvball/acta/agent-sdk`.
2. **Check it before anyone else reads it.** The `check` tool with `file` and `strict: true`, or
   `acta check run.json --json --strict`. The answer is `{ ok, problems: [{ path, message }] }`: a problem names where
   in the record it is. `ok: false` is a finding to fix, not a failure of the tool.
3. **Compare two runs of the same work.** The `canonical` tool on each record, or `acta canonical <record> --json`, and
   compare the two answers as JSON. The form keeps what the work did and sets times, usage, ids, thinking and folders
   aside, so a difference is a difference in the work: a step, a tool's input, a refusal, a turn's finish.
4. **Send it to a tracing tool, if asked.** The `otel` tool with `step: "export"` and `file`, or
   `acta otel export <record> --compact`. Content (text, tool inputs and results) stays out unless `content: true`.
   `step: "import"` reads spans back into a record.

## Rules

- Never commit, paste or upload a record made from a real session unless it passed `check` and the person said so:
  scrubbing removes shapes it knows, not every secret or name.
- Never write a record by hand to make `check` pass: fix the reader's input, or say what the record can't hold.
- Compare canonical forms made by the same `version`; a different version means different rules.
