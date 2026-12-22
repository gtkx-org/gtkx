---
__default__: patch
---

A transition inside a `<ViewTransition>` now commits without an animation instead of ending the app. An error boundary now catches text or an element misplaced inside it when both mount in the same render, and a ref on a `<Fragment>` is refused with a clear error.
