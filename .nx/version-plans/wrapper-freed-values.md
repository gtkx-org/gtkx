---
__default__: patch
---

`GLib.Queue.freeFull`, `GLib.Node.destroy`, `GstCodecParsers.vc1BitplanesFree` and `vc1BitplanesFree1`, `GstMpegts.Descriptor.parseAudioPreselectionFree`, and `ICal.icalarrayFree` and `icaltimezoneArrayFree` are no longer generated, because the wrapper frees the value it holds.
