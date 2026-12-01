---
__default__: minor
---

Every prop that `future.v3ControlledRestore` controls has a `default*` counterpart, such as `defaultText` on editable widgets and text buffers, `defaultActive` on check buttons and switches, `defaultValue` on spin buttons and adjustments, and `defaultSelected` on drop-downs, as `defaultValue` and `defaultChecked` work in React DOM. It sets the starting value when the element is created and then leaves the value to the user, with or without the flag: later changes to it are ignored, and a new `key` starts over with a new value. When an element is given both a prop and its default, the prop wins and development builds warn.
