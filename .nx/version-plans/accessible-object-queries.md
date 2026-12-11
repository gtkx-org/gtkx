---
__default__: minor
---

Role queries now find accessible objects that are not widgets, such as a stack's pages or the points a chart draws, when their `as` option admits them, as `Gtk.Accessible` does, and the matchers that read the accessibility tree accept those objects.
