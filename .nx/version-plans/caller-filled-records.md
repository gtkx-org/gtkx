---
__default__: minor
---

Many functions that the bindings left out are now bound and return what they store, such as `GObject.signalQuery`, `Gio.TlsPassword.getValue`, `GLib.unicharFullyDecompose`, `NM.Setting.getSecretFlags`, `Poppler.dateParse`, `HarfBuzz.faceCollectUnicodes` and `HarfBuzz.fontGetHExtents`, and `new` creates a zero-filled struct for a record such as `HarfBuzz.font_extents_t`.
