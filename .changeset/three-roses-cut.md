---
'@kurvball/acta': minor
---

A run's `told` can carry `turn`, the name of the role's later turn its rendering is for, such as a person's correction or a fresh start from notes, as Cast 1.8.0's `toldLink` records it. `acta check --strict` accepts it, `acta otel export` writes it as `acta.told.turn`, and the canonical form keeps it within `told`, which it already kept whole: `CANONICAL_VERSION` stays 2.

```announce
rehearse: contracts/host.rehearse.yaml — The host sample's run carries what its agent was told, a later turn's name included.
```
