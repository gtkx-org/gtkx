---
__default__: patch
---

Vitest compiles the settings schemas that only test files import before its workers start, so `SettingsProvider` and `Gio.Settings` find a test fixture schema whatever order the test file imports it in. A fixture that shares its file name with another imported schema must now be identical to it, as every imported copy of a schema must be.
