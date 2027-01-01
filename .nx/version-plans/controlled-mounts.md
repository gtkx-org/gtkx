---
__default__: patch
---

Sheets, split views, stacks and search bars mount in the state their props give, without a transition, and their refs already read it. Without Glitter, the ref of an `AdwOverlaySplitView` still reads the default `showSidebar`. A scrolled window opens at the `defaultValue` of its adjustment, or at its `value` with `future.v3ControlledRestore`. A carousel keeps a page rendered as a transition ends.
