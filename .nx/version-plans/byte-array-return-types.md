---
__default__: patch
---

Byte arrays that native calls return are typed `Uint8Array<ArrayBuffer>`, so `Blob`, `fetch` and Web Crypto accept them without a cast. Type-checking the generated bindings now needs TypeScript 5.7 or later.
