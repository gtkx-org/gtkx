---
__default__: patch
---

Vitest compiles the settings schemas that only test files import before its workers start, so `SettingsProvider` and `Gio.Settings` find a test fixture schema whatever order the test file imports it in.
