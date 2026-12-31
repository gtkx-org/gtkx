---
__default__: patch
---

The generated bindings of libgda 6, Telepathy and Foundry now pass `tsc` with `skipLibCheck` off. With `future.v3ExactPropTypes`, a prop that holds a hash table is typed as the `Map` it takes at run time, not as a `Record`.
