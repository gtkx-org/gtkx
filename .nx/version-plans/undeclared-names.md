---
__default__: minor
---

`GObject.undeclared` marks a property or signal name that no GIR declares, such as `playbin`'s `volume` or `source-setup`, so `GObject.getProperty`, `GObject.signalConnect`, `GObject.signalEmit`, `on`, `emit`, `useProperty`, `useBindSetting` and `useSignal` accept it and type what they read as `unknown`. Signals that no GIR declares connect and emit by name instead of throwing `unknown signal`. `GObject.getProperty` and `useProperty` read the read-only `GPtrArray`, `GArray`, `GList` and `GHashTable` properties a GIR declares, such as `NM.DeviceWifi`'s `accessPoints`; one whose element type nothing names throws instead of returning an opaque wrapper. A `GObject.Value` whose type has no JavaScript form reads as the string its registered transform produces, so `Gst.Structure.getValue` returns `'30000/1001'` for a fraction instead of throwing. Property errors name the object's GType, such as `GstPlayBin`.
