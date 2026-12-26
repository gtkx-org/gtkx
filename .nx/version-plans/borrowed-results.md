---
__default__: patch
---

The generated bindings now have the right ownership for the results of `Adw.EntryRow.getAttributes`, `Gdk.TextureDownloader.getColorState` and other functions whose value stays with its object or caller.
