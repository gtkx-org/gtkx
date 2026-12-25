---
__default__: minor
---

Render errors, and errors from props that GTKX writes after the commit, now name the components they came from, and `gtkx dev` prints the cause of an error. Outside production, GTKX prints an exception that a virtual function hands to native code as a `GError`, and a rejected native call names its starting call in `stack`, not `cause`.
