---
__default__: minor
---

`v3UseGlitter` now uses Glitter 50.33, whose GIR files correct some types: `GLibUnix.openPipe` and `GLib.unixOpenPipe` take only the flags and return the descriptors, `GLibUnix.signalAddFull` is `signalAdd`, and `GLib.Bytes` loses the instance method `newFromBytes`. The results of `Gdk.Event.getEventSequence`, `GdkPixbuf.PixbufAnimation.getStaticImage`, `Gio.AppInfo.getSupportedTypes`, `lookupCertificateIssuer` and `lookupCertificateForHandleAsync` of `Gio.TlsDatabase`, and `vfuncRead` and `vfuncReadUserValue` of `Gio.SettingsBackend` can now be `null`, and so can the `keys` of `Gio.Settings.vfuncChangeEvent` and the `connection` of `Gio.BusNameLostCallback` and `Gio.BusNameVanishedCallback`.
