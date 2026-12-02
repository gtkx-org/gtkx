---
__default__: minor
---

Under `future.v3ControlledRestore`, `visible` on windows and popovers and `active` on `GtkMenuButton` are controlled too when they are given. A window the user closes stays open once `onCloseRequest` has run, until the app renders `visible={false}`, which hides it without destroying it, so `visible={true}` shows it again. A popover or menu the user dismisses opens again unless a handler renders it closed. Removing the prop leaves the window, popover or menu as it is. Development builds warn about a window given `visible` without `hideOnClose` unless it has `onCloseRequest`, the only handler that sees the user's close. Without the prop, or without the flag, the user's close goes through as before.
