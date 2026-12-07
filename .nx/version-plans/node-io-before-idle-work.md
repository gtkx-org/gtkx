---
__default__: patch
---

While an idle GLib source stays ready, such as an idle callback or the idle work GTK does while an emoji chooser fills its grid, Node now gets its turn for I/O and timers after a quarter of a millisecond of that work instead of after four milliseconds, so sockets, streamed `fetch` bodies and timers no longer slow down while it runs.
