---
__default__: minor
---

`gtkx build` now builds a component library, a project without an `applicationId`, into a JavaScript module and a declaration file for each source module, with the stylesheets, images and other files they import copied beside them. Generated classes also export their declaration as a type named `$Name`, so a library can export one, or an instance of a class that `withSignals` returns, without TS4023 errors.
