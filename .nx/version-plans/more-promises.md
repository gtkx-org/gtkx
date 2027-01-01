---
__default__: minor
---

The async methods of IBus, `Gtk.showUriFull`, `OSTree.checksumFileAsync`, `EDataServer.fileRecursiveDelete` and `EDataServer.webdavDiscoverSources` now return promises. Passing them a callback is deprecated and will stop working in 3.0.
