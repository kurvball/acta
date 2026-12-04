---
---

Acta's output contracts are Rehearse contracts now (Rehearse 1.12.0): editing a scenario's definition no longer says its output changed on purpose, so a change to `acta check`, `canonical`, `record` or `otel export` output, a new `setAside` rule or a scenario removed needs an announcement.

```announce
rehearse: contracts/*.rehearse.yaml — Each scenario is marked a contract; its output doesn't change.
```
