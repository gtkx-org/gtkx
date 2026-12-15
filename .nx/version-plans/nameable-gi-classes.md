---
__default__: minor
---

Generated classes, interfaces and records also export their declaration as a type named `$Name`, so a library that emits declarations can export a generated class, or an instance of a class that `withSignals` returns, without TS4023 errors.
