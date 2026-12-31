---
__default__: patch
---

An entry, text view, tree view, icon view or file chooser that is removed during a drag from it now stays until its drag has ended, and so does a tree view or icon view that a row is dragged over. The content that `Gtk.treeCreateRowDragContent` and `dragDataGet` create for a tree row now keeps the model of that row.
