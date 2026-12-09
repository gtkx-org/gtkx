---
__default__: patch
---

A production build started with `node dist/bundle.mjs` now turns on Node.js's compile cache, as the `gtkx deploy` launcher already did, so later starts skip compiling its JavaScript.
