---
__default__: patch
---

Production builds keep the classes and interfaces that an interface requires, so a `Gio.TlsClientConnection` has its `Gio.TlsConnection` members. The warning about dropped classes covers interfaces and leaves out namespaces the app does not load.
