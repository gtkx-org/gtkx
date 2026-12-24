---
__default__: minor
---

Reports of render errors now name the components the error came from. Outside production, GTKX prints an exception that a virtual function hands to native code as a `GError`, and a rejected native call names its starting call in `stack`, not `cause`.
