# Decisions

Each line is a decision a person made: its date, its owner, the area it covers, and its kind when it is not a plain
decision. Add a line only on a person's word. `ashlar brief` gives each agent the ones for its area. The reasons are in
[docs/plans/v1.md](docs/plans/v1.md).

- 2026-12-04 @daguenette [*] owner: @daguenette
- 2026-12-04 @daguenette [*] The project is Acta, the package `@kurvball/acta`, in `kurvball/acta`.
- 2026-12-04 @daguenette [*] Acta is the family's one record of an agent's run. It records what an agent did and runs nothing: no agent loop, no model call, no fetch.
- 2026-12-04 @daguenette [*] Acta is MIT, © 2026 Kurvball, and is built to go public in place: it passes every Ashlar rule with no baseline, from its first commit.
- 2026-12-06 @daguenette [*] Acta goes public, and the package is published to npm as `@kurvball/acta`, through trusted publishing with provenance; each GitHub Release still carries the tarball.
- 2026-12-04 @daguenette [*] A record holds token counts, never money: a reader prices usage when it shows it.
- 2026-12-04 @daguenette [*] Tool inputs and results are recorded only with details.
- 2026-12-04 @daguenette [src] Every reader scrubs by default.
- 2026-12-04 @daguenette [*] Acta 1.0.0 waits until the harness's host has written real records that pass `acta check --strict` on the machine they were made on. Phase 3 ends at 0.4.0 with Rehearse's and Cast's sign-offs, and changes within 0.x stay additive.
