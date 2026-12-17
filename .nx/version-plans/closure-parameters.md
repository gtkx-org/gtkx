---
__default__: minor
---

Every `GObject.Closure` parameter and property now takes a function, so `new Wp.SimpleEventHook({ closure })` works, and a callback, vfunc or signal handler can return one, so a `Gtk.BuilderScope` written in JavaScript can resolve the `<signal>` handlers of a `.ui` file.
