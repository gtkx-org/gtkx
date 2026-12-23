---
__default__: patch
---

You can construct a registered subclass of a class that implements `Gio.Initable` or `Gio.AsyncInitable`, such as `NM.SecretAgentOld`, and initialize it with `init` or `initAsync`. The error for `new` on the class itself names a factory you can call.
