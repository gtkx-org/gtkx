---
__default__: patch
---

`gtkx codegen` generates a library whose GIR namespace has nothing to bind, such as `GstHipGL-1.0` from GStreamer 1.28.9, which declares only a function GIR marks as not introspectable. Its `@gtkx/gi` module exports nothing, as GJS exposes nothing for it, and the API reference lists it with no symbols. Codegen used to stop with an error for such a namespace, so a project that listed it, or that bound every installed library, could not generate its bindings.
