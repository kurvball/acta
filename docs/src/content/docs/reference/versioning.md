---
title: Versions and releases
description: What Acta promises between versions, what counts as breaking, and where each release lives.
type: reference
---

Acta follows [semantic versioning](https://semver.org/spec/v2.0.0.html). Each version is a tag `vX.Y.Z`, a GitHub
Release with the package's tarball attached (`kurvball-acta-X.Y.Z.tgz`), and, from 1.3.1 on, the same version of
`@kurvball/acta` on npm. Its changes are in the [changelog](/changelog/).

Pin one version as you would any package: `pnpm add @kurvball/acta@1.3.1`, or `@kurvball/acta@^1` for the 1.x line. A
fix to an older line is published under that line's dist-tag, such as `@kurvball/acta@release-1.x`, never `latest`.
Each version on npm is published by the release workflow with
[provenance](https://docs.npmjs.com/generating-provenance-statements): its npm page names the commit and the workflow
run that built it.

## What is public API

- The JSON in `schema/v1/`: every field, every event type and every closed list of words.
- The exports from `@kurvball/acta` and its subpaths, and what each one means.
- What a reader writes from the same input, and what scrubbing removes.
- The `acta` command, its options, its `--json` output and its exit codes.

## What counts as breaking

| Change                                                                                        | Release |
| --------------------------------------------------------------------------------------------- | ------- |
| A field or event type removed or renamed; a closed list changed; an export removed or renamed | major   |
| A new optional field, event type, open word, export, reader, option or command                | minor   |
| A fix that keeps every name, shape and meaning; a scrubbing gap closed                        | patch   |

Within version 1 the record only grows. A shape that changes is a major release and a new `schema/v2/`.

## Which versions get fixes

The latest minor version of the latest major version.
