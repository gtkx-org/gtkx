---
__default__: patch
---

The bindings of GEGL now follow the ownership that the library gives to a node's consumers, a processor's buffer and a declared metadata value. Those of GStreamer Editing Services do the same for a timeline's pads and for the formatter that saves it.
