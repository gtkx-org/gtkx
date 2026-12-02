---
__default__: patch
---

Inserting or moving a child of `AdwExpanderRow` no longer takes the keyboard focus from the widget that held it, such as the text of an `AdwEntryRow`. The expander row can only append rows, so GTKX removed and added every row again, and GTK then moved the focus elsewhere. GTKX now adds again only the rows from the change on, and gives the focus back to the widget among them that held it. Other containers that can only append, such as the `start` and `end` slots of `GtkHeaderBar`, and element behaviors registered without a `reorder` hook, work the same way. A text entry that keeps the focus this way, including one in a moved `GtkListBox` or `GtkFlowBox` child, no longer has its whole text selected, which made the next key typed replace it.
