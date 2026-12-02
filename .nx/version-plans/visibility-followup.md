---
__default__: patch
---

Rendering `visible={false}` on a popover given `defaultVisible` now closes it, and stops an opening that is still waiting for its window. A menu button waiting for its window to open now opens with an `active={true}` rendered after its `defaultActive`, and no longer opens after `active` is removed and an `Activity` hides and reveals it. Revealing an `Activity` now shows the `visible` and `active` the app rendered while it was hidden, including a prop the app removed, which returns to its default or, under `future.v3ControlledRestore`, keeps its last rendered value. Under `future.v3ControlledRestore`, a window given `visible` without `hideOnClose` now warns in development unless it has `onCloseRequest`, the only handler that sees the user's close.
