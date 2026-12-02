---
__default__: patch
---

Updating translation catalogs, in `gtkx codegen`, `gtkx dev`, builds and `gtkx deploy`, stages the new files in the project's `.gtkx` directory instead of in `.gtkx-*` directories inside `po`. `po` holds only its tracked files while a command runs, and an interrupted command no longer leaves a directory there for `git status` to show. The catalogs are still replaced atomically, so `po` must be on the same filesystem as `.gtkx`.
