---
__default__: patch
---

Bindings generate for a library whose namespace functions keep their full C name, such as GTop. Generation failed with "Identifier has already been declared" when such a function also exists as a static function of a type, because the namespace export and the type's native binding took the same name.
