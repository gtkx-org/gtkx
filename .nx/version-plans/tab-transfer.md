---
__default__: minor
---

A tab view navigator's tab keeps its screen mounted when it moves to another window, without asking `usePreventRemove`. It goes back when nothing there renders its screen, and a new window's navigator reports the tabs it adopts to its parent and `onStateChange`.
