---
__default__: minor
---

`future: { v3ControlledRestore: true }` in `gtkx.config.ts` makes props that hold state the user edits controlled, as React DOM does for inputs: `text` on editable widgets, `active` on check buttons, toggle buttons and switches, `value` on spin buttons and adjustments, `selected` on drop-downs, `expanded` on expanders and `page` on notebooks. After each change the user makes, GTKX restores the rendered value unless a handler renders the new one, and leaving the prop out or passing `undefined` leaves the value to the widget. Without the flag nothing changes; it becomes the default in GTKX 3.0.
