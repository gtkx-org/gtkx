---
__default__: minor
---

`render()` without a container holds the rendered widgets in a vertical box in the test window, so every widget of a component that returns a fragment renders, and each keeps its natural height instead of filling the window; give a widget `vexpand` to fill it. The test window grows to fit its content up to 32,767 pixels and clips anything taller, so a long list rendered without a scrolled window no longer crashes the Vitest worker. `debug()` and `prettyWidget()` output for the test window now shows an `AdwBin` and a `GtkBox` around the rendered widgets.
