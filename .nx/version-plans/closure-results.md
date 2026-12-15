---
__default__: minor
---

A callback, vfunc or signal handler can now return a function where C takes a `GObject.Closure`, so a `Gtk.BuilderScope` written in JavaScript can resolve the `<signal>` handlers of a `.ui` file.
