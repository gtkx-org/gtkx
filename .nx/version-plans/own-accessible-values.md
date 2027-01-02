---
__default__: patch
---

An accessible prop that is `undefined` or removed leaves or brings back the value the widget sets itself, such as the text of a `GtkLabel`. An update writes an accessible prop again only when it changed or GTK replaced it, and each write takes less CPU time.
