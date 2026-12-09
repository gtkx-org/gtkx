---
__default__: patch
---

A widget that a render adds to a shown window now gets `onRealize` and `onMap` after its refs and layout effects are set, as on the window's first render, while handlers that return a value, such as `onCreateContext`, still run at once.
