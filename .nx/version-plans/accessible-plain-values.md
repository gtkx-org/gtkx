---
__default__: minor
---

`Gtk.Accessible.updateState`, `updateProperty` and `updateRelation` accept plain values and store each as the type GTK reads for its attribute, so `updateState([Gtk.AccessibleState.SELECTED], [true])` marks an accessible as selected and `updateRelation([Gtk.AccessibleRelation.LABELLED_BY], [[label]])` labels it. A `GObject.Value` still passes through unchanged.
