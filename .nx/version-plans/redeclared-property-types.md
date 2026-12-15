---
__default__: patch
---

Codegen now refuses a GIR whose subclass redeclares a property that can read `null` where its base's cannot, types a redeclared property's setter with the subclass's own type, and generates the subclasses of a class that narrows a property it redeclares.
