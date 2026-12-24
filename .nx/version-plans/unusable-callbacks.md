---
__default__: minor
---

Functions whose callbacks can never do their work, such as `JavaScriptCore.Class.addConstructor` and `removeNotify` of `GUPnP.ServiceProxy`, are deprecated and will be removed in 3.0. `GES.BaseEffect.setTimeTranslationFuncs` no longer throws on every call.
