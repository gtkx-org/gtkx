---
__default__: patch
---

A menu item whose `action` GLib cannot parse, such as `win.open('Bob's notes.md')`, throws an error that an error boundary catches instead of aborting the process. A render React discards no longer leaves its `GtkPopover` attached, which hung the process at exit inside a `GtkTextView`, and removing an open `GtkPopoverMenu` or `GtkDropDown` whose model is an element no longer logs GTK warnings and criticals.
