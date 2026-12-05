---
__default__: minor
---

The `v3CollectWrappers` future flag lets the garbage collector free the JavaScript object of a GObject that native code still holds, such as an item a sort function or signal handler only passed through, once JavaScript no longer references it, as GJS does. The GObject gets a new JavaScript object when it reaches JavaScript again. A JavaScript object you assign a property to, connect a signal handler through, or create from a class passed to `registerClass` stays while native code holds its GObject; keep state in a `WeakMap` keyed on an object only while you also hold the object. GTKX 3 will make this the default.
