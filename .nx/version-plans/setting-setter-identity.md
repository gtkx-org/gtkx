---
__default__: patch
---

The setter `useSetting` returns keeps its identity across renders, so an effect that lists it no longer writes the key again after every render. A built app whose effect writes an array, tuple or dictionary key no longer crashes with React error #185 under GLib's keyfile backend, which a Flatpak app without dconf access uses.
