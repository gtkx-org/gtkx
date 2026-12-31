---
__default__: minor
---

The `actionGroups` prop of a widget also takes an object of existing action groups by their prefix, such as `{ player: actions }`. An app no longer calls `insertActionGroup` for a group that a library or another window owns.
