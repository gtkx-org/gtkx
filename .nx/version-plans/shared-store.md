---
__default__: patch
---

Apps that share generated bindings now open only their own `libraries`, in the order they list them, and an app removed from the workspace no longer counts. Commands refuse a selected configuration file, or a `$development` or `$production` block, that changes the bindings settings.
