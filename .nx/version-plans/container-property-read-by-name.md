---
__default__: patch
---

`GObject.getProperty` and `useProperty` now read the list, array and hash table properties of classes that have no props constructor, such as `attributes` on a `Secret.Item`.
