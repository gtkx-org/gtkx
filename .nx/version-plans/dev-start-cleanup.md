---
__default__: patch
---

Interrupting `gtkx codegen`, `gtkx dev` or `gtkx storybook` while it extracts messages no longer leaves a `.gtkx/i18n-*` folder in the project. `gtkx dev` now restarts once, not twice, when a change to `gtkx.config.ts` adds a GIR directory or an import.
