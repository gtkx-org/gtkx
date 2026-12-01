---
__default__: patch
---

`gtkx build` and `gtkx deploy` keep the previous output in the project's `.gtkx` directory while they replace it, instead of in a `.gtkx-output-*` directory at the project root. A linter, formatter or file watcher running during a build no longer picks up those files, and an interrupted build leaves them under `.gtkx`, which scaffolded projects ignore, rather than in `git status`. Both commands reject a `.gtkx` that is a symbolic link, and `.gtkx` or a directory inside it as `--out` or `deploy.outDir`.
