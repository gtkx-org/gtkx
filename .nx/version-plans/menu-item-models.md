---
__default__: minor
---

An item of a `GMenu` now takes its action's parameter as a `GLib.Variant` in `target`, and an existing `Gio.MenuModel` as its `submenu` or `section`. The new `ParameterAction` passes `onActivate` its parameter as a plain value.
