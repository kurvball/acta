---
'@kurvball/acta': minor
---

Compare two runs: `acta canonical` and `canonical()` give the form two runs of the same work share, with its schema, test vectors and the algorithm specified in the docs. Records now hold tool calls and their slots, text by response, each call's usage, model, provider and finish, reasons, structured output, the working folder, exit codes and changed files. `acta check --strict` lists fields and event types version 1 doesn't know.
