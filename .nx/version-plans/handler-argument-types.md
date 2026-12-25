---
__default__: minor
---

With the new `future.v3ExactHandlerTypes` flag, handlers of the signals you declare with `withSignals` or `registerClass` take their argument types from `paramTypes`, and the functions given to `Gio.busOwnName` and `Gio.busWatchName` have typed parameters. The new `TypedGType` of `@gtkx/runtime` types an argument whose GType does not say what it holds.
