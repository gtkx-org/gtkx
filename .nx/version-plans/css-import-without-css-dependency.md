---
__default__: patch
---

A `.css` import now works in a project that does not list `@gtkx/css`, such as a component library installed with pnpm, because `@gtkx/cli` loads the stylesheet through its own `@gtkx/css` dependency.
