# Security

## Supported versions

The latest minor version of the latest major version gets security fixes. When a new minor version comes out, the one
before it stops getting them.

## Reporting a vulnerability

Write to [oss@kurvball.ca](mailto:oss@kurvball.ca), or, once the repository is public, report it privately through
GitHub: on the **Security** tab, choose **Report a vulnerability**. Don't open a public issue, a pull request or a
discussion for it.

Say:

- what an attacker can do, and what they need first;
- the steps to reproduce it, with the Acta version, the Node version and the operating system;
- the smallest transcript, stream, exchange, trace or record that shows it, with anything private left out.

Reproduce it yourself before you report it. An AI-generated report nobody has reproduced is closed (see
[AI_POLICY.md](AI_POLICY.md)).

## What to expect

1. The maintainer acknowledges the report within 3 business days, says whether it is taken as a vulnerability, and
   asks what's missing. With no answer after 6 business days, write to [oss@kurvball.ca](mailto:oss@kurvball.ca).
2. If it is one, the fix is made in private and released as a patch of the latest minor version.
3. The advisory is published with the release. It credits you, unless you'd rather it didn't.

Please keep it private until the advisory is published.

## What Acta reads, and what it never does

Acta reads what agents and tools wrote: transcripts, streams, request and response bodies and traces. They can hold an
attacker's words, secrets and personal data. So:

- Acta parses its input as data: it evaluates nothing, follows no link and loads nothing a record names.
- Acta makes no network request, writes no file except where its command is told to, and runs nothing it reads.
- Every reader scrubs by default, and `acta record` always does: home folders, email addresses, token shapes, keys and
  passwords in quotes, PEM blocks, credentials in URLs and `Bearer` and `Basic` values. Tool inputs and results are
  left out unless asked for. The docs list each rule.
- Scrubbing is a safety net, not a guarantee: a secret with no recognisable shape, or a name in free text, gets
  through. Keep real transcripts and records made from them on the machine they came from.

## Out of scope

| Report                                                            | Where it goes                                        |
| ----------------------------------------------------------------- | ---------------------------------------------------- |
| What an agent did, said or was told                               | The product that runs the agent                      |
| A secret a product put in a record with scrubbing turned off      | The product                                          |
| A secret of no recognisable shape that scrubbing kept             | An issue, as a scrubbing gap, with a made-up example |
| Vulnerabilities in Node or a dependency with no path through Acta | That project                                         |

A way to make Acta run code from its input, send data anywhere, or write a file it wasn't told to write is in scope.
