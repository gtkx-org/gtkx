---
__default__: patch
---

`HarfBuzz.bufferDeserializeGlyphs` and `bufferDeserializeUnicode` are no longer generated, because they return an address inside the text they are given.
