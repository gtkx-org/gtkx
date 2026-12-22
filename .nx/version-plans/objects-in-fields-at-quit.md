---
__default__: patch
---

As the app quits, the overrides of a registered class can now use the objects its public fields hold when GTK or a library still holds the instance, instead of failing because they were already released.
