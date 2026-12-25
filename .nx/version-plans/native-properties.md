---
__default__: patch
---

Properties that hold an array of boxed values, such as the addresses of an `NM.SettingIPConfig`, can be read and set, and looping over the pages of an `Adw.TabView` no longer logs a critical. Bindings generated from the GIR files of older distributions no longer leave out callbacks, such as those of `Vte.Terminal.spawnAsync()`.
