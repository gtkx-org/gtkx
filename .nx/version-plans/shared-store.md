---
__default__: patch
---

Apps that share generated bindings now open only their own `libraries`, in the order they list them, and an app removed from the workspace no longer counts. `--config` and `configFile` refuse a file whose bindings settings differ from the default one's.
