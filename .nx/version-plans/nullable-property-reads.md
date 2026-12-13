---
__default__: patch
---

A property whose getter can return `null`, such as `iconName` on `AdwActionRow`, now includes `null` in its read type and in its `onNotify` handler type.
