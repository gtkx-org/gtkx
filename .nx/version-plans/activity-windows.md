---
__default__: patch
---

A window inside a hidden `<Activity>` is now hidden instead of destroyed, so revealing the `Activity` shows the same window again, still one of its application's windows. A popover inside a hidden `<Activity>` no longer opens until the `Activity` is revealed, revealing it no longer opens a popover rendered without `visible`, and hiding it no longer runs `onClosed` or `onNotifyVisible` as if the user had closed it. A window rendered `visible` inside a hidden `<Activity>` stays hidden until the `Activity` is revealed. A popover that opens while its window is being shown again now waits until the window is on screen, instead of stopping the application.
