---
__default__: patch
---

Constructing an object with a number its property cannot hold throws a `RangeError` instead of truncating and clamping it. This covers the numbers a write to the property refuses, a fraction, a non-finite number or one outside the native type's range, as in `new Gtk.Box({ spacing: 2.5 })`, and a number outside the range the property's ParamSpec allows, as in `new Gtk.Box({ spacing: -5 })`. JSX props are unaffected: the renderer fits them to the property when it mounts an element, as it does when it updates one.
