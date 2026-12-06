---
'@kurvball/acta': patch
---

Acta assumes no POSIX paths or shell: a step's label is its path inside the run's folder when that folder is a Windows one too, scrubbing removes the user's name from a Windows project folder (`C--Users-<name>-…`), and installing, building and the smoke test run on Windows, which CI now checks.
