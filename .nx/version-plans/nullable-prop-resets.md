---
__default__: patch
---

Elements keep working after a prop that GTK cannot unset is removed or set to `null`, such as the `startupId` of a `GtkWindow` or the `pty` of a `VteTerminal`: the property keeps its last value, and the prop's documentation says so.
