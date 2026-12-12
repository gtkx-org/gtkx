---
__default__: patch
---

The pointer helpers of `@gtkx/testing` no longer log GTK criticals when the pointer moves over a scrolled window, a libadwaita tab bar or tab overview, or a web view, and a popover or window that opens in a test no longer gets an `enter` that no helper asked for.
