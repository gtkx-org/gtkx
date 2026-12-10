---
__default__: minor
---

A class registered with `registerClass` whose parent types place no widget children, such as a direct `Gtk.Widget` subclass, now takes its JSX children as GtkBuilder does, so its `vfuncMeasure` and `vfuncSizeAllocate` lay them out without an attach behavior.
