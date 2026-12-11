---
__default__: patch
---

The bindings now open the libraries listed in `libraries` before GTK, in their order, so gtk4-layer-shell makes layer surfaces without `LD_PRELOAD`. An app now fails to start when one of those libraries is missing.
