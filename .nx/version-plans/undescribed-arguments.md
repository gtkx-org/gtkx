---
__default__: patch
---

Functions, virtual methods and callbacks whose metadata does not describe an argument as the library uses it are no longer generated. In the default libraries they are:

- `GLib.poll`, `GLib.utf8Validate`, `GLib.utf8ValidateLen`, `GLib.logWriterDefaultSetDebugDomains`, `GLib.assertionMessageCmpstrv`, `GLib.trashStackHeight` and the `GLib.datalist*` functions.
- `GObject.signalEmitv`, `GObject.signalChainFromOverridden`, and the `dispatch_properties_changed` virtual method of `GObject.Object`.
- `Gio.InetAddress.newFromBytes` and `newFromBytesWithIpv6Info`, `Gio.AsyncInitable.newvAsync`, the `Gio.DBusInterfaceGetPropertyFunc` and `Gio.DBusInterfaceSetPropertyFunc` types, the `g_properties_changed` virtual method of `Gio.DBusProxy` and the `interface_proxy_properties_changed` virtual method of `Gio.DBusObjectManagerClient`.
- `Gdk.Texture.download`, `Gdk.TextureDownloader.downloadInto`, `Gtk.ListStore.reorder` and `Pango.GlyphString.indexToXFull`.

Functions of this kind in other libraries, among them GStreamer, NetworkManager, OSTree, PackageKit, UDisks, Flatpak and GTop, are no longer generated either.

Record fields whose metadata does not describe them as the library uses them have no accessors any more: in the default libraries `GObject.ValueArray.values`, `Gio.FileAttributeInfoList.infos`, `Gio.InputMessage.address`, `Gio.OutputMessage.vectors` and `GLib.TestLogMsg.strings`, and fields of this kind in GStreamer, OSTree, PangoOT, AT-SPI and libical. Read a value array's elements with `GObject.ValueArray.getNth`, and an attribute list's entries with `Gio.FileAttributeInfoList.lookup`.

`GLib.OptionContext.addMainEntries`, `GLib.OptionGroup.addEntries` and `Gio.Application.addMainOptionEntries` are no longer generated. Add each option to an application with `Gio.Application.addMainOption`.

Use these instead: `emit` on the object to emit a signal; `Gdk.TextureDownloader.downloadBytes` to read a texture's pixels; `Gio.InetAddress.newFromString`; `Gtk.ListStore.moveBefore`, `moveAfter` or `swap`; `Pango.GlyphString.indexToX`; a `TextDecoder` created with `fatal: true` to validate UTF-8; `GLibUnix.fdAddFull` to watch a file descriptor; `new` followed by `initAsync` to construct an object that initializes asynchronously; and the `notify` and `g-properties-changed` signals to follow property changes.

`GLib.IOChannel.writeChars(buf)` writes the whole array and no longer takes a count. `Soup.MessageHeaders.setRanges`, `Poppler.Path.newFromArray` and `PangoOT.Ruleset.maybeAddFeatures` take an array where they took one element and a count.
