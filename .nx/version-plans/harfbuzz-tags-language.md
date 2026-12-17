---
__default__: minor
---

Some functions now return results they used to drop, which changes their types: `GObject.Object.getv(names)` returns the values, `HarfBuzz.otTagsToScriptAndLanguage` a `[script, language]` tuple, `Gio.TlsConnection.getChannelBindingData` and its DTLS counterpart `[boolean, Uint8Array]`, `GstAnalytics.RelationMeta.exist` the relation path, and `GstRtp.RTPBuffer.map` and `RTCPBuffer.map` the buffer they map. Functions that fill a buffer you size, such as `HarfBuzz.otNameGetUtf8`, take its capacity and return the items written.
