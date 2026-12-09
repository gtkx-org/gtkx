---
__default__: patch
---

Writing a fractional or out-of-range number to an integer property through its accessor, as in `box.spacing = 2.5`, emitting a signal with one, or constructing an object with one, as in `new Gtk.Box({ spacing: -5 })`, throws a `RangeError` instead of truncating or clamping it. `GObject.setProperty` and `registerClass` properties throw a `RangeError` instead of a `TypeError`. JSX props and `@gtkx/animated` values are still fitted to the property's range. Arrays that share one count, such as the `states` and `values` of `Gtk.Accessible.updateState`, must have equal lengths, or the call throws a `RangeError`. `Gck.Session.setPinAsync` no longer has an `nOldPin` argument, and `GstAudio.dsdConvert` is no longer generated. A value passed as a `GType` must be 0 or the id of a registered type.

A synchronous call that can run JavaScript before it returns works on a copy of a typed array or `DataView` and writes the changes back when it returns, and a callback that returns a typed array hands native code a copy. A callback that native code invokes while a call reads a view's memory directly does not run: the call throws instead. Posting or structured-cloning a native wrapper throws a `DataCloneError`, so post plain data, such as a file's path.
