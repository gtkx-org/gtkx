---
__default__: minor
---

The `v3NullArrayReturns` future flag makes a nullable `GPtrArray`, `GArray` or `GByteArray` result `null` when C returns NULL, as its type says and as GJS does, so `Gio.TlsCertificate.getDnsNames` tells a certificate that cannot provide names from one without names. GTKX 3 will make this the default.
