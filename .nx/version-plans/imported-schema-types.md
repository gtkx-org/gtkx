---
__default__: patch
---

Codegen types only the `.gschema.xml` files your sources and tests import, so an unimported copy, such as a system schema kept for reference, no longer stops codegen, and it removes the declarations it wrote for schemas nothing imports any more. A schema that no module imports loses its declaration; import it where you use it.
