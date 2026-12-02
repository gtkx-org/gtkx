---
__default__: minor
---

Every prop that `future.v3ControlledRestore` controls has a `default*` counterpart, such as `defaultText` on editable widgets and text buffers, `defaultActive` on check buttons, switches and menu buttons, `defaultValue` on spin buttons and adjustments, `defaultSelected` on drop-downs and `defaultVisible` on windows and popovers, as `defaultValue` and `defaultChecked` work in React DOM. It sets the starting value when the element is created and then leaves the value to the user, with or without the flag: later changes to it are ignored, and a new `key` starts over with a new value. A default that opens a popover or menu waits until its window is on screen, and one that names a page rendered later, such as `defaultVisiblePageName`, is applied once when that page arrives, unless the user picks another page first. When an element is given both a prop and its default, the prop wins and development builds warn.
