---
__default__: patch
---

An app that uses a package built on `signal-exit`, such as `execa` or `proper-lockfile`, now quits on `SIGTERM`, `SIGINT` and `SIGHUP` instead of ignoring them.
