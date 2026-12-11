---
__default__: patch
---

`Gio.DBusInterfaceInfo.cacheBuild` and `cacheRelease` are no longer generated, because GDBus builds and releases that cache itself while an object is exported, and `GObject.typeRegisterDynamic` and `GObject.typeAddInterfaceDynamic` are no longer generated either, because classes are registered with `registerClass` from `@gtkx/runtime`.
