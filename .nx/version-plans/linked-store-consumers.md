---
__default__: patch
---

Codegen stops with an error when a GTKX package that imports the bindings is linked from another directory, as `npm link`, `pnpm link` and npm `file:` dependencies on a directory install it. Node resolves that package's imports from its real location, so `gtkx dev`, MCP and `@gtkx/testing` loaded other bindings than the app, or none, and `instanceof` checks between their objects and the app's failed without a warning.
