---
__default__: patch
---

Byte arrays that native calls return are typed `Uint8Array<ArrayBuffer>`, so `Blob`, `fetch` and Web Crypto accept them without a cast. GTKX now states TypeScript 6 as the minimum for type-checking an app.
