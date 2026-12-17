---
__default__: minor
---

`@gtkx/react` adds `useAfterLayout(widget, action)`, which runs an action once GTK has laid out a newly mounted widget, so it can scroll the widget into view or focus it, and `useTickCallback(widget, callback)`, which runs a callback in every frame while the component is mounted.
