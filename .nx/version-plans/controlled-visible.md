---
__default__: minor
---

`future.v3ControlledRestore` now also controls `visible` on windows and popovers and `active` on `GtkMenuButton` when they are given. A window the user closes stays open once `onCloseRequest` has run, until the app renders `visible={false}`, which hides it without destroying it, so `visible={true}` shows it again. A popover or menu the user dismisses opens again unless a handler renders it closed. Removing the prop leaves the window, popover or menu as it is. `defaultVisible` on windows and popovers and `defaultActive` on `GtkMenuButton` give a starting value instead, with or without the flag; a default that opens a popover or menu waits until its window is on screen. Without the prop, or without the flag, the user's close goes through as before.
