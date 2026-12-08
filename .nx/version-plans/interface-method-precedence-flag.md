---
__default__: minor
---

The `v3InterfaceMethodPrecedence` future flag lets a method of an interface that a class implements replace the method of the same name the class inherits, as in GJS, so `Gst.ChildProxy.getProperty` and `setProperty` work on a `Gst.Bin` and `Wp.PipewireObject.getProperty` on WirePlumber's nodes. `activateAction` on a `Gtk.ApplicationWindow` then calls `Gio.ActionGroup.activateAction`. GTKX 3 will make this the default.
