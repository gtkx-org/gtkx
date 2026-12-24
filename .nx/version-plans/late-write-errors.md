---
__default__: patch
---

An error from a prop that GTKX writes after the commit, such as an invalid `accessibleLabel` on an element already on screen, now names the element, the prop and the components around it, in the terminal and in `onUncaughtError`. The original error is its `cause`.
