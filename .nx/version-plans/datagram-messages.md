---
__default__: patch
---

`Gio.Socket.receiveMessages`, `Gtk.distributeNaturalAllocation` and the similar calls that fill an array of records JavaScript cannot create are no longer generated, because their results never reached the caller; receive datagrams with `Gio.Socket.receiveBytesFrom` instead.
