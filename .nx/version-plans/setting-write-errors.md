---
__default__: minor
---

When GSettings refuses a value written through `useSetting`, such as one outside the key's range, GTKX logs a warning in development. The new `future.v3SettingWriteErrors` flag makes the setter throw instead, as it will in GTKX 3.
