---
__default__: patch
---

Members that take or return a value of a fundamental type without instances, such as `Wp.SpaType` or `Gst.Fraction`, are no longer generated; these classes keep their GType and the static helpers that work on a `GObject.Value`.
