---
title: Versions and releases
description: What Acta promises between versions, what counts as breaking, and where each release lives.
type: reference
---

Acta follows [semantic versioning](https://semver.org/spec/v2.0.0.html). Each version is a tag `vX.Y.Z` and a GitHub
Release with the package's tarball attached, and its changes are in the [changelog](/changelog/).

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
