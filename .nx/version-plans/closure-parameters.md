---
__default__: minor
---

Every `GObject.Closure` parameter and property now takes a function, so `Wp.SimpleEventHook.new` and `new Wp.SimpleEventHook({ closure })` work: the function receives the values the closure is invoked with and returns its result.
