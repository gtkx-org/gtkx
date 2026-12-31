---
__default__: patch
---

The pointer helpers of `userEvent` wait for GTK's next layout, so they act where a state change has just put the widget. A click on a tab of an `AdwTabBar` also moves the focus as it does for a user.
