---
__default__: minor
---

`render()` without a container holds the rendered widgets in a vertical box in the test window, so every widget of a fragment renders at its natural height; give a widget `vexpand` to fill the window. `debug()` and `prettyWidget()` show the `AdwBin` and `GtkBox` around them. The test window grows to fit its content up to 32,767 pixels and clips anything taller, so a long list no longer crashes the Vitest worker. `render()` resolves for a window shown without keyboard focus, such as a layer-shell panel, `announce()` no longer crashes the worker, and `userEvent` waits for a popover that has just opened to be laid out before it acts inside it.
