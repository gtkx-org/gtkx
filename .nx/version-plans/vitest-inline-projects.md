---
__default__: patch
---

Test files in inline Vitest projects now run with GTKX's test settings on a private display, because the Vitest plugin turns `sharedViteServer` off so each project resolves its own configuration.
