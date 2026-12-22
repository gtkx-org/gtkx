---
__default__: patch
---

A popover or menu inside a hidden `Activity` or suspended boundary now opens again on reveal. Moving `active` to an earlier `GtkMenuButton` shows its menu. Under `future.v3ControlledRestore`, a popover without room is tried once per render, not endlessly.
