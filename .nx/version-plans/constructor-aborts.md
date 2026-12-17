---
__default__: patch
---

Constructors and elements that lack a property their library needs, such as `new Gio.FileIcon()` without `file`, `new Gsk.GLShader()` without `source` or `resource` and `AdwSwipeTracker` without `swipeable`, now throw instead of crashing the process, and their types require it. Objects only their library can create, such as `Gio.InetAddress` and `GtkSettings`, refuse `new` and have no JSX element.
