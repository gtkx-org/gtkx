---
__default__: patch
---

Native code that reads or writes a property of a class registered with `registerClass`, such as a `Gtk.StringSorter` reading it through a `Gtk.PropertyExpression`, now reaches the class's accessors without the general callback path, so each access takes less CPU.
