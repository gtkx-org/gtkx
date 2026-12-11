---
__default__: patch
---

A notification daemon that requests `org.freedesktop.Notifications` with the replace flag now takes over from the test notifications service, in tests and under `gtkx dev --headless`, and the service takes the name back when the daemon leaves.
