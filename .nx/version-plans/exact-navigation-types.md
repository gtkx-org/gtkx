---
__default__: minor
---

The new `future.v3ExactNavigationTypes` flag lets the `onCreateTab` of a tab view navigator return only its own screens with their params, and types the `viewSwitcher` of a custom tab header as an element. Without it too, `openTab` takes `key` and `pinned`, and the types of a container's state name the pinned tabs.
