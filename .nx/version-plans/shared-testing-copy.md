---
__default__: patch
---

In tests, a linked package that installs its own copy of `@gtkx/testing` now uses the one of the project, so `screen`, `configure` and custom queries work across both.
