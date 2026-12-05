---
__default__: patch
---

Writing a fractional number, or one outside the native type's range, to an integer property through its generated accessor, as in `box.spacing = 2.5`, throws a `RangeError`, as the matching method and the Native Values guide say, instead of truncating it. Emitting a signal with such a number for an integer parameter throws too. `GObject.setProperty(object, name, value)`, properties declared with `registerClass` and their construct values already refused these numbers, and now throw a `RangeError` instead of a `TypeError`. JSX props, `@gtkx/animated` values and the props object a generated class's constructor takes are still truncated and clamped to the property's range.
