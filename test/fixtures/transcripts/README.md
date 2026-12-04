# Synthetic transcripts

Each folder holds a Claude Code session written by hand in the line format of Claude Code 2.1 (`"version":
"2.1.330"`), about a made-up shop. None comes from a real session. Sub-agents' transcripts sit in
`<session>/subagents/agent-<id>.jsonl`, as Claude Code keeps them.

| Folder     | What it holds                                                                          |
| ---------- | -------------------------------------------------------------------------------------- |
| `plain`    | Two person turns, thinking, a read, a search, commands and an edit                     |
| `trouble`  | A refused command, a failed command with a secret in it, and a stopped turn            |
| `forked`   | Two sub-agents started from one message, one in the background, joined back            |
| `asks`     | Two questions with options, one answered in the person's own words, and an approach to approve |
| `document` | A Markdown document written, then edited                                               |
