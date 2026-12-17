---
__default__: patch
---

Types now follow the library more closely: every flags type accepts `0`, a `GLib.Variant` dictionary with boolean keys takes only `"true"` and `"false"`, props such as `selectedPage` on `AdwTabView` take an instance and not an element, and `useSignal` with `isImmediate` types the handler's parameters as possibly `undefined`.
