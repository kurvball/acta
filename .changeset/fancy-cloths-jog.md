---
'@kurvball/acta': minor
---

Read the Agent SDK and the Messages API: `agentSdkReader` records a live Agent SDK stream with the host's own facts (the prompt, permission and input asks with their answers, checkpoints, rewinds and interrupts), and `fromMessages` and `messagesReader` record Messages API exchanges, whole or streamed. Records gain ask kinds and permission details, multiple-choice answers, todo lists, checkpoints, compaction and partial streaming text, and the Claude Code reader writes todo lists, compaction and ask kinds too.
