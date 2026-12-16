---
__default__: patch
---

Connecting to or emitting a signal by a name GLib does not accept, such as `activate.twice` or `notify::`, now throws the `TypeError` an unknown signal does without logging a GLib critical.
