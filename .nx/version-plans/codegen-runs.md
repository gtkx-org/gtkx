---
__default__: patch
---

Commands and test runs that start together no longer fail, or drop your own text from `AGENTS.md`, when generated files are out of date. A test run no longer changes the files in `po/`, and Vitest starts from a relative root while project files are being deleted.
