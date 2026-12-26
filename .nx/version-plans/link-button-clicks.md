---
__default__: patch
---

`userEvent` presses a `GtkLinkButton`, and the label of a scale's mark, without a GTK critical. A click on the page of a `GtkNotebook` or on a tab now also reaches the click gestures around it, as a user's click does. A key pressed with `userEvent.keyboard` no longer logs one in the dialog of a `GtkFontDialogButton`, in the interactive search of a `GtkTreeView`, or in a widget beside the `GtkSearchEntry` that captures its keys.
