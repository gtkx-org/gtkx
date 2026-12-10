---
__default__: patch
---

An `animated` element now writes only the spring props whose values changed, so a render or an animation frame no longer rewrites the props of springs that hold still.
