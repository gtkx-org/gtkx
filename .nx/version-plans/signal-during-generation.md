---
__default__: patch
---

Ctrl+C now ends `gtkx build` and `gtkx deploy` at once while they generate bindings, and interrupting a command while it extracts messages no longer leaves a `.gtkx/i18n-*` folder in the project.
