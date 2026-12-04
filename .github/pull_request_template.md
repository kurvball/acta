## Linked issue

<!-- "Fixes #123" for a bug, the accepted issue for a feature or a change to the record, or "none" for docs and typos. -->

## What changed, and why

<!-- In plain words: what Acta records, reads or prints now that it didn't, or does differently, and the problem it answers. -->

## How it was checked

- [ ] `pnpm typecheck`
- [ ] `pnpm lint` (private names, no Ashlar baseline, the docs' voice, the committed records, Prettier, oxlint, `ashlar check`)
- [ ] `pnpm test`
- [ ] `pnpm build` and `pnpm smoke`
- [ ] `pnpm docs:build`, if the docs changed
- [ ] A change to the record has its schema change (`pnpm schemas`), a sample and a synthetic fixture

## What a person tries

<!-- The steps a reviewer follows to see the change work, and what they should see. -->

```sh
pnpm exec acta record test/fixtures/transcripts/plain.jsonl
```

## AI use

<!-- Which tools you used, and for how much of the work. "None" is fine. See AI_POLICY.md. -->

## Changeset

- [ ] A changeset says what users will notice (`pnpm changeset`), or an empty one says they won't (`pnpm changeset --empty`). `CHANGELOG.md` and the version are left alone: the release writes them.
