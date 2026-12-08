---
__default__: patch
---

Codegen now takes the shared library of a namespace whose GIR names none, such as the Astal libraries, from its compiled typelib, as GJS does, so its methods, constructors and interfaces work instead of throwing `ReferenceError` or failing on import. When neither the GIR nor a typelib names the library, codegen fails with an error that lists where it looked and how to fix it, instead of generating bindings that throw.
