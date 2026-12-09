---
__default__: minor
---

New `future` flags in `gtkx.config.ts` turn on behavior that GTKX 3 will make the default.

- `v3CollectWrappers` lets the garbage collector free the JavaScript object of a GObject that native code still holds once JavaScript drops it, as GJS does; the GObject gets a new one when it reaches JavaScript again. An object you assign a property to, connect a handler through, or create from a class passed to `registerClass` is kept. Key a `WeakMap` on any other object only while you also hold it.
- `v3InterfaceMethodPrecedence` lets an interface method replace the inherited method of the same name, as in GJS, so `Gst.ChildProxy.getProperty` works on a `Gst.Bin`, and `activateAction` on a `Gtk.ApplicationWindow` calls `Gio.ActionGroup.activateAction`.
- `v3NullArrayReturns` makes a nullable `GPtrArray`, `GArray` or `GByteArray` result `null` when C returns NULL.
- `v3SignalHandlerArguments` drops the separate length argument of an array, so `Gio.Application`'s `open` handler receives `(files, hint)`, and unpacks `GObject.Value` arguments, so `GtkDropTarget`'s `onDrop` receives the dropped `Gdk.Texture` or `Gdk.FileList`. Emitting such a signal takes the same arguments.
- `v3SettingWriteErrors` makes the `useSetting` setter throw when GSettings refuses a value. Without the flag, development builds warn.
- `v3ToastShowErrors` makes `useToast().show()` throw when no `ToastOverlay` is mounted under its provider. Without the flag, the toast is never shown and development builds warn.
- `v3StyleManagerElementErrors` makes an `AdwStyleManager` element throw unless it is passed to the `styleManager` prop of `AdwApplication`. Without the flag, development builds warn.
- `v3UntouchedEnvironment` stops a production build from setting `GSETTINGS_SCHEMA_DIR` and `XDG_DATA_DIRS`. Code that creates `Gio.Settings` itself should pass `lookupSettingsSchema(schema)` as `settingsSchema`, which works with or without the flag.

`ELEMENTS` from `@gtkx/react/config` is deprecated, and assigning to it warns in development: export element behaviors from the module that `elements.behaviors` names in `gtkx.config.ts`. `estimatedItemHeight` and `estimatedItemWidth` on `ListView`, `GridView`, `ColumnView` and `ListItemFactory` are deprecated and warn once in development: remove them, and render a widget with `heightRequest` or `widthRequest` in a cell that needs a minimum size. Both will be removed in 3.0.
