---
__default__: patch
---

With `glitter: true`, `onUnapply` of an `AdwBreakpoint` is no longer called when a render removes its `AdwBreakpointBin`, and runs after the render when `<Activity>` hides the breakpoint.
