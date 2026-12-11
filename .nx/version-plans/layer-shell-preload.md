---
__default__: patch
---

The bindings now open the libraries listed in `libraries` at startup, before GTK and in their order, so gtk4-layer-shell makes layer surfaces without `LD_PRELOAD`, and an app fails to start when one of them is missing.
