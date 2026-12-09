---
__default__: patch
---

Codegen takes the shared library of a namespace whose GIR names none, such as the Astal libraries, from its compiled typelib, as GJS does, so their methods work instead of throwing `ReferenceError`. When neither the GIR nor a typelib names the library, codegen fails with an error that lists where it looked. Bindings now generate and typecheck for GTop, libical-glib and NetworkManager 1.52, whose names collided with ones GTKX generates. Nullable `GList`, `GSList` and sized array results are typed without `| null`, because they are always arrays; code that checks them for `null` still compiles.
