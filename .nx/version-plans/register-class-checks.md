---
__default__: patch
---

Using a class before `registerClass`, registering one twice, or giving two classes one `ParamSpec` now throws an error that names the class. On a registered class that extends a library's `Gio.Initable` or `Gio.AsyncInitable` class, the library's methods and most reads of its properties throw until `init` or `initAsync` succeeds.
