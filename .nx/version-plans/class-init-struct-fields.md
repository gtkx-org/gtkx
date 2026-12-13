---
__default__: minor
---

`registerClass`'s `classInit` now receives the class struct typed as the one of the class it extends, such as `GstTag.TagDemuxClass`, and can set the fields a C subclass sets in `class_init`, such as `minStartSize`.
