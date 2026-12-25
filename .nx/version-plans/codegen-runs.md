---
__default__: patch
---

Workspace packages that start codegen at the same time generate their shared bindings once, and commands and test runs that start together no longer fail or drop your own text from `AGENTS.md`. A test run no longer changes the files in `po/`.
