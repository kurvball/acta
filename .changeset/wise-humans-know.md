---
'@kurvball/acta': minor
---

The record holds what a desktop app that runs agent sessions needs, all as additions to version 1: every record valid before stays valid, and `acta check --strict` knows each new field and event.

- **Rate limits.** `limit.reported` records a usage window: `window` (`five_hour`, `seven_day`, or the source's word), `utilization` and `threshold` as fractions, `resets` and `status` (`allowed`, `warning`, `rejected`). The run model keeps each window's latest report in `Run.limits`. `agentSdkReader` reads the Agent SDK's `rate_limit_event`, which it dropped before.
- **Sessions and projects.** A run's start can carry `name` (a short name beside the title), `kind` (`path`, `fix`, `spike`, `set-up` or another word), `project` and `origin` (`{ run, session?, turn? }`, the record it was started from). Every reader takes them as options.
- **Needs.** `ask.opened` can say who the ask is `for` (a speaker), its `consequence` and when it `goesAhead`. New events record how a host handles an open ask: `ask.deferred` (with `until`), `ask.resumed`, `ask.reminded` (`to`, `by`) and `ask.relayed` (`to`, `by`). `ask.closed` can carry a `reason`, such as `merged-untried`; readers give the asks a host restart cut off the reason `host-restarted`.
- **Who answered.** An answer can carry a `speaker` beside `by`, and any speaker an `onBehalfOf`: an agent standing in for a person is `{ kind: 'agent', name, onBehalfOf }`.
- **Memory.** A document's section keeps who changed it in `changedBy`; the transcript readers set it on the sections an agent's edit changed, and `docFromMarkdown` takes it as a fifth argument. `session.started` marks a fresh start inside the same record: the new session id and the `notes` it began from, kept in `Run.sessions`.
- `agentSdkReader` gains `withdrawn`, `deferred`, `resumed`, `reminded`, `relayed` and `fresh`, and options on `asked` (`for`, `consequence`, `goesAhead`) and `answered` (`speaker`, `reason`).

`CANONICAL_VERSION` is now 2: the canonical form keeps an ask's `for`, `consequence` and `reason`, an answer's `speaker`, a speaker's `onBehalfOf` and a section's `changedBy`. A record that holds none of them gives the same form as before but for its `version`; compare forms made by the same version.

Without content, `acta otel export` leaves out the new free text and people's names, a teammate's included.

```announce
rehearse: contracts/canonical.rehearse.yaml — The canonical form's version is 2.
```
