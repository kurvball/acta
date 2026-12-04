---
'@kurvball/acta': minor
---

Readers write what a host used to patch in: `told` is an option of `claudeCodeReader`, `fromClaudeCode`, `agentSdkReader` and the Messages API reader; `prompt(text, { speaker })` names a prompt's own speaker; and `agentSdkReader({ resume: record })` goes on with a record after a host restart, with no second `run.started`, new turn ids, and its first events ending what the restart cut off with the reason `host-restarted`. A response's `turn.usage` is written once, not once per content block.
