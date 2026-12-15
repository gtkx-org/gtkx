---
__default__: patch
---

A widget or layout manager passed as a prop now reaches its element when React commits it, so a render that fails and renders again no longer logs a GTK critical or leaves the widget out of the element React shows.
