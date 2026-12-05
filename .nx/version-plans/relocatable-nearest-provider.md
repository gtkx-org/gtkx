---
__default__: minor
---

`useSetting` and `useBindSetting` accept a relocatable schema's import without `at(path)` and use the nearest `SettingsProvider` for its id, so components below a provider for one path no longer need that path passed down to them.
