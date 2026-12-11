---
__default__: minor
---

Param specs now expose their public fields as read-only properties, such as the `minimum` and `maximum` of a `GObject.ParamSpecDouble` and the `enumClass` of a `GObject.ParamSpecEnum`, whose `values` list the choices of an enum property.
