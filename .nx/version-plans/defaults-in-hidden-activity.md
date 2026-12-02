---
__default__: patch
---

An element that React first commits inside a hidden `Activity` now takes its `default*` props, such as `defaultText`, and the props of the parent-owned objects it configures, such as `pageSize` on `GtkSourceCompletion`. React skips the step GTKX applied them in for such an element, even once the `Activity` is revealed, so they were never applied. GTKX now applies them when React inserts the element; a `defaultVisible` or a `defaultActive` that opens something anchored to the widget still opens it only once the `Activity` is revealed and the widget is on screen.
