---
__default__: patch
---

When you work on GTKX itself, building a package after you deleted its `dist` folder writes every module again. Before, the build wrote only the modules that had changed and cached the incomplete package.
