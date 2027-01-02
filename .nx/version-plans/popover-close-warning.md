---
__default__: patch
---

A `GtkPopover` with `autohide={false}` and `canFocus={false}` no longer warns that `visible` has no `onClosed` handler, since only the app can close it. The `enabledBy` entry of a controlled prop takes several prop names.
