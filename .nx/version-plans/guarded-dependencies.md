---
__default__: patch
---

`gtkx build` now builds apps that use packages such as pino, ssh2 and `@sentry/node`: it warns about the files, addons and optional packages that a dependency's code loads and the build leaves out. A file that your own code loads this way still fails the build.
