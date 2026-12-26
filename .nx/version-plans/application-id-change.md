---
__default__: patch
---

Changing the `applicationId` or `flags` of a running application, or the `allowedApis` of a realized `GtkGLArea`, no longer logs a critical. The object keeps the value it has, and a warning in development says how to apply the new one.
