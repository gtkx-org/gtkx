---
__default__: minor
---

`@gtkx/navigation` adds `useRootNavigationState(navigationRef, selector)`, which reads the root navigation state from components outside the navigators, such as window actions. Apps no longer need to mirror the state into their own through `onStateChange`.
