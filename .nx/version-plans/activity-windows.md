---
__default__: patch
---

A hidden `<Activity>` now only hides what it holds. A window inside it is hidden instead of destroyed, so revealing the `Activity` shows the same window again, still one of its application's windows. Revealing it shows every window, popover, menu and widget as the app renders it, or, when the app renders no `visible` or `active`, as it was when the `Activity` hid it: a window the app or the user had hidden stays hidden, and a popover or menu that was open, or waiting for its window, opens again once its window is on screen. Hiding and revealing no longer run `onClosed`, `onNotifyVisible` or `onNotifyActive` as if the user had made the change. A popover that opens while its window is being shown again now waits until the window is on screen, instead of stopping the application.
