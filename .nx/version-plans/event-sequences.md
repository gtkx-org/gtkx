---
__default__: minor
---

Every event of one touch now gives the same `Gdk.EventSequence` object, so an app can use it as a `Map` key. A sequence kept from a gesture handler now stays usable after the handler returns.
