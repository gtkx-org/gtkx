---
__default__: minor
---

`gtkx build` now ships the native addons that dependencies such as sharp require by a constant path, and bundles the files that their ES modules require through `createRequire`. A built app that uses a linked library with its own bindings now starts.
