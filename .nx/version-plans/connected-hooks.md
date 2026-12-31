---
__default__: patch
---

`useSignal`, `useDBusObject`, `useBindSetting` and `useTickCallback` now keep working while a `Suspense` boundary around their component shows its fallback. A D-Bus object without a needed getter or setter now fails with an error that says so.
