---
__default__: patch
---

Number, boolean and enumeration props of generated elements no longer accept `null` in their types, as writing `null` to them throws. Code that passes `null` to such a prop must pass `undefined` instead.
