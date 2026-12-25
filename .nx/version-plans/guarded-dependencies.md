---
__default__: patch
---

`gtkx build` now builds apps that use packages such as pino, ssh2 and `@sentry/node`, with a warning about the files that the build leaves out. It checks a large bundle in much less time, refuses one in which a CommonJS module requires a package that the build left out, and writes the native addon and Glitter only beside a bundle that loads GTKX.
