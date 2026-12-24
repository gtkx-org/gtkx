---
__default__: patch
---

Using a class before `registerClass`, registering one twice, or giving two classes one `ParamSpec` now throws an error that names the class. A `Gio.File` prints as `GLocalFile`, and an error for a prop given an expired record names both.
