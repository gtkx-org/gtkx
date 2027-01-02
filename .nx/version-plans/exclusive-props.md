---
__default__: patch
---

An element with several props that replace each other, such as the `iconName` and `paintable` of an `AdwStatusPage`, shows the last one that has a value after an update too, as it does when it mounts. A `paintable` that replaces `null` therefore shows.
