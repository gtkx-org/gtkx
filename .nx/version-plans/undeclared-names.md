---
__default__: minor
---

`GObject.undeclared` marks a property or signal name that no GIR declares, such as `playbin`'s `volume` or `source-setup`, so `GObject.getProperty`, `GObject.signalConnect`, `GObject.signalEmit`, `on`, `emit`, `useProperty`, `useBindSetting` and `useSignal` accept it and type what they read `unknown`. Signals that no GIR declares now connect and emit by name instead of throwing `unknown signal`.
