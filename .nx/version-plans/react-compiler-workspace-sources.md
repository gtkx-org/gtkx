---
__default__: patch
---

The React Compiler compiles the sources of the workspace packages an app uses, as it compiles the app's own. A component library in a workspace is memoized in the apps that use it as it is in its own tests.
