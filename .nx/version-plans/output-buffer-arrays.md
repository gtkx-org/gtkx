---
__default__: patch
---

Functions that fill a buffer GIR types as one value, such as the GStreamer bit writers and `HarfBuzz.otTagsFromScriptAndLanguage`, now return arrays of the capacity the caller passes, and `GstVideo.VideoInfo.alignFull` and `HarfBuzz.unicodeDecomposeCompatibility` are no longer generated.
