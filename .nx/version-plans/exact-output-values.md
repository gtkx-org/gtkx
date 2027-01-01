---
__default__: minor
---

Methods that only read a `GObject.Value` now accept plain JavaScript values, also in arrays and maps. With `future.v3ExactOutputTypes`, lists and properties give what each `GObject.Value` holds, and `Gcr.CertificateField.getValue` fills the value it is given.
