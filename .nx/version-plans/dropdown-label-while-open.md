---
__default__: patch
---

A `DropDown` in an application window shows its selected item in its button again, also while its popup is open, and a `ListItemFactory` given to a `GtkDropDown` there renders its items again. GTK asks a new list item factory for items while React is still rendering it, and the signals that set those items up never reached their handlers, so the items stayed empty. Signals that the render creating an element makes its objects emit reach its handlers again; once that render ends, a render React abandons still reports nothing.
